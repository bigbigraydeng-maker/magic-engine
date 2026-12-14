/**
 * AI review of one Facebook Post in a daily plan, recorded as exactly that: judge 'AI', reviewer_role 'ai-agent',
 * plus who reviewed, who made it, when, and which signed-in account sent it. Same per-client switch as films
 * (clients.factory_config.ai_review.enabled). A person's decision always wins: an agent cannot replace one.
 *
 * The approval is tied to the Post's own words, link and picture id, not only to the plan version: a Post edited in
 * place keeps its version (it has happened), and its old approval must stop counting. Re-saving a plan drops its review
 * record, so the Posts a person sent back are carried over by fingerprint and stay closed to agents until they change.
 *
 * Trust boundary (same as films): the server cannot tell which agent sent the request. It refuses a reviewer name
 * equal to the producer name and stores both; the names and `reviewed_at` are declarations.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { aiReviewAgeError, parseAiReviewBody, type AiReviewInput } from '@/lib/factory/ai-review'
import { aiReviewEnabled } from '@/lib/factory/ai-review-switch'
import {
  POST_HUMAN_CHECK_KEYS,
  aiPostChecklistPasses,
  checklistPasses,
  postChecklistPasses,
  validateContentChecklist,
  type ContentCheckItemResult,
} from '@/lib/social/content-review'
import {
  CampaignDailyPostAiReviewCommandSchema,
  type CampaignDailyPlanData,
  type CampaignDailyPostDraft,
  type CampaignDailyPostReviewCommand,
  type CampaignDailyPostReviewDecision,
} from './daily-plan'

export interface Refusal {
  ok: false
  status: number
  error: string
  detail?: string
}

export interface AiPostReview {
  ok: true
  /** Same target and verdict fields as a person's command, so both go through the same plan checks. */
  command: Omit<CampaignDailyPostReviewCommand, 'checklist_human'>
  input: AiReviewInput
  items: ContentCheckItemResult[]
  /** Fingerprint of the Post the agent actually read (from the plan GET). */
  postFingerprint: string
}

/** What identifies a Post's content; its time of day is not content. A new Post field must be listed here to compile. */
const POST_CONTENT: Record<Exclude<keyof CampaignDailyPostDraft, 'publish_time'>, true> = {
  hook: true, body: true, cta: true, cta_url: true, image_asset_id: true,
}

export function postFingerprint(post: CampaignDailyPostDraft): string {
  const keys = Object.keys(POST_CONTENT).sort() as Array<keyof typeof POST_CONTENT>
  return createHash('sha256').update(JSON.stringify(keys.map(key => [key, post[key] ?? null]))).digest('hex')
}

/** Posts a person sent back, as of this stored plan: the ones already carried over plus the ones in its review record. */
export function humanRejectedPosts(plan: Partial<CampaignDailyPlanData> | null): string[] | undefined {
  // Old or damaged rows must not stop a plan from being saved.
  const list = <T>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : [])
  const sentBack = list(plan?.bundles).flatMap(bundle => {
    const review = plan?.review_meta?.posts?.[bundle.date]
    const byPerson = review?.verdict === 'NEEDS_REVISION' && review.reviewer_role !== 'ai-agent'
    return byPerson && bundle.post ? [postFingerprint(bundle.post)] : []
  })
  const all = Array.from(new Set([...list(plan?.human_rejected_posts), ...sentBack]))
  return all.length > 0 ? all : undefined
}

const no = (status: number, error: string, detail?: string): Refusal => ({ ok: false, status, error, ...(detail ? { detail } : {}) })

export const isAiReviewRequest = (body: unknown): boolean =>
  typeof body === 'object' && body !== null && (body as Record<string, unknown>).action === 'approve_ai'

/** A read that fails is a refusal, never "off" or "on". */
async function switchRefusal(supabase: SupabaseClient, clientId: string): Promise<Refusal | null> {
  const { data, error } = await supabase.from('clients').select('factory_config').eq('id', clientId).maybeSingle()
  if (error) return no(500, 'AI_REVIEW_SWITCH_UNREADABLE')
  return aiReviewEnabled(data?.factory_config) ? null : no(403, 'AI_REVIEW_NOT_ENABLED')
}

/** Everything about the request itself: shape, two different agents, all five checks passed, and the client's switch. */
export async function readAiPostReview(supabase: SupabaseClient, clientId: string, body: unknown): Promise<AiPostReview | Refusal> {
  const parsed = CampaignDailyPostAiReviewCommandSchema.safeParse(body)
  if (!parsed.success) return no(400, 'INVALID_REVIEW_COMMAND', parsed.error.issues[0]?.message)
  const { campaign_id, plan_id, expected_plan_revision, expected_review_revision, date } = parsed.data
  const ai = parseAiReviewBody({ ...parsed.data, scheduled_for: date })
  if (!ai.ok) return no(400, 'INVALID_AI_REVIEW', ai.error)
  const checklist = validateContentChecklist(ai.input.checklist, POST_HUMAN_CHECK_KEYS, 'AI')
  if (!checklist.ok) return no(400, 'INVALID_CHECKLIST', checklist.error)
  if (!checklistPasses(checklist.items)) return no(422, 'AI_CHECKLIST_INCOMPLETE')
  const off = await switchRefusal(supabase, clientId)
  if (off) return off
  return {
    ok: true,
    command: { campaign_id, plan_id, expected_plan_revision, expected_review_revision, date, verdict: 'PASS', reason: null },
    input: ai.input,
    items: checklist.items,
    postFingerprint: parsed.data.expected_post_fingerprint,
  }
}

/** Checks that need the stored plan: a person has not decided this Post, and the review is of this version of it. */
export function aiPostReviewRefusal(args: {
  previous: CampaignDailyPostReviewDecision | undefined
  /** Fingerprints carried over from earlier saves of this plan (see `humanRejectedPosts`). */
  rejectedPosts: string[] | undefined
  planRevision: string
  post: CampaignDailyPostDraft
  review: Pick<AiPostReview, 'input' | 'postFingerprint'>
  now: Date
}): Refusal | null {
  if (args.previous && args.previous.reviewer_role !== 'ai-agent') return no(409, 'HUMAN_REVIEW_EXISTS')
  const current = postFingerprint(args.post)
  if (args.rejectedPosts?.includes(current)) return no(409, 'HUMAN_REVIEW_EXISTS', 'a person sent this exact Post back before the plan was saved again')
  if (args.review.postFingerprint !== current) return no(409, 'POST_CHANGED')
  const age = aiReviewAgeError(args.review.input.reviewedAt, args.planRevision, args.now, 'post')
  if (age) return no(422, 'AI_REVIEW_OUTDATED', age)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(args.now)
  return args.review.input.scheduledFor < today ? no(422, 'POST_DATE_PASSED') : null
}

/** What is stored for an agent's approval. `submittedBy` is the signed-in account, which is not the reviewer. */
export function aiPostReviewDecision(args: {
  review: AiPostReview
  autoChecks: ContentCheckItemResult[]
  submittedBy: { id: string; email: string }
  now: string
}): CampaignDailyPostReviewDecision {
  const { input, items, postFingerprint: reviewedPost } = args.review
  return {
    verdict: 'PASS',
    reason: null,
    reviewed_at: args.now,
    reviewed_by_user_id: args.submittedBy.id,
    reviewer_role: 'ai-agent',
    checklist: [...items, ...args.autoChecks],
    ai_review: {
      reviewer_agent: input.reviewerAgent,
      producer_agent: input.producerAgent,
      reviewed_at: new Date(input.reviewedAt).toISOString(),
      summary: input.summary,
      submitted_by: args.submittedBy.email,
      post_fingerprint: reviewedPost,
    },
  }
}

/**
 * The one answer to "has this Post passed review?", used by the page, the publish queue and the last check before
 * publishing. Either a complete checklist from internal staff, or a complete receipt from an agent that is not the
 * one that made the Post, for the Post exactly as it stands now. Anything in between (a person's record with an AI
 * receipt, AI items without one) fails.
 */
export function postReviewPasses(
  review: CampaignDailyPostReviewDecision | null | undefined,
  post: CampaignDailyPostDraft | null | undefined,
): boolean {
  if (!review || review.verdict !== 'PASS') return false
  if (review.reviewer_role === 'admin') return review.ai_review === undefined && postChecklistPasses(review.checklist)
  if (review.reviewer_role !== 'ai-agent' || !review.ai_review || !post) return false
  if (review.ai_review.post_fingerprint !== postFingerprint(post)) return false
  const reviewer = review.ai_review.reviewer_agent.trim().toLowerCase()
  const producer = review.ai_review.producer_agent.trim().toLowerCase()
  return reviewer !== '' && producer !== '' && reviewer !== producer && aiPostChecklistPasses(review.checklist)
}
