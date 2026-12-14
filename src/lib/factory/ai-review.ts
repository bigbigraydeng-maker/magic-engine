// AI review approval for factory reels. Records that an agent reviewed the film, as exactly that: the checklist goes
// to review_ref.checklist_ai with judge 'AI' and checklist_human is never written. Opt-in per client
// (clients.factory_config.ai_review.enabled). Covers Facebook only: the YouTube gate still reads checklist_human.
//
// Trust boundary: the server cannot tell which window or agent sent the request. It refuses a reviewer id equal to
// the producer id and records both, plus the signed-in account that submitted it. The ids are declarations.

import type { SupabaseClient } from '@supabase/supabase-js'
import {
  CHECKLIST_VERSION_V3,
  REEL_AUTO_CHECK_KEYS,
  REEL_HUMAN_CHECK_KEYS_V3,
  checklistPasses,
  humanKeysForReviewRef,
  isValidContentSourceRef,
  validateContentChecklist,
  type ContentCheckItemResult,
} from '@/lib/social/content-review'
import { aiReviewEnabled } from './ai-review-switch'
import { ASSET_ONLY_NOT_PUBLISHABLE, isAssetOnly } from './deliverable'
import { approveBudgetWithinCap } from './review-actions'

export const AI_APPROVAL_SOURCE = 'ai_review'

/**
 * No agent can attest to having listened, so that one item is not asked of it. The server answers it from the
 * human-signed vocal registry instead and refuses the approval when the track is not cleared.
 */
// A function, not a constant: some publish tests replace the checklist module with a partial stand-in.
export const aiCheckKeys = () => REEL_HUMAN_CHECK_KEYS_V3.filter(key => key !== 'bgm_listened_no_vocals')

const AGENT_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,79}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_REVIEW_AGE_MS = 7 * 24 * 60 * 60 * 1000
const CLOCK_SKEW_MS = 5 * 60 * 1000

export interface AiReviewInput {
  reviewerAgent: string
  producerAgent: string
  reviewedAt: string
  /** NZ calendar day the film is scheduled to be published. */
  scheduledFor: string
  summary: string
  checklist: unknown
}

export type AiApproveResult =
  | { ok: true; status: 200; data: Record<string, unknown> }
  | { ok: false; status: number; error: string }

const no = (status: number, error: string): AiApproveResult => ({ ok: false, status, error })
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
const nzDay = (at: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(at)

export function parseAiReviewBody(body: Record<string, unknown>): { ok: true; input: AiReviewInput } | { ok: false; error: string } {
  const input: AiReviewInput = {
    reviewerAgent: text(body.reviewer_agent),
    producerAgent: text(body.producer_agent),
    reviewedAt: text(body.reviewed_at),
    scheduledFor: text(body.scheduled_for),
    summary: text(body.summary).slice(0, 2000),
    checklist: body.checklist_ai,
  }
  if (!AGENT_ID.test(input.reviewerAgent)) return { ok: false, error: 'reviewer_agent is required (an agent id)' }
  if (!AGENT_ID.test(input.producerAgent)) return { ok: false, error: 'producer_agent is required (an agent id)' }
  if (input.reviewerAgent.toLowerCase() === input.producerAgent.toLowerCase()) {
    return { ok: false, error: 'the producer cannot review its own work' }
  }
  if (!Number.isFinite(Date.parse(input.reviewedAt))) return { ok: false, error: 'reviewed_at must be an ISO time' }
  if (!DAY.test(input.scheduledFor)) return { ok: false, error: 'scheduled_for must be YYYY-MM-DD' }
  if (!input.summary) return { ok: false, error: 'summary is required: say what was looked at' }
  return { ok: true, input }
}

/** A review must be recent and of the content as it stands now. `changedAt` unreadable counts as changed. */
export function aiReviewAgeError(reviewedAt: string, changedAt: string, now: Date, what: 'film' | 'post'): string | null {
  const reviewed = Date.parse(reviewedAt)
  if (!Number.isFinite(reviewed)) return 'reviewed_at must be an ISO time'
  if (reviewed > now.getTime() + CLOCK_SKEW_MS) return 'reviewed_at is in the future'
  if (now.getTime() - reviewed > MAX_REVIEW_AGE_MS) return 'the review is older than 7 days'
  const changed = Date.parse(changedAt)
  if (!Number.isFinite(changed) || reviewed < changed) return `the ${what} changed after it was reviewed; review it again`
  return null
}

/** The review must be recent and of the film as it stands now; the publish day must not be past. */
function timingError(input: AiReviewInput, wo: Record<string, unknown>, now: Date): string | null {
  const age = aiReviewAgeError(input.reviewedAt, text(wo.updated_at), now, 'film')
  if (age) return age
  if (input.scheduledFor < nzDay(now)) return 'scheduled_for is already past'
  const weekly = text(rec(rec(wo.brief).weekly_pack).publish_on)
  if (weekly && weekly !== input.scheduledFor) return `scheduled_for does not match the order's publish day ${weekly}`
  return null
}

async function musicItem(brief: unknown): Promise<{ ok: true; item: Record<string, unknown> } | { ok: false; error: string }> {
  const { remotionMusicClearance } = await import('./remotion-music-options.mjs')
  const clearance = remotionMusicClearance(rec(brief).remotion)
  if (clearance.verdict !== 'pass') return { ok: false, error: `music is not cleared for AI approval: ${clearance.reason}` }
  const detail = `server check against the human-signed vocal registry (track ${clearance.track_id}); nobody listened to this film`
  return { ok: true, item: { key: 'bgm_listened_no_vocals', judge: 'AUTO', outcome: 'PASS', detail, source_ref: null } }
}

async function clientAllowsAiReview(supabase: SupabaseClient, clientId: string): Promise<boolean> {
  const { data, error } = await supabase.from('clients').select('factory_config').eq('id', clientId).maybeSingle()
  if (error) return false
  return aiReviewEnabled(data?.factory_config)
}

async function foreignSource(supabase: SupabaseClient, clientId: string, items: ContentCheckItemResult[]): Promise<string | null> {
  const refs = items.map(item => item.source_ref).filter((ref): ref is string => Boolean(ref))
  if (refs.some(ref => !isValidContentSourceRef(ref))) return 'checklist contains an invalid source_ref'
  const ids = Array.from(new Set(refs.filter(r => r.startsWith('client_asset:')).map(r => r.slice('client_asset:'.length))))
  if (ids.length === 0) return null
  const { data, error } = await supabase.from('client_assets').select('id').eq('client_id', clientId).in('id', ids)
  if (error) return `checklist source lookup failed: ${error.message}`
  return (data ?? []).length === ids.length ? null : 'checklist source is not owned by this client'
}

/** in_review -> approved on an agent's review. `submittedBy` is the signed-in account that sent the request. */
export async function applyAiApprove(
  supabase: SupabaseClient,
  id: string,
  input: AiReviewInput,
  submittedBy: string,
  now: Date = new Date(),
): Promise<AiApproveResult> {
  const { data: wo, error } = await supabase.from('content_work_orders').select('*').eq('id', id).maybeSingle()
  if (error) return no(500, error.message)
  if (!wo) return no(404, 'work order not found')
  if (wo.status !== 'in_review') return no(409, `only in_review can be reviewed (status=${wo.status})`)
  if (isAssetOnly(wo.brief)) return no(409, ASSET_ONLY_NOT_PUBLISHABLE)
  const clientId = String(wo.client_id)
  if (!(await clientAllowsAiReview(supabase, clientId))) return no(403, 'AI review approval is not enabled for this client')
  const late = timingError(input, wo, now)
  if (late) return no(422, late)

  const checked = validateContentChecklist(input.checklist, aiCheckKeys(), 'AI')
  if (!checked.ok) return no(400, checked.error)
  if (!checklistPasses(checked.items)) return no(422, 'all AI checklist items must PASS')
  const sourceError = await foreignSource(supabase, clientId, checked.items)
  if (sourceError) return no(422, sourceError)
  const auto = validateContentChecklist(rec(wo.output).quality_checklist_auto, REEL_AUTO_CHECK_KEYS, 'AUTO')
  if (!auto.ok || !checklistPasses(auto.items)) return no(422, 'automatic checklist is incomplete or not measured')
  const music = await musicItem(wo.brief)
  if (!music.ok) return no(422, music.error)

  const prior = { ...rec(wo.review_ref) }
  delete prior.checklist_human
  const budget = approveBudgetWithinCap(prior)
  if (!budget.ok) return no(422, budget.error ?? 'budget over cap')

  const { data: upd, error: updateError } = await supabase
    .from('content_work_orders')
    .update({
      status: 'approved',
      review_ref: {
        ...prior,
        approved_by: `ai:${input.reviewerAgent}`,
        approved_at: now.toISOString(),
        approval_source: AI_APPROVAL_SOURCE,
        approver_scope: 'ai_agent',
        checklist_version: CHECKLIST_VERSION_V3,
        checklist_ai: [...checked.items, music.item],
        ai_review: {
          reviewer_agent: input.reviewerAgent,
          producer_agent: input.producerAgent,
          reviewed_at: input.reviewedAt,
          scheduled_for: input.scheduledFor,
          summary: input.summary,
          submitted_by: submittedBy,
        },
      },
      updated_at: now.toISOString(),
    })
    .eq('id', id)
    .eq('status', 'in_review')
    .select('id')
  if (updateError) return no(500, updateError.message)
  if (!upd || upd.length === 0) return no(409, 'work order no longer in_review')
  return { ok: true, status: 200, data: { status: 'approved', approval_source: AI_APPROVAL_SOURCE } }
}

function aiReceiptPasses(ref: Record<string, unknown>): boolean {
  const review = rec(ref.ai_review)
  const reviewer = text(review.reviewer_agent).toLowerCase()
  const producer = text(review.producer_agent).toLowerCase()
  if (!reviewer || !producer || reviewer === producer) return false
  const items = Array.isArray(ref.checklist_ai) ? ref.checklist_ai.map(rec) : []
  const ai = validateContentChecklist(items.filter(i => i.judge === 'AI'), aiCheckKeys(), 'AI')
  const music = items.filter(i => i.judge === 'AUTO')
  return ai.ok && checklistPasses(ai.items) && music.length === 1 &&
    music[0].key === 'bgm_listened_no_vocals' && music[0].outcome === 'PASS'
}

/**
 * The review half of the publish gate: a complete, passing receipt from a person, or (only when the row says so)
 * from a reviewing agent. The automatic checklist is checked separately by the callers.
 */
export function reviewReceiptPasses(reviewRef: unknown): boolean {
  const ref = rec(reviewRef)
  if (ref.approval_source === AI_APPROVAL_SOURCE) return aiReceiptPasses(ref)
  const human = validateContentChecklist(ref.checklist_human, humanKeysForReviewRef(ref), 'HUMAN')
  return human.ok && checklistPasses(human.items)
}
