/**
 * Prospect pool collector — orchestration. Pure of I/O: every outside effect (store, search,
 * fetch, AI) arrives through `PoolDeps`, so the same code runs in production, in the live
 * dry run, and in tests with fakes.
 *
 * Shape of a run (the Inngest function calls these pieces one step at a time):
 *   planSearch()        → searches (spend booked BEFORE each call) → deduplicated candidates
 *   processCandidate()  → one site: read → screen → AI → contacts → store
 *   buildReceipt()      → one honest summary; failures are never reported as "0 found"
 *
 * Disabled (switch not "true") and not a dry run: nothing is touched, not even the new tables.
 */

import type { safeFetchText } from '@/lib/net/safe-fetch'
import { readSite } from './check'
import { buildQueries, homepageUrl, roundRobin, toCandidates } from './domain'
import { extractEmails, findRefusal, normalizeWs, pickBusinessEmail } from './extract'
import { buildJudgeInput, JUDGE_SYSTEM, judgeVisibleText, validateJudge } from './judge'
import { prefilter } from './prefilter'
import {
  AI_EST_USD, AI_PRICE_IN_PER_M, AI_PRICE_OUT_PER_M, DAILY_CAP_USD, DRY_RUN_MAX_QUERIES, DRY_RUN_MAX_SEARCHES_PER_DAY,
  DRY_RUN_MAX_SITES, MAX_DROPPED_IN_RECEIPT, MAX_QUERIES_PER_RUN, POOL_EVENT_REQUESTED, MAX_RETRIES, MAX_SITES_PER_RUN, RETRY_AFTER_DAYS, SEARCH_EST_USD,
} from './types'
import type {
  Candidate, CheckState, DroppedCandidate, PoolProfile, PoolReceipt, PoolRowInput, ReasonCode, SearchHit, UnreadableReason, Verdict,
} from './types'

export interface PoolStore {
  tablesExist(): Promise<boolean>
  /** Pool domains + do-not-contact domains + outbound_prospects domains. */
  knownDomains(): Promise<Set<string>>
  isDoNotContact(domain: string): Promise<boolean>
  /** query text → last time (ms) it was searched. */
  lastQueryRuns(): Promise<Record<string, number>>
  spentLast24h(): Promise<number>
  dryRunSearchesLast24h(): Promise<number>
  recordSpend(row: { kind: 'search' | 'ai'; queryKey: string | null; estCostUsd: number; dryRun: boolean; runId: string }): Promise<string>
  finishSpend(
    id: string,
    patch: { status: 'done' | 'failed'; resultsCount?: number; newCount?: number; actualUsd?: number; usage?: Record<string, unknown> },
  ): Promise<void>
  /** Unreadable rows whose retry time has come. */
  recheckDue(limit: number): Promise<Array<Candidate & { retryCount: number }>>
  upsertRow(row: PoolRowInput): Promise<void>
}

export interface JudgeCall {
  text: string
  inputTokens: number
  outputTokens: number
}

export interface PoolDeps {
  profile: PoolProfile
  store: PoolStore
  search(query: string, profile: PoolProfile): Promise<SearchHit[]>
  fetchText: typeof safeFetchText
  judge(input: { system: string; user: string }): Promise<JudgeCall>
  nowMs(): number
}

export interface RunOptions {
  dryRun: boolean
  enabled: boolean
  requestId: string
}

export interface PlanResult {
  candidates: Array<Candidate & { retryCount: number }>
  searches: number
  searchErrors: number
  spendUsd: number
  status: 'ok' | 'table_missing' | 'cap_reached'
  stoppedBy: string | null
  /** Search results that never became a site to check (excluded, duplicate, over the site limit…). */
  dropped: DroppedCandidate[]
}

export interface CandidateOutcome {
  domain: string
  state: CheckState | 'skipped'
  verdict: Verdict | null
  reason: ReasonCode | null
  aiCalled: boolean
  aiFailed: boolean
  spendUsd: number
  /** True when the daily cap stopped this site before the AI call; the site is NOT stored (tried again later). */
  capStopped: boolean
  /** True when the site was skipped because it is on the do-not-contact list. */
  doNotContact?: boolean
}

/** 只有手动事件里明确写了 `dry_run: true` 才是试跑；定时触发永远是真跑（仍受开关管）。 */
export function resolveRunOptions(eventName: string, data: unknown, env: string | undefined, eventId: string | undefined): RunOptions {
  const flag = (data as { dry_run?: unknown } | null | undefined)?.dry_run
  return {
    dryRun: eventName === POOL_EVENT_REQUESTED && flag === true,
    enabled: env === 'true',
    requestId: eventId ?? `prospect-pool-${eventName}`,
  }
}

export function newReceipt(opts: RunOptions): PoolReceipt {
  return {
    request_id: opts.requestId, dry_run: opts.dryRun, disabled: false, status: 'ok', searches: 0, candidates: 0,
    checked: 0, qualified: 0, unsure: 0, rejected: 0, unreadable: {}, excluded: {}, ai_calls: 0, ai_failed: 0, ai_parse_errors: 0, site_errors: 0,
    search_errors: 0, spend_usd: 0, stopped_by: null, sample: [], dropped: [], dropped_total: 0,
  }
}

export function disabledReceipt(opts: RunOptions): PoolReceipt {
  return { ...newReceipt(opts), disabled: true, status: 'disabled', stopped_by: 'PROSPECT_POOL_ENABLED is not true' }
}

/** True when this run may touch the tables at all. */
export function runAllowed(opts: RunOptions): boolean {
  return opts.dryRun || opts.enabled
}

export function maxSites(opts: RunOptions): number {
  return opts.dryRun ? DRY_RUN_MAX_SITES : MAX_SITES_PER_RUN
}

async function searchOne(
  deps: PoolDeps, opts: RunOptions, query: string, known: ReadonlySet<string>, seen: Set<string>,
): Promise<{ candidates: Candidate[]; dropped: DroppedCandidate[]; ok: boolean }> {
  const spendId = await deps.store.recordSpend({
    kind: 'search', queryKey: query, estCostUsd: SEARCH_EST_USD, dryRun: opts.dryRun, runId: opts.requestId,
  })
  try {
    const hits = await deps.search(query, deps.profile)
    const found = toCandidates(hits, query, deps.profile, known, seen)
    await deps.store.finishSpend(spendId, {
      status: 'done', resultsCount: hits.length, newCount: found.candidates.length, actualUsd: SEARCH_EST_USD,
    })
    const dropped = found.dropped.map((d): DroppedCandidate => ({ url: d.url, query, stage: 'search', reason: d.reason }))
    return { candidates: found.candidates, dropped, ok: true }
  } catch (err) {
    await deps.store.finishSpend(spendId, { status: 'failed', usage: { error: String(err).slice(0, 200) } })
    return { candidates: [], dropped: [], ok: false }
  }
}

export async function planSearch(deps: PoolDeps, opts: RunOptions): Promise<PlanResult> {
  const empty: PlanResult = { candidates: [], searches: 0, searchErrors: 0, spendUsd: 0, status: 'ok', stoppedBy: null, dropped: [] }
  if (!(await deps.store.tablesExist())) return { ...empty, status: 'table_missing', stoppedBy: 'prospect_pool tables are not created yet' }

  let queryLimit = opts.dryRun ? DRY_RUN_MAX_QUERIES : MAX_QUERIES_PER_RUN
  if (opts.dryRun) {
    const used = await deps.store.dryRunSearchesLast24h()
    queryLimit = Math.min(queryLimit, Math.max(0, DRY_RUN_MAX_SEARCHES_PER_DAY - used))
    if (queryLimit === 0) return { ...empty, stoppedBy: 'dry-run search limit for the day reached' }
  }
  const queries = buildQueries(deps.profile, await deps.store.lastQueryRuns(), queryLimit)
  const known = await deps.store.knownDomains()
  const seen = new Set<string>()
  const result: PlanResult = { ...empty, candidates: [], dropped: [] }
  const perQuery: Candidate[][] = []
  // The site limit cuts the list, so queries take turns instead of the first one filling every slot.
  const collected = () => roundRobin(perQuery).map((c) => ({ ...c, retryCount: 0 }))
  let consecutiveErrors = 0

  for (const query of queries) {
    if ((await deps.store.spentLast24h()) + SEARCH_EST_USD > DAILY_CAP_USD) {
      return cutToSiteLimit({ ...result, candidates: collected(), status: 'cap_reached', stoppedBy: 'daily spend cap' }, opts)
    }
    const one = await searchOne(deps, opts, query, known, seen)
    result.searches++
    result.spendUsd += SEARCH_EST_USD
    result.dropped.push(...one.dropped)
    if (!one.ok) {
      result.searchErrors++
      if (++consecutiveErrors >= 3) {
        return cutToSiteLimit({ ...result, candidates: collected(), stoppedBy: '3 searches failed in a row' }, opts)
      }
      continue
    }
    consecutiveErrors = 0
    perQuery.push(one.candidates)
  }
  result.candidates = collected()
  if (!opts.dryRun) {
    const due = await deps.store.recheckDue(10)
    result.candidates.unshift(...due.filter((d) => !seen.has(d.domain)))
  }
  return cutToSiteLimit(result, opts)
}

/** Keep the first `maxSites` candidates; the rest are recorded as dropped "over the site limit". */
function cutToSiteLimit(result: PlanResult, opts: RunOptions): PlanResult {
  const limit = maxSites(opts)
  const over = result.candidates.slice(limit).map((c): DroppedCandidate => ({
    url: c.sourceUrl || homepageUrl(c.domain), query: c.sourceQuery, stage: 'search', reason: 'over_site_limit',
  }))
  return { ...result, candidates: result.candidates.slice(0, limit), dropped: [...result.dropped, ...over] }
}

function retryPlan(reason: UnreadableReason, prev: number, nowMs: number): { retryCount: number; nextCheckAt: string | null } {
  const retryCount = prev + 1
  const retryable = reason === 'unreachable' || reason === 'timeout'
  if (!retryable || retryCount > MAX_RETRIES) return { retryCount, nextCheckAt: null }
  return { retryCount, nextCheckAt: new Date(nowMs + RETRY_AFTER_DAYS * 86_400_000).toISOString() }
}

function baseRow(deps: PoolDeps, cand: Candidate, retryCount: number): PoolRowInput {
  return {
    poolKey: deps.profile.poolKey, domain: cand.domain, companyName: null, companyType: null, region: null,
    checkState: 'checked', verdict: null, reasonCode: null, evidence: [], contactPageUrl: null, businessEmail: null,
    businessEmailSourceUrl: null, businessEmailSeenOn: null, refusalFound: false, sourceQuery: cand.sourceQuery,
    sourceUrl: cand.sourceUrl, retryCount, nextCheckAt: null,
  }
}

function skipped(domain: string): CandidateOutcome {
  return { domain, state: 'skipped', verdict: null, reason: null, aiCalled: false, aiFailed: false, spendUsd: 0, capStopped: false }
}

async function save(deps: PoolDeps, opts: RunOptions, row: PoolRowInput): Promise<void> {
  if (!opts.dryRun) await deps.store.upsertRow(row)
}

function parseJudgeJson(text: string): unknown {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

export async function processCandidate(
  deps: PoolDeps, opts: RunOptions, cand: Candidate & { retryCount?: number },
): Promise<CandidateOutcome> {
  const prevRetries = cand.retryCount ?? 0
  if (await deps.store.isDoNotContact(cand.domain)) return { ...skipped(cand.domain), doNotContact: true }

  const site = await readSite(cand.domain, deps.profile, { fetchText: deps.fetchText, nowMs: deps.nowMs })
  if (!site.ok) {
    const plan = retryPlan(site.reason, prevRetries, deps.nowMs())
    await save(deps, opts, { ...baseRow(deps, cand, plan.retryCount), checkState: 'unreadable', reasonCode: site.reason, nextCheckAt: plan.nextCheckAt })
    return { ...skipped(cand.domain), state: 'unreadable', reason: site.reason }
  }

  const screen = prefilter(cand.domain, site.pages, deps.profile)
  if (!screen.pass) {
    await save(deps, opts, { ...baseRow(deps, cand, prevRetries), checkState: 'excluded', reasonCode: screen.reason })
    return { ...skipped(cand.domain), state: 'excluded', reason: screen.reason }
  }

  if ((await deps.store.spentLast24h()) + AI_EST_USD > DAILY_CAP_USD) {
    return { ...skipped(cand.domain), reason: 'budget_stop', capStopped: true }
  }
  const spendId = await deps.store.recordSpend({
    kind: 'ai', queryKey: cand.domain, estCostUsd: AI_EST_USD, dryRun: opts.dryRun, runId: opts.requestId,
  })
  let call: JudgeCall
  try {
    call = await deps.judge({ system: JUDGE_SYSTEM, user: buildJudgeInput(site.pages) })
  } catch (err) {
    await deps.store.finishSpend(spendId, { status: 'failed', usage: { error: String(err).slice(0, 200) } })
    return { ...skipped(cand.domain), reason: 'ai_failed', aiCalled: true, aiFailed: true, spendUsd: AI_EST_USD }
  }
  const actual = (call.inputTokens * AI_PRICE_IN_PER_M + call.outputTokens * AI_PRICE_OUT_PER_M) / 1_000_000
  await deps.store.finishSpend(spendId, {
    status: 'done', actualUsd: actual, usage: { input_tokens: call.inputTokens, output_tokens: call.outputTokens },
  })

  const judged = validateJudge(parseJudgeJson(call.text), judgeVisibleText(site.pages))
  const row: PoolRowInput = {
    ...baseRow(deps, cand, prevRetries), companyName: judged.companyName || site.pages[0]?.title.slice(0, 80) || null,
    companyType: judged.type, region: judged.region || null, verdict: judged.verdict, reasonCode: judged.reason,
    evidence: judged.quotes, contactPageUrl: site.contactUrl,
  }
  if (judged.verdict !== 'rejected') applyContacts(deps, row, site.pages, cand.domain, deps.nowMs())
  await save(deps, opts, row)
  return { domain: cand.domain, state: 'checked', verdict: judged.verdict, reason: judged.reason, aiCalled: true, aiFailed: false, spendUsd: Math.max(actual, 0), capStopped: false }
}

/** Mailbox and refusal handling. A refusal statement anywhere on the read pages means no mailbox is kept. */
function applyContacts(deps: PoolDeps, row: PoolRowInput, pages: Array<{ url: string; html: string; text: string }>, host: string, nowMs: number): void {
  const allText = pages.map((p) => p.text).join(' ')
  const refusal = findRefusal(normalizeWs(allText), deps.profile)
  if (refusal) {
    row.refusalFound = true
    return
  }
  if (!deps.profile.recordBusinessEmail) return
  const emails = pages.flatMap((p) => extractEmails(p.html, p.text, p.url))
  const pick = pickBusinessEmail(emails, host, deps.profile)
  if (!pick) return
  row.businessEmail = pick.email
  row.businessEmailSourceUrl = pick.pageUrl
  row.businessEmailSeenOn = new Date(nowMs).toISOString().slice(0, 10)
}

function bump(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1
}

/** Record one dropped candidate; the list stops growing at the limit but the total keeps counting. */
export function recordDropped(receipt: PoolReceipt, entry: DroppedCandidate): void {
  receipt.dropped_total++
  if (receipt.dropped.length < MAX_DROPPED_IN_RECEIPT) receipt.dropped.push(entry)
}

/** A site that was looked at but will not go forward as a lead, with the reason; null when it goes forward or was only paused. */
function siteDropReason(out: CandidateOutcome): DroppedCandidate['reason'] | null {
  if (out.doNotContact) return 'do_not_contact'
  if ((out.state === 'unreadable' || out.state === 'excluded') && out.reason) return out.reason
  if (out.state === 'checked' && out.verdict === 'rejected') return out.reason ?? 'unclear_business'
  return null
}

/** Fold one site's outcome into the receipt. */
export function tally(receipt: PoolReceipt, out: CandidateOutcome): void {
  receipt.spend_usd += out.spendUsd
  if (out.aiCalled) receipt.ai_calls++
  if (out.aiFailed) receipt.ai_failed++
  if (out.reason === 'ai_parse_error') receipt.ai_parse_errors++
  const dropReason = siteDropReason(out)
  if (dropReason) recordDropped(receipt, { url: homepageUrl(out.domain), query: null, stage: 'site', reason: dropReason })
  if (out.state === 'skipped') return
  receipt.checked++
  if (out.state === 'unreadable') bump(receipt.unreadable, String(out.reason))
  else if (out.state === 'excluded') bump(receipt.excluded, String(out.reason))
  else if (out.verdict === 'qualified') receipt.qualified++
  else if (out.verdict === 'unsure') receipt.unsure++
  else if (out.verdict === 'rejected') receipt.rejected++
  if (receipt.sample.length < 10) receipt.sample.push({ domain: out.domain, state: out.state, verdict: out.verdict, reason: out.reason })
}

/** Fold the search stage into the receipt. */
export function applyPlan(receipt: PoolReceipt, plan: PlanResult): void {
  receipt.searches = plan.searches
  receipt.search_errors = plan.searchErrors
  receipt.spend_usd += plan.spendUsd
  receipt.candidates = plan.candidates.length
  receipt.stopped_by = plan.stoppedBy
  receipt.status = plan.status
  // Older step results (before this field existed) replay without it.
  for (const d of plan.dropped ?? []) recordDropped(receipt, d)
  // Every search failing is a failed run, not "found nothing".
  if (plan.searches > 0 && plan.searchErrors === plan.searches) receipt.status = 'failed'
}

export function finalizeReceipt(receipt: PoolReceipt): PoolReceipt {
  receipt.spend_usd = Math.round(receipt.spend_usd * 100_000) / 100_000
  return receipt
}

/** Everything in sequence, for tests and the local trial. Production runs the same pieces step by step. */
export async function runPoolCollect(deps: PoolDeps, opts: RunOptions): Promise<PoolReceipt> {
  if (!runAllowed(opts)) return disabledReceipt(opts)
  const receipt = newReceipt(opts)
  let plan: PlanResult
  try {
    plan = await planSearch(deps, opts)
  } catch (err) {
    return { ...receipt, status: 'failed', stopped_by: String(err).slice(0, 200) }
  }
  applyPlan(receipt, plan)
  if (plan.status === 'table_missing') return receipt

  for (const cand of plan.candidates) {
    const out = await processCandidate(deps, opts, cand)
    tally(receipt, out)
    if (out.capStopped) {
      receipt.status = 'cap_reached'
      receipt.stopped_by = 'daily spend cap'
      break
    }
  }
  return finalizeReceipt(receipt)
}
