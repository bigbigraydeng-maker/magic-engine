/**
 * Auto-answer for one comment: gather what the plan needs, then either store
 * the plan (dry run) or send it (live).
 *
 * Used by the hourly engine and by the backlog replay, so both say and record
 * exactly the same thing. The decision itself lives in comment-auto-answer.ts;
 * this file is the part that reads the catalog, reads the post, calls Meta and
 * writes the row.
 *
 * Callers own the row lock: a row must already be claimed ('processing')
 * before sendPlanned is called.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { fetchPostText, type PostText } from '@/lib/meta/page-posts'
import { replyToComment, sendPrivateReply } from '@/lib/meta/comments'
import type { PublishedTourFact } from '@/lib/tour-catalog/publish-contract'
import type { CommentDecision } from './comment-classifier'
import type { ReplyContext } from './comment-guardrails'
import { asksAboutSingleTravel, asksInWords, routeComment, type CommentIntent } from './comment-routing'
import { draftTourAnswer, resolvePostTour } from './comment-tour-draft'
import { loadSocialFactSource, type SocialFactSource } from './weekly-loop/fact-aliases'
import {
  autoAnswerFlags,
  DM_CAP_FLAG,
  DM_CAP_UNKNOWN_FLAG,
  intendedPublicText,
  handoffReason,
  MAX_DMS_PER_24H,
  planAutoAnswer,
  publishesSingleSupplement,
  type AutoAnswerPlan,
  type CatalogDraft,
} from './comment-auto-answer'

/**
 * Per-run memo: the catalog is read at most once per run, a post's text at
 * most once per post, and the client's private-message count for the last 24
 * hours once per run (messages sent during the run are then counted locally).
 */
export interface AnswerScratch {
  clientId: string
  pageToken: string
  today: string
  facts?: Promise<SocialFactSource>
  posts: Map<string, Promise<PostText | null>>
  dmSentLast24h?: Promise<number | null>
  dmSentThisRun?: number
}

/** The client's own switches, plus the catalog kill switch. */
export interface AnswerSwitches {
  allowDm: boolean
  allowPublicPraise: boolean
  allowPublicQuestion: boolean
  /** True stops every catalog-grounded answer (drafts and prices); the generic wording is used instead. */
  catalogKilled: boolean
}

/** The part of a comment the plan is made from. */
export interface AnswerSubject {
  postId: string
  message: string
  /** A reply under another comment, not a top-level comment on the post. */
  isReply: boolean
}

export type PreparedAnswer =
  | { kind: 'handoff'; reason: string; intent: CommentIntent | null }
  | { kind: 'plan'; plan: AutoAnswerPlan; intent: CommentIntent }

interface TourContext {
  hasTourCatalog: boolean
  tour: PublishedTourFact | null
  draft: CatalogDraft | null
}

function readPost(postId: string, scratch: AnswerScratch): Promise<PostText | null> {
  let read = scratch.posts.get(postId)
  if (!read) {
    read = fetchPostText(postId, scratch.pageToken)
    scratch.posts.set(postId, read)
  }
  return read
}

/** What the catalog can say about this comment's post. Reads only; never a Meta write. */
async function loadTourContext(
  comment: AnswerSubject,
  decision: CommentDecision,
  intent: CommentIntent,
  ctx: ReplyContext,
  switches: AnswerSwitches,
  scratch: AnswerScratch,
): Promise<TourContext> {
  scratch.facts ??= loadSocialFactSource(supabaseAdmin, scratch.clientId, scratch.today)
  const facts = await scratch.facts
  if (!facts.ok) return { hasTourCatalog: false, tour: null, draft: null }

  const none: TourContext = { hasTourCatalog: true, tour: null, draft: null }
  const needsTour = intent === 'price' || decision.category === 'question'
  if (!needsTour || switches.catalogKilled) return none
  const post = await readPost(comment.postId, scratch)
  if (!post) return none

  if (intent === 'price') return { ...none, tour: resolvePostTour(post, facts.tours, facts.aliasesByTourId) }

  // A question about travelling on one's own, with no price word: the catalog
  // draft is still tried first. The tour is passed along only when it publishes
  // a single supplement, so the plan can fall back on it if the draft has no answer.
  const singleTour = intent === 'unknown' && asksAboutSingleTravel(comment.message)
    ? resolvePostTour(post, facts.tours, facts.aliasesByTourId)
    : null
  const tour = publishesSingleSupplement(singleTour) ? singleTour : null
  const result = await draftTourAnswer({
    commentText: comment.message,
    authorFirstName: ctx.authorFirstName,
    post,
    tours: facts.tours,
    aliasesByTourId: facts.aliasesByTourId,
    today: scratch.today,
  })
  if (!result.ok) return { ...none, tour }
  return { ...none, tour, draft: { reply: result.reply, tourName: result.tourName, evidence: result.evidence } }
}

/**
 * Plan the answer to one comment. Never throws and never writes to Meta.
 * Any doubt (a routing error, a failed catalog read) comes back as a handoff:
 * the comment then stays with a person, as it did before auto-answer existed.
 */
export async function prepareAutoAnswer(
  comment: AnswerSubject,
  decision: CommentDecision,
  ctx: ReplyContext,
  switches: AnswerSwitches,
  scratch: AnswerScratch,
): Promise<PreparedAnswer> {
  let intent: CommentIntent | null = null
  try {
    intent = routeComment({ category: decision.category, comment_text: comment.message }).intent
    const handoff = handoffReason(decision.category, decision.confidence, intent, decision.ownBookingIssue)
    if (handoff !== null) return { kind: 'handoff', reason: handoff, intent }

    const tourContext = await loadTourContext(comment, decision, intent, ctx, switches, scratch)
    const plan = planAutoAnswer({
      decision,
      intent,
      asksInWords: asksInWords(comment.message, decision.category),
      asksSingle: asksAboutSingleTravel(comment.message),
      ctx,
      isReply: comment.isReply,
      ...tourContext,
      ...switches,
    })
    if (plan.rule === 'handoff') return { kind: 'handoff', reason: plan.handoff ?? 'handoff', intent }
    return { kind: 'plan', plan, intent }
  } catch (err) {
    console.error('[auto-answer] could not plan; leaving the comment to a person:', err instanceof Error ? err.message : 'unknown')
    return { kind: 'handoff', reason: 'plan_error', intent }
  }
}

/**
 * Update one comment row. `onlyUnsent` restricts the write to a row that is
 * still waiting and has no public reply on record: a stored plan must never
 * turn a row that was answered in the meantime back into an unsent one.
 */
async function writeRow(rowId: string, patch: Record<string, unknown>, onlyUnsent = false): Promise<void> {
  const save = () => {
    const update = supabaseAdmin
      .from('social_comment_engagements')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', rowId)
    return onlyUnsent ? update.in('reply_status', ['pending', 'processing']).is('public_reply_id', null) : update
  }
  let { error } = await save()
  // One more try: a row left in 'processing' after a send can be neither re-sent nor reverted.
  if (error) ({ error } = await save())
  if (error) console.error('[auto-answer] row update failed:', error.message)
}

/**
 * Dry run: store what would have been sent and send nothing.
 * `recorded` is the classification as the engine would have stored it without
 * auto-answer, so the human queue (needs_human) is exactly what it was.
 */
export async function recordDryRun(
  rowId: string,
  plan: AutoAnswerPlan,
  recorded: CommentDecision,
): Promise<{ publicText: string | null; dmText: string | null; storedCatalogDraft: boolean }> {
  const publicText = intendedPublicText(plan)
  const storedCatalogDraft = plan.publicIsCatalogDraft && publicText !== null
  await writeRow(rowId, {
    category: recorded.category,
    category_confidence: recorded.confidence,
    needs_human: recorded.needsHuman,
    guardrail_flags: autoAnswerFlags(recorded.guardrailFlags, 'dry_run', plan),
    // A stored catalog draft stays sendable by a person from the audit list, as before.
    reply_source: storedCatalogDraft ? 'catalog_draft' : recorded.replySource,
    reply_status: 'pending',
    public_reply_text: publicText,
    public_reply_id: null,
    private_reply_text: plan.dm,
    private_reply_sent: false,
    hidden: false,
    error_message: null,
  }, true)
  return { publicText, dmText: plan.dm, storedCatalogDraft }
}

async function countRecentDms(clientId: string): Promise<number | null> {
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const { count, error } = await supabaseAdmin
    .from('social_comment_engagements')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('private_reply_sent', true)
    .gte('updated_at', since)
  if (error || typeof count !== 'number') {
    console.error('[auto-answer] could not count recent private messages; none will be sent:', error?.message ?? 'no count')
    return null
  }
  return count
}

/**
 * How many more private messages this client may send right now (rolling 24
 * hours, MAX_DMS_PER_24H). Null when the count could not be read: the caller
 * then sends none, rather than guess.
 */
async function dmBudgetLeft(scratch: AnswerScratch): Promise<number | null> {
  scratch.dmSentLast24h ??= countRecentDms(scratch.clientId)
  const before = await scratch.dmSentLast24h
  return before === null ? null : MAX_DMS_PER_24H - before - (scratch.dmSentThisRun ?? 0)
}

export interface SendTarget {
  rowId: string
  commentId: string
  pageId: string
}

export interface SendOutcome {
  status: 'replied' | 'dm_sent' | 'failed' | 'pending' | 'skipped'
  publicReplyId: string | null
  /** The public reply that was posted, or null. */
  publicText: string | null
  dmSent: boolean
  /** The private message that landed, or null. */
  dmText: string | null
  /** A private message was tried and Meta did not accept it. */
  dmFailed: boolean
  /** Set when the private message was held back by the 24-hour cap (or the count could not be read). */
  capFlag: string | null
  needsHuman: boolean
  error: string | null
}

const PUBLIC_REPLY_FAILED = 'replyToComment returned null (check pages_manage_engagement scope / rate limit)'

interface DmAttempt { sent: boolean; error: string | null; capFlag: string | null }

/** Try the private message, unless the client's 24-hour cap says no. */
async function attemptDm(target: SendTarget, dm: string | null, scratch: AnswerScratch): Promise<DmAttempt> {
  if (dm === null) return { sent: false, error: null, capFlag: null }
  const left = await dmBudgetLeft(scratch)
  if (left === null) return { sent: false, error: null, capFlag: DM_CAP_UNKNOWN_FLAG }
  if (left <= 0) return { sent: false, error: null, capFlag: DM_CAP_FLAG }

  const result = await sendPrivateReply(target.commentId, dm, target.pageId, scratch.pageToken)
  if (result.ok) {
    scratch.dmSentThisRun = (scratch.dmSentThisRun ?? 0) + 1
    return { sent: true, error: null, capFlag: null }
  }
  // Kept on the row even when the public reply then succeeds: a private
  // message that never arrives must not look like one that did.
  return { sent: false, error: `dm: ${result.error}`, capFlag: null }
}

/**
 * The two Meta writes, private message first, so the public "we have sent you a
 * private message" wording is only used when it landed.
 */
async function deliver(target: SendTarget, plan: AutoAnswerPlan, scratch: AnswerScratch): Promise<SendOutcome> {
  const dm = await attemptDm(target, plan.dm, scratch)
  const wanted = dm.sent ? plan.publicAfterDm : plan.publicNoDm
  const publicReplyId = wanted !== null ? await replyToComment(target.commentId, wanted, scratch.pageToken) : null
  const publicFailed = wanted !== null && publicReplyId === null
  const needsHuman = dm.sent ? plan.needsHumanAfterDm : plan.needsHumanNoDm
  const status: SendOutcome['status'] = publicReplyId ? 'replied'
    : dm.sent ? 'dm_sent'
    : publicFailed ? 'failed'
    : needsHuman ? 'pending'
    : 'skipped'
  const errors = [dm.error, publicFailed ? PUBLIC_REPLY_FAILED : null].filter((e): e is string => e !== null)

  return {
    status,
    publicReplyId,
    publicText: publicReplyId ? wanted : null,
    dmSent: dm.sent,
    dmText: dm.sent ? plan.dm : null,
    dmFailed: dm.error !== null,
    capFlag: dm.capFlag,
    needsHuman,
    error: errors.length > 0 ? errors.join(' | ') : null,
  }
}

/** Live: send the plan and record the result on the (already claimed) row. */
export async function sendPlanned(
  target: SendTarget,
  plan: AutoAnswerPlan,
  recorded: CommentDecision,
  scratch: AnswerScratch,
): Promise<SendOutcome> {
  const sent = await deliver(target, plan, scratch)
  const landed = sent.publicReplyId !== null || sent.dmSent
  await writeRow(target.rowId, {
    category: recorded.category,
    category_confidence: recorded.confidence,
    needs_human: sent.needsHuman,
    guardrail_flags: autoAnswerFlags(recorded.guardrailFlags, 'live', plan, sent.capFlag ? [sent.capFlag] : []),
    // Praise keeps the source of its thank-you; everything else we send is assembled from templates.
    reply_source: landed && plan.rule !== 'keep_public' ? 'fallback' : recorded.replySource,
    reply_status: sent.status,
    public_reply_text: sent.publicText,
    public_reply_id: sent.publicReplyId,
    private_reply_text: sent.dmText,
    private_reply_sent: sent.dmSent,
    hidden: false,
    error_message: sent.error,
  })
  return sent
}
