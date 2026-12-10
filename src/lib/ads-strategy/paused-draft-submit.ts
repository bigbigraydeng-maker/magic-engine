/**
 * Issue the paused-draft card, and build only after that card is confirmed.
 * The build calls the existing paused publisher. It never activates a campaign.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { KernelDeps } from '@/lib/kernel/deps'
import { canonicalHashOfInput } from '@/lib/kernel/canonical-hash'
import { assertMayClick, contentFingerprint, decideConfirmationCard, issueConfirmationCard, normalizeFacts, type CardClicker, type CardResolution, type ConfirmationCardView } from '@/lib/confirmation-card'
import { notesFor } from '@/lib/confirmation-card/records'
import { voidStaleCard } from '@/lib/confirmation-card/settle'
import { ConfirmationCardError } from '@/lib/confirmation-card/errors'
import { confirmByStandingRule, STANDING_CONFIRMER } from '@/lib/confirmation-card/standing-confirm'
import { pausedDraftStandingRule } from './paused-draft-standing'
import type { CardFacts } from '@/lib/confirmation-card/facts'
import { markOrHold } from './independent-review-gate'
import { draftProposalText } from './independent-review'
import { isExpired, readStoredCard } from '@/lib/confirmation-card/view'
import type { AdDraft, InheritedAdSetSpend } from './ad-draft'
import { withInheritedSpend, withoutInheritedSpend } from './ad-draft'
import { createDraftForApproval, type CreateDraftDeps, type CreateDraftOutcome } from './draft-and-gate'
import { isCleanPartnerRefusal } from './partner-page'
import {
  PAUSED_DRAFT_HOLD,
  metaErrorClass,
  pausedDraftBlock,
  pausedDraftCeiling,
  pausedDraftFacts,
  pausedDraftRetry,
  plainMetaError,
  type PausedDraftReview,
  type PriorPausedFailure,
} from './paused-draft-facts'

type HoldStatus = 'holding' | 'building' | 'declined' | 'built' | 'refused' | 'failed' | 'expired'

const PENDING_CAP = 50
const ACCOUNT_CHANGED = '广告账户已经换过了，这张卡不能用来建。请重新出一张确认卡。'
const CARD_GONE = '这张卡已经作废，没有去建。'

interface LinkedRun {
  status: string
  input: Record<string, unknown>
}

type HoldFate = 'live' | 'settled' | 'expired' | 'replaced'

interface HoldPayload {
  status: HoldStatus
  cardRunId: string
  subjectKey: string
  fingerprint: string
  draftHash: string
  draft: AdDraft
  adAccountId: string
  accountLabel: string
  resultLine?: string
  errorClass?: string
  clickedBy?: string | null
  queued?: boolean
  wroteMeta?: boolean
  /** Set only by the frame agent entry: this draft may launch itself after an independent review. */
  origin?: 'frame_agent'
  /** Who drafted it (the agent key), recorded so the reviewer can prove it is a different role. */
  producer?: string
  /** flywheel_actions id of the built PAUSED draft (ads.create_ad), once built. */
  draftActionId?: string
}

/** The frame agent entry marks its drafts so only they can go on to the review-then-launch line. */
export interface FrameAgentOrigin {
  kind: 'frame_agent'
  producer: string
}

interface HoldRow {
  id: string
  payload: HoldPayload
}

export interface PausedDraftSubmitResult {
  card: ConfirmationCardView | null
  wroteMeta: boolean
  queued: boolean
  resultLine: string
  clickedBy: string | null
  /** flywheel_actions id of the built PAUSED draft, when one was built and queued. */
  draftActionId?: string
}

type CreatePaused = (draft: AdDraft, deps: CreateDraftDeps) => Promise<CreateDraftOutcome>

/** What the build needs, whether a person clicked or the client's standing rule confirmed. */
interface BuildCtx {
  kernel: KernelDeps
  clientId: string
  runId: string
  review: PausedDraftReview
  resolveDeps?: () => Promise<CreateDraftDeps | null>
  createPaused?: CreatePaused
}

type ConfirmCard = () => Promise<ConfirmationCardView | null>

async function factsAfterReview(
  sb: KernelDeps['supabase'],
  draft: AdDraft,
  accountLabel: string,
  review: PausedDraftReview,
): Promise<CardFacts> {
  const facts = pausedDraftFacts(draft, accountLabel, review)
  const blocked = pausedDraftBlock(draft, accountLabel, review) !== null
  const marked = await markOrHold(sb, draft.clientId, facts.hardChecks, blocked, draftProposalText(draft))
  if (marked.kind === 'return') {
    throw new ConfirmationCardError('rule_blocked', `独立复核退回：${marked.reason}`)
  }
  return { ...facts, hardChecks: marked.checks }
}

export async function issuePausedDraftCard(args: {
  kernel: KernelDeps
  clientId: string
  clicker: CardClicker
  draft: AdDraft
  accountLabel: string
  review: PausedDraftReview
  now?: Date
  readSpend?: (draft: AdDraft) => Promise<{ ok: true; spend: InheritedAdSetSpend } | { ok: false; error: string }>
  origin?: FrameAgentOrigin
}): Promise<ConfirmationCardView> {
  const draft = await draftShownOnCard(args)
  const facts = await factsAfterReview(args.kernel.supabase, draft, args.accountLabel, args.review)
  const draftHash = canonicalHashOfInput(draft)
  const fingerprint = contentFingerprint(normalizeFacts(facts))
  const now = args.now ?? args.kernel.now()
  await releaseDeadHolds(args.kernel.supabase, args.clientId, now, {
    subjectKey: facts.subjectKey,
    fingerprint,
  })
  await assertCanIssue(args.kernel.supabase, args.clientId, draftHash, fingerprint)
  const card = await issueConfirmationCard(args.kernel, {
    clientId: args.clientId,
    clicker: args.clicker,
    facts,
    now,
  })
  const existing = await rowsFor(args.kernel.supabase, args.clientId, 'payload->>cardRunId', card.runId)
  if (existing.length > 0) return card
  await insertHold(args.kernel.supabase, args.clientId, {
    status: 'holding',
    cardRunId: card.runId,
    subjectKey: facts.subjectKey,
    fingerprint: card.fingerprint,
    draftHash,
    draft,
    adAccountId: args.review.adAccountId,
    accountLabel: args.accountLabel,
    ...(args.origin ? { origin: 'frame_agent' as const, producer: args.origin.producer } : {}),
  })
  return card
}

export interface PausedDraftIssueOrBuild {
  card: ConfirmationCardView
  /** Null = the card waits for a person. Set = the standing rule confirmed it and the build ran. */
  built: PausedDraftSubmitResult | null
  /** Why it still waits for a person, when the standing rule did not apply. */
  waitingReason: string | null
}

/**
 * PM 2026-12-10: issue the paused-draft card, then, when the client's frame lets AI act
 * inside it, confirm it under that standing rule and build the PAUSED draft right away.
 * Same checks as a click. Going live still needs a person on the go-live card.
 */
export async function issuePausedDraftCardOrBuild(
  args: Parameters<typeof issuePausedDraftCard>[0] & {
    resolveDeps: () => Promise<CreateDraftDeps | null>
    createPaused?: CreatePaused
    /** False for the client's own staff: their ask still waits for an operator. */
    askerIsOperator: boolean
  },
): Promise<PausedDraftIssueOrBuild> {
  const card = await issuePausedDraftCard(args)
  if (card.status !== 'waiting') return { card, built: null, waitingReason: null }
  // The frame agent entry has its own key, scope and frame gate; its drafts still only build PAUSED.
  if (!args.askerIsOperator && !args.origin) return { card, built: null, waitingReason: '客户自己的账号申请的草稿，仍要我们的人点。' }
  const now = args.now ?? args.kernel.now()
  const hold = await holdForRun(args.kernel.supabase, args.clientId, card.runId)
  const rule = await pausedDraftStandingRule(args.kernel.supabase, args.clientId, hold.payload.draft, now)
  if (!rule.ok) return { card, built: null, waitingReason: rule.reason }
  if (hold.payload.status !== 'holding') return { card, built: finished(hold.payload), waitingReason: null }
  const ctx: BuildCtx = { ...args, runId: card.runId }
  const miss: { reason: string | null } = { reason: null }
  // Only errors before the approval mean "nothing built". Anything after it propagates.
  const confirm: ConfirmCard = async () => {
    try {
      return await confirmByStandingRule(args.kernel, {
        clientId: args.clientId,
        runId: card.runId,
        expectedDecisionId: card.expectedDecisionId,
        fingerprint: card.fingerprint,
        ruleNote: rule.note,
        now,
      })
    } catch (error) {
      if (!(error instanceof ConfirmationCardError)) throw error
      miss.reason = error.message
      return null
    }
  }
  const built = await confirmAndBuild(ctx, hold, confirm)
  if (miss.reason !== null) return { card, built: null, waitingReason: miss.reason }
  return { card: built.card ?? card, built, waitingReason: null }
}

async function draftShownOnCard(args: Parameters<typeof issuePausedDraftCard>[0]): Promise<AdDraft> {
  const clean = withoutInheritedSpend({ ...args.draft, clientId: args.clientId })
  if (!clean.existingAdSetId) return clean
  if (!args.readSpend) {
    throw new ConfirmationCardError('invalid', '还没读到这个广告组的真实预算，没有出卡。')
  }
  const read = await args.readSpend(clean)
  if (!read.ok) throw new ConfirmationCardError('invalid', read.error)
  return withInheritedSpend(clean, read.spend)
}

export async function submitPausedDraftCard(args: {
  kernel: KernelDeps
  clientId: string
  runId: string
  clicker: CardClicker
  resolution: CardResolution
  expectedDecisionId: string
  fingerprint: string
  review: PausedDraftReview
  resolveDeps?: () => Promise<CreateDraftDeps | null>
  createPaused?: CreatePaused
  now?: Date
}): Promise<PausedDraftSubmitResult> {
  assertMayClick(args.clicker, args.clientId)
  const now = args.now ?? args.kernel.now()
  await releaseDeadHolds(args.kernel.supabase, args.clientId, now, null)
  const hold = await holdForRun(args.kernel.supabase, args.clientId, args.runId)
  if (hold.payload.fingerprint !== args.fingerprint) {
    throw new ConfirmationCardError('stale', '你看到的内容已经不是这一张卡了。请刷新后再点。')
  }
  if (hold.payload.status !== 'holding') return finished(hold.payload)
  if (args.resolution === 'decline') return decline(args, hold)
  return confirmAndBuild(args, hold, () => confirmedCard(args))
}

async function decline(
  args: Parameters<typeof submitPausedDraftCard>[0],
  hold: HoldRow,
): Promise<PausedDraftSubmitResult> {
  const card = await decideConfirmationCard(args.kernel, decisionArgs(args))
  const who = await clickedBy(args.kernel, args.runId)
  const next = { ...hold.payload, status: 'declined' as const, clickedBy: who, queued: false }
  await save(args.kernel.supabase, args.clientId, hold.id, next)
  return { card, wroteMeta: false, queued: false, resultLine: card.statusLine, clickedBy: who }
}

async function confirmAndBuild(
  args: BuildCtx,
  hold: HoldRow,
  confirm: ConfirmCard,
): Promise<PausedDraftSubmitResult> {
  if (hold.payload.adAccountId !== args.review.adAccountId) return rejectAccountChange(args, hold)
  const card = await confirm()
  if (!card) return { card: null, wroteMeta: false, queued: false, resultLine: '这张卡已经不能用来建草稿。', clickedBy: null }
  const who = await clickedBy(args.kernel, args.runId)
  const blocked = await pauseBlock(hold, args.review, args.kernel.supabase, args.clientId)
  if (blocked) return refuse(args, hold, who, blocked, card)
  const deps = args.resolveDeps ? await args.resolveDeps() : null
  if (!deps) return fail(args, hold, who, card, '拿不到广告授权，没有去建。', 'no-token')
  if (deps.adAccountId !== hold.payload.adAccountId) return rejectAccountChange(args, hold)
  if (!(await claim(args.kernel.supabase, args.clientId, hold.id, { ...hold.payload, clickedBy: who }))) {
    const again = await holdForRun(args.kernel.supabase, args.clientId, args.runId)
    return finished(again.payload, card)
  }
  return publish(args, hold, who, card, {
    ...deps,
    adAccountId: hold.payload.adAccountId,
    maxDailyBudget: pausedDraftCeiling(args.review),
    accountLabel: hold.payload.accountLabel,
  })
}

async function confirmedCard(
  args: Parameters<typeof submitPausedDraftCard>[0],
): Promise<ConfirmationCardView | null> {
  const run = await args.kernel.requireRun(args.runId)
  if (run.client_id !== args.clientId) return null
  if (run.status === 'authorized') return null
  if (run.status !== 'pending_approval') return null
  const card = await decideConfirmationCard(args.kernel, decisionArgs(args))
  return card.status === 'confirmed' ? card : null
}

async function pauseBlock(
  hold: HoldRow,
  review: PausedDraftReview,
  sb: SupabaseClient,
  clientId: string,
): Promise<string | null> {
  const reason = pausedDraftBlock(hold.payload.draft, hold.payload.accountLabel, review)
  if (reason) return `没有去建。${reason}`
  return retryBlock(sb, clientId, hold.payload)
}

async function retryBlock(sb: SupabaseClient, clientId: string, payload: HoldPayload): Promise<string | null> {
  const prior = await priorFailures(sb, clientId, payload)
  const retry = pausedDraftRetry(prior, payload.fingerprint)
  if (retry === 'allow') return null
  if (retry === 'same') return '这份草稿上次没建成，内容没变，没有再去建。'
  return '同一类错误已经出现过，这次没有再去建，请交给开发处理。'
}

async function publish(
  args: BuildCtx,
  hold: HoldRow,
  who: string | null,
  card: ConfirmationCardView,
  deps: CreateDraftDeps,
): Promise<PausedDraftSubmitResult> {
  try {
    const outcome = await (args.createPaused ?? createDraftForApproval)(hold.payload.draft, deps)
    return recordOutcome(args, hold, who, card, outcome)
  } catch {
    return fail(args, hold, who, card, '建暂停草稿没有完成，没有再试。', 'thrown')
  }
}

async function rejectAccountChange(
  args: BuildCtx,
  hold: HoldRow,
): Promise<PausedDraftSubmitResult> {
  const run = await args.kernel.requireRun(args.runId)
  await voidStaleCard(args.kernel, run)
  await save(args.kernel.supabase, args.clientId, hold.id, {
    ...hold.payload,
    status: 'refused',
    resultLine: ACCOUNT_CHANGED,
    queued: false,
    wroteMeta: false,
  })
  return { card: null, wroteMeta: false, queued: false, resultLine: ACCOUNT_CHANGED, clickedBy: null }
}

async function recordOutcome(
  args: BuildCtx,
  hold: HoldRow,
  who: string | null,
  card: ConfirmationCardView,
  outcome: CreateDraftOutcome,
): Promise<PausedDraftSubmitResult> {
  const queued = outcome.status === 'awaiting_approval'
  const wroteMeta = queued || outcome.status === 'blocked'
  const line = outcomeLine(who, outcome)
  const errorClass = outcome.status === 'failed' ? metaErrorClass(outcome.error ?? '') : undefined
  const status: HoldStatus = queued ? 'built' : outcome.status === 'blocked' ? 'built' : 'failed'
  const draftActionId = queued && outcome.actionId ? outcome.actionId : undefined
  await save(args.kernel.supabase, args.clientId, hold.id, {
    ...hold.payload,
    status,
    resultLine: line,
    errorClass,
    clickedBy: who,
    queued,
    wroteMeta,
    ...(draftActionId ? { draftActionId } : {}),
  })
  return { card, wroteMeta, queued, resultLine: line, clickedBy: who, ...(draftActionId ? { draftActionId } : {}) }
}

function outcomeLine(who: string | null, outcome: CreateDraftOutcome): string {
  const name = who ?? '有人'
  if (outcome.status === 'awaiting_approval' && who === STANDING_CONFIRMER) {
    return `${STANDING_CONFIRMER}自动确认，没等人点。暂停草稿已建好并进审批队列，开投仍要本人点。`
  }
  if (outcome.status === 'awaiting_approval') return `${name} 点了确认。暂停草稿已进审批队列。`
  if (outcome.status === 'blocked') return `${name} 点了确认。已经建成暂停，回读对不上，保持暂停，不删除。`
  if (isCleanPartnerRefusal(outcome.error)) return `${name} 点了确认。${outcome.error}`
  return `${name} 点了确认。${plainMetaError(outcome.error ?? '没有建成')}`
}

async function fail(
  args: BuildCtx,
  hold: HoldRow,
  who: string | null,
  card: ConfirmationCardView,
  line: string,
  errorClass: string,
): Promise<PausedDraftSubmitResult> {
  await save(args.kernel.supabase, args.clientId, hold.id, {
    ...hold.payload,
    status: 'failed',
    resultLine: line,
    errorClass,
    clickedBy: who,
    queued: false,
  })
  return { card, wroteMeta: false, queued: false, resultLine: line, clickedBy: who }
}

async function refuse(
  args: BuildCtx,
  hold: HoldRow,
  who: string | null,
  line: string,
  card: ConfirmationCardView,
): Promise<PausedDraftSubmitResult> {
  await save(args.kernel.supabase, args.clientId, hold.id, {
    ...hold.payload,
    status: 'refused',
    resultLine: line,
    clickedBy: who,
    queued: false,
  })
  return { card, wroteMeta: false, queued: false, resultLine: line, clickedBy: who }
}

function finished(payload: HoldPayload, card: ConfirmationCardView | null = null): PausedDraftSubmitResult {
  const stuck = payload.status === 'building'
  return {
    card,
    wroteMeta: payload.wroteMeta === true,
    queued: payload.queued === true,
    resultLine: payload.resultLine ?? (stuck ? '上次建到一半，没有再自动建一次。' : '这张卡已经有结果了，没有再去建。'),
    clickedBy: payload.clickedBy ?? null,
  }
}

function decisionArgs(args: Parameters<typeof submitPausedDraftCard>[0]) {
  return {
    clientId: args.clientId,
    runId: args.runId,
    clicker: args.clicker,
    resolution: args.resolution,
    expectedDecisionId: args.expectedDecisionId,
    fingerprint: args.fingerprint,
    now: args.now,
  }
}

async function clickedBy(kernel: KernelDeps, runId: string): Promise<string | null> {
  const run = await kernel.requireRun(runId)
  if (!run.authorization_decision_id) return null
  const notes = await notesFor(kernel.supabase, [run.authorization_decision_id])
  return notes.get(run.authorization_decision_id)?.decidedBy ?? null
}

function holdFate(
  payload: HoldPayload,
  run: LinkedRun | undefined,
  now: Date,
  incoming: { subjectKey: string; fingerprint: string } | null,
): HoldFate {
  if (!run) return 'live'
  if (run.status !== 'pending_approval') return 'settled'
  if (!incoming) return 'live'
  const stored = readStoredCard(run.input)
  if (stored && isExpired(stored.issuedAt, now, stored.lifetime)) return 'expired'
  const replaced = payload.subjectKey === incoming.subjectKey && payload.fingerprint !== incoming.fingerprint
  return stored && replaced ? 'replaced' : 'live'
}

async function linkedRuns(sb: SupabaseClient, ids: string[]): Promise<Map<string, LinkedRun>> {
  const found = new Map<string, LinkedRun>()
  const unique = [...new Set(ids)]
  if (unique.length === 0) return found
  const { data, error } = await sb.from('action_runs').select('id, status, input').in('id', unique)
  if (error) throw new ConfirmationCardError('invalid', '建草稿的记录读不出来，没有去建。')
  for (const row of (data ?? []) as Array<{ id?: unknown; status?: unknown; input?: unknown }>) {
    if (typeof row.id !== 'string' || typeof row.status !== 'string') continue
    if (!row.input || typeof row.input !== 'object') continue
    found.set(row.id, { status: row.status, input: row.input as Record<string, unknown> })
  }
  return found
}

/** Drop holds whose card has expired, been replaced, or already been settled. */
async function releaseDeadHolds(
  sb: SupabaseClient,
  clientId: string,
  now: Date,
  incoming: { subjectKey: string; fingerprint: string } | null,
): Promise<void> {
  const holding = await rowsFor(sb, clientId, 'payload->>status', 'holding')
  const runs = await linkedRuns(sb, holding.map((row) => row.payload.cardRunId))
  for (const row of holding) {
    const fate = holdFate(row.payload, runs.get(row.payload.cardRunId), now, incoming)
    if (fate === 'live') continue
    if (!incoming && fate !== 'settled') continue
    await expireIfHolding(sb, clientId, row.id, {
      ...row.payload,
      status: 'expired',
      resultLine: row.payload.resultLine ?? CARD_GONE,
    })
  }
}

async function assertCanIssue(
  sb: SupabaseClient,
  clientId: string,
  draftHash: string,
  fingerprint: string,
): Promise<void> {
  const holding = await rowsFor(sb, clientId, 'payload->>status', 'holding')
  const building = await rowsFor(sb, clientId, 'payload->>status', 'building')
  if (holding.length + building.length >= PENDING_CAP) {
    throw new ConfirmationCardError('invalid', '待处理的建草稿记录太多，没有再出新卡。')
  }
  const byDraft = await rowsFor(sb, clientId, 'payload->>draftHash', draftHash)
  const byPrint = await rowsFor(sb, clientId, 'payload->>fingerprint', fingerprint)
  const busy = [...byDraft, ...byPrint].some((row) => row.payload.status === 'building' || row.payload.status === 'built')
  if (busy) throw new ConfirmationCardError('invalid', '这份草稿已经在建或已经送审，没有再出一张卡。')
}

async function rowsFor(
  sb: SupabaseClient,
  clientId: string,
  column: string,
  value: string,
): Promise<HoldRow[]> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('id, payload')
    .eq('client_id', clientId)
    .eq('action_type', PAUSED_DRAFT_HOLD)
    .eq(column, value)
  if (error) throw new ConfirmationCardError('invalid', '建草稿的记录读不出来，没有去建。')
  return ((data ?? []) as Array<{ id?: unknown; payload?: unknown }>).flatMap(asHold)
}

async function holdForRun(sb: SupabaseClient, clientId: string, runId: string): Promise<HoldRow> {
  const rows = await rowsFor(sb, clientId, 'payload->>cardRunId', runId)
  if (rows.length !== 1) throw new ConfirmationCardError('not_found', '找不到这张建草稿的确认卡。')
  const row = rows[0]
  if (!row) throw new ConfirmationCardError('not_found', '找不到这张建草稿的确认卡。')
  return row
}

async function priorFailures(sb: SupabaseClient, clientId: string, payload: HoldPayload): Promise<PriorPausedFailure[]> {
  return (await rowsFor(sb, clientId, 'payload->>subjectKey', payload.subjectKey))
    .filter((row) => row.payload.status === 'failed' && row.payload.cardRunId !== payload.cardRunId)
    .map((row) => ({ fingerprint: row.payload.fingerprint, errorClass: row.payload.errorClass ?? 'meta-other' }))
}

async function insertHold(sb: SupabaseClient, clientId: string, payload: HoldPayload): Promise<void> {
  const { error } = await sb.from('flywheel_actions').insert({
    client_id: clientId,
    flywheel: 'ads',
    action_type: PAUSED_DRAFT_HOLD,
    execution_mode: 'in_house',
    payload,
  })
  if (error) throw new ConfirmationCardError('invalid', '确认卡记下了，但建草稿的底稿没存住，没有去建。')
}

async function claim(sb: SupabaseClient, clientId: string, id: string, payload: HoldPayload): Promise<boolean> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .update({ payload: { ...payload, status: 'building' } })
    .eq('id', id)
    .eq('client_id', clientId)
    .eq('payload->>status', 'holding')
    .select('id')
    .maybeSingle()
  return !error && Boolean((data as { id?: string } | null)?.id)
}

/** A confirm may have moved the row off holding since this snapshot was read. */
async function expireIfHolding(
  sb: SupabaseClient,
  clientId: string,
  id: string,
  payload: HoldPayload,
): Promise<void> {
  const { error } = await sb
    .from('flywheel_actions')
    .update({ payload })
    .eq('id', id)
    .eq('client_id', clientId)
    .eq('payload->>status', 'holding')
  if (error) throw new ConfirmationCardError('invalid', '结果没能记下。没有再去建一次。')
}

async function save(sb: SupabaseClient, clientId: string, id: string, payload: HoldPayload): Promise<void> {
  const { error } = await sb
    .from('flywheel_actions')
    .update({ payload })
    .eq('id', id)
    .eq('client_id', clientId)
  if (error) throw new ConfirmationCardError('invalid', '结果没能记下。没有再去建一次。')
}

function asHold(row: { id?: unknown; payload?: unknown }): HoldRow[] {
  if (typeof row.id !== 'string' || !row.payload || typeof row.payload !== 'object') return []
  const payload = row.payload as HoldPayload
  if (payload.cardRunId && payload.fingerprint && payload.draft) return [{ id: row.id, payload }]
  return []
}

export async function pausedDraftResultLines(
  sb: SupabaseClient,
  clientId: string,
): Promise<Map<string, string>> {
  const lines = new Map<string, string>()
  try {
    const { data, error } = await sb
      .from('flywheel_actions')
      .select('id, payload')
      .eq('client_id', clientId)
      .eq('action_type', PAUSED_DRAFT_HOLD)
    if (error) return lines
    for (const row of ((data ?? []) as Array<{ id?: unknown; payload?: unknown }>).flatMap(asHold)) {
      if (row.payload.resultLine) lines.set(row.payload.cardRunId, row.payload.resultLine)
    }
  } catch {
    return lines
  }
  return lines
}
