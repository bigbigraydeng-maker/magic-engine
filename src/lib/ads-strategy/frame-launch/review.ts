/**
 * Pre-launch review agent. A different role from the producer that drafted the ad.
 *
 * Reads the built PAUSED draft, the client's review rules, the live landing page and the
 * ad's actual pictures, then writes one machine-readable receipt. It never launches.
 * Every gap (no rules, page unreadable, picture unreadable) is a non-pass check, so FAIL.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { canonicalHashOfInput } from '@/lib/kernel/canonical-hash'
import type { AdDraft } from '../ad-draft'
import { parseCreativePool, type CreativePoolEntry } from '../config'
import { ADS_CREATE_ACTION } from '../draft-and-gate'
import { nzToday } from '../promo-window'
import { deterministicChecks, verdictOf, type ReviewCheck } from './review-checks'
import { loadReviewProfile, type FrameReviewProfile } from './review-profile'
import { reviewFrames, VISION_MODEL, type VisionDeps } from './review-vision'
import { insertReceipt, REVIEW_RECEIPT_ACTION, REVIEW_RECEIPT_SCHEMA, type ReviewReceipt } from './receipts'
import { loadFrameHold } from './hold'

export const REVIEWER_ROLE = 'frame_review_agent'
const PAGE_TIMEOUT_MS = 20_000
const MAX_PAGE_BYTES = 2 * 1024 * 1024

export interface ReviewDeps {
  fetchPage: (url: string, allowedDomains: readonly string[]) => Promise<string | null>
  vision: VisionDeps
}

export type ReviewOutcome =
  | { ok: true; receiptId: string | null; receipt: ReviewReceipt; draft: AdDraft }
  | { ok: false; reason: string }

/** Pure: HTML to visible text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#36;|&dollar;/gi, '$')
    .replace(/&#8211;|&ndash;/gi, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

function hostAllowed(url: string, domains: readonly string[]): boolean {
  try {
    const u = new URL(url)
    const h = u.hostname.toLowerCase()
    return u.protocol === 'https:' && domains.some((d) => h === d || h.endsWith(`.${d}`))
  } catch {
    return false
  }
}

/** Live page text. Null when it cannot be read or ends up off the client's domains. */
export async function fetchLandingText(url: string, allowedDomains: readonly string[]): Promise<string | null> {
  if (!hostAllowed(url, allowedDomains)) return null
  try {
    const res = await fetch(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) })
    if (!res.ok || !hostAllowed(res.url || url, allowedDomains)) return null
    const buf = Buffer.from(await res.arrayBuffer())
    if (buf.length === 0 || buf.length > MAX_PAGE_BYTES) return null
    const text = htmlToText(buf.toString('utf8'))
    return text.length > 0 ? text : null
  } catch {
    return null
  }
}

interface DraftRow {
  status: string
  draft: AdDraft
}

async function loadBuiltDraft(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<DraftRow | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftActionId)
    .eq('client_id', clientId)
    .eq('action_type', ADS_CREATE_ACTION)
    .maybeSingle()
  if (error || !data) return null
  const p = (data as { payload?: { status?: unknown; draft?: unknown } }).payload
  if (!p || typeof p.status !== 'string' || !p.draft || typeof p.draft !== 'object') return null
  return { status: p.status, draft: p.draft as AdDraft }
}

/** The client's creative pool, re-read for every review. Null when it cannot be read. */
async function loadCreativePool(sb: SupabaseClient, clientId: string): Promise<CreativePoolEntry[] | null> {
  const { data, error } = await sb.from('ad_strategy_configs').select('creative_pool').eq('client_id', clientId).maybeSingle()
  if (error || !data) return null
  return parseCreativePool((data as { creative_pool?: unknown }).creative_pool)
}

async function runChecks(
  draft: AdDraft,
  profile: FrameReviewProfile,
  producer: string,
  deps: ReviewDeps,
  ctx: { pool: CreativePoolEntry[] | null; today: string },
): Promise<ReviewCheck[]> {
  const pageText = draft.linkUrl ? await deps.fetchPage(draft.linkUrl, profile.landingDomains).catch(() => null) : null
  const fixed = deterministicChecks({ draft, profile, pageText, producer, reviewer: REVIEWER_ROLE, ...ctx })
  const visual = await reviewFrames(draft, profile, deps.vision)
  return [...fixed, ...visual]
}

export async function reviewFrameDraft(args: {
  sb: SupabaseClient
  clientId: string
  draftActionId: string
  deps: ReviewDeps
  now: Date
  dryRun: boolean
}): Promise<ReviewOutcome> {
  const row = await loadBuiltDraft(args.sb, args.clientId, args.draftActionId)
  if (!row) return { ok: false, reason: '读不到这条草稿。' }
  if (row.status !== 'awaiting_approval') return { ok: false, reason: `这条草稿现在是「${row.status}」，不审。` }
  const hold = await loadFrameHold(args.sb, args.clientId, args.draftActionId)
  const producer = hold.ok ? hold.producer : ''
  const profile = await loadReviewProfile(args.sb, args.clientId, args.now)
  const checks: ReviewCheck[] = []
  if (!hold.ok) checks.push({ key: 'frame_agent_origin', status: 'fail', detail: hold.reason })
  if (!profile.ok) checks.push({ key: 'review_profile', status: 'unreadable', detail: profile.reason })
  else {
    const pool = await loadCreativePool(args.sb, args.clientId).catch(() => null)
    const ctx = { pool, today: nzToday(args.now.getTime()) }
    checks.push(...(await runChecks(row.draft, profile.value, producer, args.deps, ctx)))
  }
  const receipt: ReviewReceipt = {
    schema: REVIEW_RECEIPT_SCHEMA,
    verdict: verdictOf(checks),
    draftActionId: args.draftActionId,
    draftHash: canonicalHashOfInput(row.draft),
    producer,
    reviewer: REVIEWER_ROLE,
    model: profile.ok ? VISION_MODEL : null,
    checks,
    reviewedAt: args.now.toISOString(),
    dryRun: args.dryRun,
  }
  // A dry-run receipt is stored too (as evidence); receiptLaunchBlock refuses to launch on it.
  const receiptId = await insertReceipt(args.sb, args.clientId, REVIEW_RECEIPT_ACTION, receipt)
  if (!receiptId) return { ok: false, reason: '审核回执写不进去，不开投。' }
  return { ok: true, receiptId, receipt, draft: row.draft }
}
