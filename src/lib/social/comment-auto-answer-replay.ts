/**
 * Backlog replay: re-plan comments that were left waiting (reply_status
 * 'pending', nothing sent) under the client's current auto-answer mode.
 *
 *   off      refused
 *   dry_run  the intended texts are stored on each row and returned as a table;
 *            the post text may be read, nothing is written to Meta
 *   live     only comments at most 7 days old (Meta's private-reply window);
 *            skipped when the Page has already replied or we cannot tell; each
 *            row is claimed before anything is sent, so calling twice sends once
 *
 * The stored classification is reused as it is: a replay never asks the
 * classifier again, so the table a dry run shows is what a live run would send.
 * Rows a person has already reviewed are left alone.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { authorizeConfiguredPage } from '@/lib/meta/page-sync-authorization'
import { pageHasReplied } from '@/lib/meta/comments'
import { decideByCategory, type CommentCategory, type CommentDecision } from './comment-classifier'
import type { ReplyContext } from './comment-guardrails'
import { effectiveAutoAnswerMode, type ActiveAutoAnswerMode, type AutoAnswerPlan } from './comment-auto-answer'
import {
  prepareAutoAnswer,
  recordDryRun,
  sendPlanned,
  type AnswerScratch,
  type AnswerSwitches,
} from './comment-auto-answer-run'
import {
  firstName,
  isKilled,
  isTourDraftKilled,
  loadClientContext,
  recordFlywheel,
  seedFrom,
} from './comment-autoreply-engine'

export const REPLAY_MAX_DAYS = 30
export const REPLAY_MAX_ROWS = 40
/** Meta accepts a private reply only within 7 days of the comment. */
const PRIVATE_REPLY_WINDOW_MS = 7 * 86_400_000
const DAY_MS = 86_400_000

export interface ReplayRow {
  engagement_id: string
  comment_id: string
  comment_text: string | null
  comment_created_at: string | null
  category: string | null
  intent: string | null
  tour_name: string | null
  /** Dry run: the public reply that would be posted. Live: the one that was. */
  public_reply: string | null
  /** Dry run: the private message that would be sent. Live: the one that landed. */
  private_reply: string | null
  action: 'planned' | 'sent' | 'failed' | 'skipped'
  /** The rule behind the answer, or why the row was skipped. */
  reason: string
  error: string | null
}

export type ReplayResult =
  | { ok: false; status: 400 | 409 | 502 | 503; error: string }
  | {
      ok: true
      mode: ActiveAutoAnswerMode
      days: number
      scanned: number
      planned: number
      public_replies: number
      private_replies: number
      failed: number
      skipped: number
      rows: ReplayRow[]
    }

interface ReplayConfig {
  client_id: string
  enabled: boolean
  fb_page_id: string
  auto_reply_praise: boolean
  auto_reply_question: boolean
  private_reply_enabled: boolean
  auto_answer_mode?: string | null
}

interface HeldRow {
  id: string
  post_id: string
  comment_id: string
  author_name: string | null
  comment_text: string | null
  comment_created_at: string | null
  category: string | null
  category_confidence: number | string | null
  needs_human: boolean
  guardrail_flags: string[] | null
  reviewed_at: string | null
}

interface ReplayRun {
  mode: ActiveAutoAnswerMode
  clientId: string
  pageId: string
  ctx: ReplyContext
  switches: AnswerSwitches
  scratch: AnswerScratch
  now: number
}

const HELD_COLUMNS =
  'id, post_id, comment_id, author_name, comment_text, comment_created_at, category, category_confidence, needs_human, guardrail_flags, reviewed_at'

function refuse(status: 400 | 409 | 502 | 503, error: string): ReplayResult {
  return { ok: false, status, error }
}

function clampInt(value: number | undefined, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return max
  return Math.min(max, Math.max(1, Math.round(value)))
}

/** Rows that are waiting and to which nothing has been sent, newest comment first. */
async function loadHeldRows(run: ReplayRun, days: number, limit: number): Promise<HeldRow[] | null> {
  const { data, error } = await supabaseAdmin
    .from('social_comment_engagements')
    .select(HELD_COLUMNS)
    .eq('client_id', run.clientId)
    .eq('page_id', run.pageId)
    .eq('reply_status', 'pending')
    .is('public_reply_id', null)
    .eq('private_reply_sent', false)
    .gte('comment_created_at', new Date(run.now - days * DAY_MS).toISOString())
    .order('comment_created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('[auto-answer-replay] could not read held comments:', error.message)
    return null
  }
  return (data ?? []) as HeldRow[]
}

const CATEGORIES: readonly CommentCategory[] = ['praise', 'question', 'complaint', 'spam', 'other']

/** The decision the stored classification stands for, or null when the row was never classified. */
function storedDecision(row: HeldRow, ctx: ReplyContext): CommentDecision | null {
  const category = CATEGORIES.find((c) => c === row.category)
  if (!category) return null
  const confidence = Number(row.category_confidence)
  return decideByCategory(
    { category, confidence: Number.isFinite(confidence) ? confidence : 0, purchase_intent: row.needs_human, praise_reply: null },
    ctx,
    seedFrom(row.comment_id),
  )
}

function withinPrivateReplyWindow(createdAt: string | null, now: number): boolean {
  if (!createdAt) return false
  const at = new Date(createdAt).getTime()
  return Number.isFinite(at) && now - at <= PRIVATE_REPLY_WINDOW_MS
}

function describe(row: HeldRow): ReplayRow {
  return {
    engagement_id: row.id,
    comment_id: row.comment_id,
    comment_text: row.comment_text,
    comment_created_at: row.comment_created_at,
    category: row.category,
    intent: null,
    tour_name: null,
    public_reply: null,
    private_reply: null,
    action: 'skipped',
    reason: '',
    error: null,
  }
}

/**
 * Claim before send, like the audit list's send_draft: pending → processing in
 * one guarded UPDATE. A second call (or anything racing this one) finds the row
 * no longer pending and sends nothing.
 */
async function claimHeldRow(rowId: string, clientId: string): Promise<boolean> {
  const { data } = await supabaseAdmin
    .from('social_comment_engagements')
    .update({ reply_status: 'processing', updated_at: new Date().toISOString() })
    .eq('id', rowId)
    .eq('client_id', clientId)
    .eq('reply_status', 'pending')
    .is('public_reply_id', null)
    .eq('private_reply_sent', false)
    .select('id')
    .maybeSingle()
  return Boolean(data)
}

async function sendOne(
  row: HeldRow,
  plan: AutoAnswerPlan,
  recorded: CommentDecision,
  planned: ReplayRow,
  run: ReplayRun,
): Promise<ReplayRow> {
  const replied = await pageHasReplied(row.comment_id, run.pageId, run.scratch.pageToken)
  if (replied === true) return { ...planned, reason: 'page_already_replied' }
  if (replied === null) return { ...planned, reason: 'reply_check_failed' }
  if (!(await claimHeldRow(row.id, run.clientId))) return { ...planned, reason: 'claimed_elsewhere' }

  const target = { rowId: row.id, commentId: row.comment_id, pageId: run.pageId }
  const sent = await sendPlanned(target, plan, recorded, run.scratch.pageToken)
  const landed = sent.publicReplyId !== null || sent.dmSent
  if (landed) {
    await recordFlywheel({ commentId: row.comment_id }, { client_id: run.clientId }, recorded, {
      publicReplyId: sent.publicReplyId, dmSent: sent.dmSent, hidden: false,
    })
  }
  return {
    ...planned,
    action: landed ? 'sent' : 'failed',
    reason: plan.rule,
    public_reply: sent.publicText,
    private_reply: sent.dmText,
    error: sent.error,
  }
}

async function replayOne(row: HeldRow, run: ReplayRun): Promise<ReplayRow> {
  const base = describe(row)
  if (row.reviewed_at) return { ...base, reason: 'already_reviewed' }
  const ctx: ReplyContext = { ...run.ctx, authorFirstName: firstName(row.author_name) }
  const decision = storedDecision(row, ctx)
  if (!decision) return { ...base, reason: 'not_classified' }
  if (run.mode === 'live' && !withinPrivateReplyWindow(row.comment_created_at, run.now)) {
    return { ...base, reason: 'too_old' }
  }

  const comment = { postId: row.post_id, message: row.comment_text ?? '' }
  const prepared = await prepareAutoAnswer(comment, decision, ctx, run.switches, run.scratch)
  if (prepared.kind === 'handoff') return { ...base, intent: prepared.intent, reason: `handoff:${prepared.reason}` }
  const { plan } = prepared
  const planned: ReplayRow = { ...base, intent: prepared.intent, tour_name: plan.tourName }
  if (plan.dm === null && plan.publicNoDm === null) return { ...planned, reason: 'nothing_to_send' }

  // What is already on the row stays as it is: the human queue does not move in a dry run.
  const recorded: CommentDecision = { ...decision, needsHuman: row.needs_human, guardrailFlags: row.guardrail_flags ?? [] }
  if (run.mode === 'dry_run') {
    const stored = await recordDryRun(row.id, plan, recorded)
    return { ...planned, action: 'planned', reason: plan.rule, public_reply: stored.publicText, private_reply: stored.dmText }
  }
  return sendOne(row, plan, recorded, planned, run)
}

async function loadConfig(clientId: string): Promise<ReplayConfig | null> {
  const { data } = await supabaseAdmin
    .from('social_comment_config')
    .select('*')
    .eq('client_id', clientId)
    .maybeSingle()
  return (data as ReplayConfig | null) ?? null
}

/** Why this client cannot be replayed right now, or the mode to replay in. */
function replayMode(config: ReplayConfig | null): ActiveAutoAnswerMode | ReplayResult {
  if (isKilled()) return refuse(503, 'Comment replies are switched off')
  if (!config || !config.fb_page_id) return refuse(400, 'Comment auto-reply is not configured for this client')
  if (!config.enabled) return refuse(409, 'Comment auto-reply is switched off for this client')
  const mode = effectiveAutoAnswerMode(config.auto_answer_mode)
  if (mode === 'off') {
    return refuse(409, 'Auto-answer is off for this client. Set it to dry run or on before replaying held comments.')
  }
  return mode
}

function summarise(mode: ActiveAutoAnswerMode, days: number, rows: ReplayRow[]): ReplayResult {
  const count = (test: (r: ReplayRow) => boolean) => rows.filter(test).length
  return {
    ok: true,
    mode,
    days,
    scanned: rows.length,
    planned: count((r) => r.action === 'planned'),
    public_replies: count((r) => r.action === 'sent' && r.public_reply !== null),
    private_replies: count((r) => r.action === 'sent' && r.private_reply !== null),
    failed: count((r) => r.action === 'failed'),
    skipped: count((r) => r.action === 'skipped'),
    rows,
  }
}

/**
 * Re-plan this client's held comments. Sequential, at most REPLAY_MAX_ROWS rows
 * of the last `days` days (newest first). Never throws.
 */
export async function reprocessHeldComments(
  clientId: string,
  opts: { days?: number; limit?: number } = {},
): Promise<ReplayResult> {
  const config = await loadConfig(clientId)
  const mode = replayMode(config)
  if (typeof mode !== 'string') return mode
  if (!config) return refuse(400, 'Comment auto-reply is not configured for this client')

  // Same Page check the engine uses: only the client's verified bound Page.
  const auth = await authorizeConfiguredPage(supabaseAdmin, clientId, config.fb_page_id, process.env)
  if (!auth.ok) return refuse(502, 'Could not resolve the Page token for this client')

  const now = Date.now()
  const run: ReplayRun = {
    mode,
    clientId,
    pageId: config.fb_page_id,
    ctx: await loadClientContext(clientId),
    switches: {
      allowDm: config.private_reply_enabled,
      allowPublicPraise: config.auto_reply_praise,
      allowPublicQuestion: config.auto_reply_question,
      catalogKilled: isTourDraftKilled(),
    },
    scratch: { clientId, pageToken: auth.pageToken, today: new Date(now).toISOString().slice(0, 10), posts: new Map() },
    now,
  }
  const days = clampInt(opts.days, REPLAY_MAX_DAYS)
  const held = await loadHeldRows(run, days, clampInt(opts.limit, REPLAY_MAX_ROWS))
  if (held === null) return refuse(502, 'Could not read the held comments')

  const rows: ReplayRow[] = []
  for (const row of held) {
    try {
      rows.push(await replayOne(row, run))
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown'
      console.error('[auto-answer-replay] row failed; leaving it as it is:', message)
      rows.push({ ...describe(row), action: 'failed', reason: 'error', error: message.slice(0, 200) })
    }
  }
  return summarise(mode, days, rows)
}
