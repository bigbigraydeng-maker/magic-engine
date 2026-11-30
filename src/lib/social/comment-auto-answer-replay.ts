/**
 * Backlog replay: re-plan comments that were left waiting (reply_status
 * 'pending', nothing sent, not yet reviewed by a person) under the client's
 * current auto-answer mode.
 *
 *   off      refused
 *   dry_run  the intended texts are stored on each row and returned as a table;
 *            Meta is only read (the post text, the comment's parent), never
 *            written to
 *   live     only comments at most 7 days old (Meta's private-reply window) that
 *            hold a stored dry-run plan; skipped when the Page has already
 *            replied or we cannot tell; each row is claimed before anything is
 *            sent, so calling twice sends once
 *
 * Every row is classified again, exactly as the hourly run classifies a new
 * comment, so the wording can differ between two replays of the same row. The
 * person who approves a dry run approves the text they saw, so a live replay
 * only sends text someone could have seen: a row with no stored dry-run plan is
 * skipped as `no_dry_run_plan` (run a dry run first), and a row whose public
 * reply or private message worked out now is not the one stored is skipped as
 * `plan_changed` and stays with a person (run a dry run again to see the new
 * text).
 *
 * A row the stored classification already called a complaint is never
 * re-opened, whatever the classifier says this time.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { authorizeConfiguredPage } from '@/lib/meta/page-sync-authorization'
import { fetchCommentParentId, pageHasReplied } from '@/lib/meta/comments'
import { classifyComment, type CommentDecision } from './comment-classifier'
import type { ReplyContext } from './comment-guardrails'
import {
  AUTO_ANSWER_DRY_RUN_FLAG,
  effectiveAutoAnswerMode,
  intendedPublicText,
  isEmptyPlan,
  type ActiveAutoAnswerMode,
  type AutoAnswerPlan,
} from './comment-auto-answer'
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
  ownReplyIds,
  recordFlywheel,
  seedFrom,
} from './comment-autoreply-engine'

export const REPLAY_MAX_DAYS = 30
export const REPLAY_MAX_ROWS = 40
/** Meta accepts a private reply only within 7 days of the comment; a live replay looks no further back. */
export const REPLAY_LIVE_MAX_DAYS = 7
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
  needs_human: boolean
  guardrail_flags: string[] | null
  public_reply_text: string | null
  private_reply_text: string | null
}

interface ReplayRun {
  mode: ActiveAutoAnswerMode
  clientId: string
  pageId: string
  ctx: ReplyContext
  switches: AnswerSwitches
  scratch: AnswerScratch
  now: number
  /** Comment ids among the loaded rows that are our own public replies. */
  ownReplies: ReadonlySet<string>
}

const HELD_COLUMNS =
  'id, post_id, comment_id, author_name, comment_text, comment_created_at, category, needs_human, guardrail_flags, public_reply_text, private_reply_text'

function refuse(status: 400 | 409 | 502 | 503, error: string): ReplayResult {
  return { ok: false, status, error }
}

function clampInt(value: number | undefined, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return max
  return Math.min(max, Math.max(1, Math.round(value)))
}

/**
 * Rows that are waiting, to which nothing has been sent and which no person
 * has reviewed, newest comment first. Reviewed rows are left out in the query
 * itself so they cannot fill the page of rows a call looks at.
 */
async function loadHeldRows(clientId: string, pageId: string, since: string, limit: number): Promise<HeldRow[] | null> {
  const { data, error } = await supabaseAdmin
    .from('social_comment_engagements')
    .select(HELD_COLUMNS)
    .eq('client_id', clientId)
    .eq('page_id', pageId)
    .eq('reply_status', 'pending')
    .is('public_reply_id', null)
    .eq('private_reply_sent', false)
    .is('reviewed_at', null)
    .gte('comment_created_at', since)
    .order('comment_created_at', { ascending: false })
    .limit(limit)
  if (error) {
    console.error('[auto-answer-replay] could not read held comments:', error.message)
    return null
  }
  return (data ?? []) as HeldRow[]
}

function withinLiveWindow(createdAt: string | null, now: number): boolean {
  if (!createdAt) return false
  const at = new Date(createdAt).getTime()
  return Number.isFinite(at) && now - at <= REPLAY_LIVE_MAX_DAYS * DAY_MS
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

/** The row was planned by a dry run and still carries the text that run stored: text a person could have seen. */
function hasDryRunPlan(row: HeldRow): boolean {
  if (!(row.guardrail_flags ?? []).includes(AUTO_ANSWER_DRY_RUN_FLAG)) return false
  return Boolean(row.public_reply_text) || Boolean(row.private_reply_text)
}

/**
 * True when the text worked out now is not the text the dry run stored. The
 * person who approved the dry run approved the stored text. (A live replay
 * only gets here for rows that hold a dry-run plan; see `screen`.)
 */
function differsFromStoredPlan(row: HeldRow, plan: AutoAnswerPlan): boolean {
  return (row.public_reply_text ?? null) !== intendedPublicText(plan) || (row.private_reply_text ?? null) !== plan.dm
}

async function sendOne(
  row: HeldRow,
  plan: AutoAnswerPlan,
  recorded: CommentDecision,
  planned: ReplayRow,
  run: ReplayRun,
): Promise<ReplayRow> {
  if (differsFromStoredPlan(row, plan)) return { ...planned, reason: 'plan_changed' }
  // Stricter than the hourly run on purpose: these are old comments a person
  // may have answered by hand, so "cannot tell" also means "do not send".
  const replied = await pageHasReplied(row.comment_id, run.pageId, run.scratch.pageToken)
  if (replied === true) return { ...planned, reason: 'page_already_replied' }
  if (replied === null) return { ...planned, reason: 'reply_check_failed' }
  if (!(await claimHeldRow(row.id, run.clientId))) return { ...planned, reason: 'claimed_elsewhere' }

  const target = { rowId: row.id, commentId: row.comment_id, pageId: run.pageId }
  const sent = await sendPlanned(target, plan, recorded, run.scratch)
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

/** Why this row is not even classified, or null. No model call and no Meta call is made for these. */
function screen(row: HeldRow, run: ReplayRun): string | null {
  if (run.ownReplies.has(row.comment_id)) return 'own_reply'
  if (row.category === 'complaint') return 'handoff:complaint'
  if (run.mode === 'live' && !withinLiveWindow(row.comment_created_at, run.now)) return 'too_old'
  // Live only sends text someone could have seen: no stored dry-run plan, no send.
  if (run.mode === 'live' && !hasDryRunPlan(row)) return 'no_dry_run_plan'
  return null
}

async function replayOne(row: HeldRow, run: ReplayRun): Promise<ReplayRow> {
  const base = describe(row)
  const screened = screen(row, run)
  if (screened !== null) return { ...base, reason: screened }

  const ctx: ReplyContext = { ...run.ctx, authorFirstName: firstName(row.author_name) }
  const message = row.comment_text ?? ''
  let decision: CommentDecision
  try {
    decision = await classifyComment(message, ctx, seedFrom(row.comment_id))
  } catch {
    return { ...base, reason: 'classifier_error' }
  }
  const classified: ReplayRow = { ...base, category: decision.category }
  if (decision.shouldHide) return { ...classified, reason: 'handoff:spam' }

  const parentId = await fetchCommentParentId(row.comment_id, run.scratch.pageToken)
  if (parentId === undefined) return { ...classified, reason: 'parent_check_failed' }

  const subject = { postId: row.post_id, message, isReply: parentId !== null }
  const prepared = await prepareAutoAnswer(subject, decision, ctx, run.switches, run.scratch)
  if (prepared.kind === 'handoff') return { ...classified, intent: prepared.intent, reason: `handoff:${prepared.reason}` }
  const { plan } = prepared
  const planned: ReplayRow = { ...classified, intent: prepared.intent, tour_name: plan.tourName }
  if (isEmptyPlan(plan)) return { ...planned, reason: 'nothing_to_send' }

  // What is already on the row stays as it is: the human queue does not move in a dry run.
  const recorded: CommentDecision = { ...decision, needsHuman: row.needs_human, guardrailFlags: row.guardrail_flags ?? [] }
  if (run.mode === 'live') return sendOne(row, plan, recorded, planned, run)
  const stored = await recordDryRun(row.id, plan, recorded)
  return { ...planned, action: 'planned', reason: plan.rule, public_reply: stored.publicText, private_reply: stored.dmText }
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

/** One row after another; a row that throws is reported and left as it is. */
async function replayRows(held: HeldRow[], run: ReplayRun): Promise<ReplayRow[]> {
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
  return rows
}

/**
 * Re-plan this client's held comments. Sequential, at most REPLAY_MAX_ROWS rows
 * of the last `days` days (newest first; never more than 7 days in live).
 * Never throws.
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
  const days = clampInt(opts.days, mode === 'live' ? REPLAY_LIVE_MAX_DAYS : REPLAY_MAX_DAYS)
  const since = new Date(now - days * DAY_MS).toISOString()
  const held = await loadHeldRows(clientId, config.fb_page_id, since, clampInt(opts.limit, REPLAY_MAX_ROWS))
  if (held === null) return refuse(502, 'Could not read the held comments')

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
    ownReplies: await ownReplyIds(clientId, held.map((r) => r.comment_id)),
  }
  return summarise(mode, days, await replayRows(held, run))
}
