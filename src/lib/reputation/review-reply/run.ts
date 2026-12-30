/**
 * 一个客户的一轮：读评价 → 挑没回过的 → 写回复 → 好评且检查全过的自动发，其余排给人点。
 *
 * `dryRun` 走完全程但不提交：设置页「先看看」用的就是它。
 * 单客户失败不影响别人：所有失败都落进回执，不抛。
 */

import type { GbpAuthResult } from '@/lib/gbp/auth'
import type { GbpLocationResult } from '@/lib/gbp/location'
import type { GbpReview, GbpReviewResult, ReviewPage } from '@/lib/gbp/reviews'
import type { ReviewReplyOutcome, ReviewReplySubmission } from '@/lib/action-submission/review-reply'
import { draftReply, type ReviewReplyLlm } from './draft'
import { historyOf, type ReviewReplyRun } from './runs'
import type { ReviewReplyConfig } from './config'

const DAY_MS = 86_400_000

export interface ReviewReplyClient { readonly id: string; readonly name: string; readonly domain: string | null }

export interface ReviewReplyEngineDeps {
  resolveLocation: (client: { id: string; name: string; domain: string | null }) => Promise<GbpLocationResult>
  getToken: (clientId: string) => Promise<GbpAuthResult>
  listReviews: (location: string, token: string, opts: { since: Date }) => Promise<GbpReviewResult<ReviewPage>>
  loadRuns: (clientId: string, since: Date) => Promise<ReviewReplyRun[]>
  llm: ReviewReplyLlm
  submit: (submission: ReviewReplySubmission) => Promise<ReviewReplyOutcome>
}

export interface ReviewReplyItem {
  readonly review_name: string
  readonly rating: number | null
  readonly author: string | null
  readonly review_text: string
  readonly reply_text: string
  /** auto = 会自动发 / 已自动发；person = 等人点 */
  readonly route: 'auto' | 'person'
  readonly reasons: readonly string[]
  /** dry_run 或内核给的结果 */
  readonly outcome: string
  readonly run_id: string | null
}

export type ReviewReplyStatus = 'done' | 'not_connected' | 'read_failed' | 'submit_failed'

export interface ReviewReplyReceipt {
  readonly client_id: string
  readonly client_name: string
  readonly status: ReviewReplyStatus
  readonly dry_run: boolean
  readonly scanned: number
  /** 没回过、这一轮该处理的条数（含超出每轮上限、留到下一轮的） */
  readonly waiting: number
  readonly items: readonly ReviewReplyItem[]
  readonly cost_usd: number
  readonly error: string | null
}

interface RunArgs {
  readonly client: ReviewReplyClient
  readonly config: ReviewReplyConfig
  readonly now: Date
  readonly dryRun: boolean
  readonly ref: string
}

export async function runReviewReplyForClient(deps: ReviewReplyEngineDeps, args: RunArgs): Promise<ReviewReplyReceipt> {
  const base = {
    client_id: args.client.id, client_name: args.client.name, dry_run: args.dryRun,
    scanned: 0, waiting: 0, items: [], cost_usd: 0, error: null,
  }
  try {
    const read = await readReviews(deps, args)
    if (!read.ok) return { ...base, status: read.status, error: read.error }
    // 记录要比评价多往前看：评价窗口边上的那条，回复可能是更早排的
    const runs = await deps.loadRuns(args.client.id, new Date(args.now.getTime() - (args.config.lookbackDays + 7) * DAY_MS))
    const todo = read.reviews
      .filter((r) => r.reply === null)
      .map((review) => ({ review, history: historyOf(runs, review.name, review.updateTime) }))
      .filter((t) => t.history.state !== 'handled')
      .sort((a, b) => Date.parse(a.review.updateTime) - Date.parse(b.review.updateTime))
    const items: ReviewReplyItem[] = []
    let cost = 0
    for (const t of todo.slice(0, args.config.maxRepliesPerRun)) {
      const reuse = t.history.state === 'auto_failed' ? t.history.replyText : null
      const done = await handleReview(deps, args, t.review, reuse)
      items.push(done.item)
      cost += done.cost
    }
    const broken = items.find((i) => i.outcome === 'error')
    const error = broken?.reasons.at(-1) ?? (read.truncated ? '评价太多，这次只读了最新的一部分' : null)
    return { ...base, status: broken ? 'submit_failed' : 'done', scanned: read.reviews.length, waiting: todo.length, items, cost_usd: cost, error }
  } catch (e) {
    return { ...base, status: 'read_failed', error: message(e) }
  }
}

type ReadOutcome =
  | { readonly ok: true; readonly reviews: GbpReview[]; readonly truncated: boolean }
  | { readonly ok: false; readonly status: 'not_connected' | 'read_failed'; readonly error: string }

async function readReviews(deps: ReviewReplyEngineDeps, args: RunArgs): Promise<ReadOutcome> {
  const location = await deps.resolveLocation({ ...args.client })
  if (!location.ok) return { ok: false, status: 'not_connected', error: locationText(location.reason) }
  const auth = await deps.getToken(args.client.id)
  if (!auth.ok) return { ok: false, status: 'not_connected', error: locationText(auth.reason) }
  const since = new Date(args.now.getTime() - args.config.lookbackDays * DAY_MS)
  const list = await deps.listReviews(location.locationName, auth.accessToken, { since })
  if (!list.ok) {
    const error = list.reason === 'not_allowed' || list.reason === 'rate_limited'
      ? `Google 还没让我们读评价（${list.detail}）。多半是评价接口的申请还没批，或这个账号没有这家店的管理权限`
      : `读评价失败（${list.detail}）`
    return { ok: false, status: 'read_failed', error }
  }
  return { ok: true, reviews: list.value.reviews, truncated: list.value.truncated }
}

function locationText(reason: string): string {
  switch (reason) {
    case 'not_connected': return 'Google 商家页还没连接'
    case 'token_unreadable':
    case 'refresh_failed': return 'Google 商家页的授权失效了，要重新连接'
    case 'ambiguous':
    case 'no_locations': return '没认出是哪一家门店，要在设置里选一下'
    case 'taken_by_other': return '认出的门店已经绑在另一个客户上，要核对一下'
    default: return 'Google 暂时没有正常回应'
  }
}

async function handleReview(
  deps: ReviewReplyEngineDeps,
  args: RunArgs,
  review: GbpReview,
  reuse: string | null,
): Promise<{ item: ReviewReplyItem; cost: number }> {
  const draft = reuse === null
    ? await draftReply({ brandName: args.client.name, review, config: args.config }, deps.llm)
    : { text: reuse, personReasons: ['自动回没发成，请你看一眼'], costUsd: 0 }
  const reasons = [...draft.personReasons]
  if (args.config.mode === 'draft') reasons.push('设置是「先给人看」')
  if (review.rating === null || review.rating < args.config.autoMinRating) reasons.push('星级没到自动回的线')
  const route = reasons.length === 0 && args.config.mode === 'auto' ? 'auto' : 'person'
  const item = {
    review_name: review.name, rating: review.rating, author: review.author,
    review_text: review.text ?? '', reply_text: draft.text,
  }
  if (args.dryRun) return { item: { ...item, route, reasons, outcome: 'dry_run', run_id: null }, cost: draft.costUsd }
  const sent = await submitOne(deps, args, review, draft.text, route, reasons)
  return { item: { ...item, ...sent }, cost: draft.costUsd }
}

async function submitOne(
  deps: ReviewReplyEngineDeps,
  args: RunArgs,
  review: GbpReview,
  replyText: string,
  route: 'auto' | 'person',
  reasons: readonly string[],
): Promise<Pick<ReviewReplyItem, 'route' | 'reasons' | 'outcome' | 'run_id'>> {
  const submission = { clientId: args.client.id, route, review, replyText, personReasons: reasons, triggeredByRef: args.ref }
  try {
    const first = await deps.submit(submission)
    // 自动这一步被规则挡下（没有发出去）：同一轮就转给人，不等明天
    if (route === 'auto' && first.kind === 'denied') {
      const handed = [`自动回被挡下：${first.humanReason ?? '规则没过'}`]
      const second = await deps.submit({ ...submission, route: 'person', personReasons: handed })
      return { route: 'person', reasons: handed, outcome: second.kind, run_id: second.runId }
    }
    return { route, reasons, outcome: first.kind, run_id: first.runId }
  } catch (e) {
    return { route, reasons: [...reasons, `没提交成：${message(e)}`], outcome: 'error', run_id: null }
  }
}

function message(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200)
}
