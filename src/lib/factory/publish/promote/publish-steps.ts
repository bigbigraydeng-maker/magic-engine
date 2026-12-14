// 转公开动作的执行阶段:调 Meta → 先写流量记录 → 再写工单 → 补首评 → 回读红线 → 收尾回执。
// 顺序不许调换(设计稿第 2 节第 7 步):补发任务只看工单,先写流量记录再写工单,
// 它看到 PUBLISHED 时流量记录一定已对齐,发布事件不会被适配器以 not_published 拒绝。
//
// 租约与栅栏:抢占后授权状态一直保持 claimed,直到收尾写成 consumed(或失败时显式释放成 failed /
// meta_published_db_pending);所有写入都带 attempt_id 栅栏,被别的请求接管就中止。

import { isOnPlatformOrderStatus } from '@/lib/factory/platform-draft-status'
import { sanitizeFailReason } from '../publish-display'
import { readStateAfterError } from './error-readback'
import { asRecord, redlineSurface } from './guards'
import { fenced, mutatePayload, readAuth, withAuth } from './payload-lock'
import type { PromoteContext } from './context'
import { PromoteMetaError, type AuthorizationStatus, type PromoteDeps, type PromoteResult } from './types'

type Fail = Extract<PromoteResult, { ok: false }>
const fail = (status: number, error: string): Fail => ({ ok: false, status, error })
const iso = (deps: PromoteDeps): string => deps.now().toISOString()
const msgOf = (e: unknown): string => sanitizeFailReason(e instanceof Error ? e.message : String(e))

export interface PublishedFacts {
  publishedAt: string
  estimated: boolean
  permalink: string | null
  /** true = 本次没有调用 Meta 转公开(早已公开或上次已完成)。 */
  synced: boolean
  /** Facebook 报了这个错,但回读确认这一次已经公开。 */
  recoveredFrom?: string
}

/**
 * 显式释放租约(失败时立即可重试),并可顺带保留已知的真实发布时间。尽力而为,栅栏不符则不写。
 * 「已调用」和「结果不明」两个记号默认都清掉(= 确认没公开);不明时由调用方传 outcome_unknown 留住。
 */
export async function releaseLease(
  deps: PromoteDeps, ref: { id: string; client_id: string }, attemptId: string,
  status: AuthorizationStatus, reason: string, keep: Partial<{ published_at: string; published_at_estimated: boolean; outcome_unknown: true }> = {},
): Promise<void> {
  await mutatePayload(deps, ref, fenced(attemptId, (cur) => withAuth(cur, {
    status, fail_reason: sanitizeFailReason(reason), promote_called_at: undefined, outcome_unknown: undefined, ...keep,
  })), 3)
}

/** 决定 published_at 并在需要时真正调 Meta。已公开分支绝不用 now(会让老帖子「变新」)。 */
export async function decidePublished(deps: PromoteDeps, ctx: PromoteContext, claimed: Record<string, unknown>, attemptId: string): Promise<PublishedFacts | Fail> {
  const ref = { id: ctx.row.id, client_id: ctx.row.client_id }
  const auth = readAuth(claimed)
  // 重入沿用已写的值:7.1 成功、7.2 失败后再来,两处时间必须一致
  if (claimed['video_state'] === 'PUBLISHED' && typeof claimed['published_at'] === 'string') {
    return {
      publishedAt: claimed['published_at'], estimated: claimed['published_at_estimated'] === true,
      permalink: typeof claimed['permalink'] === 'string' ? claimed['permalink'] : null, synced: true,
    }
  }
  if (ctx.view.published) return decideAlreadyPublic(deps, ctx, ref, attemptId, auth)
  const calledAt = iso(deps)
  const stamped = await mutatePayload(deps, ref, fenced(attemptId, (cur) => withAuth(cur, { promote_called_at: calledAt })), 3)
  if (!stamped.ok) return fail(409, '写调用时间失败或已被另一请求接管,未调用 Facebook')
  try {
    const out = await deps.meta.promote(ctx.target, ctx.videoId)
    return { publishedAt: out.published_at, estimated: out.published_at_estimated === true, permalink: out.permalink ?? ctx.view.permalink, synced: false }
  } catch (e) {
    return settlePromoteError(deps, ctx, ref, attemptId, calledAt, e)
  }
}

/** Facebook 报错不等于没公开:先回读,已公开按本次公开收尾,确认是草稿才说草稿,读不到就说不知道。 */
async function settlePromoteError(
  deps: PromoteDeps, ctx: PromoteContext, ref: { id: string; client_id: string }, attemptId: string,
  calledAt: string, error: unknown,
): Promise<PublishedFacts | Fail> {
  const reason = msgOf(error)
  const after = await readStateAfterError(deps, ctx.target, ctx.videoId)
  if (after.state === 'public') {
    deps.alert(`Facebook 转公开时报错,但回读已公开,按已公开收尾 order=${ctx.order.id}: ${reason}`)
    // 抢占前刚读到还是草稿,现在公开了 = 这一次调用生效,时间就是调用那一刻(跟正常路径一样取自我们的钟)。
    // 不标估算:估算 = 人在后台手动公开、时间靠猜,每天自测据此分「系统发的」和「人发的」。
    return { publishedAt: calledAt, estimated: false, permalink: after.permalink ?? ctx.view.permalink, synced: false, recoveredFrom: reason }
  }
  // Facebook 已经收下、只是还读不到公开 → 随时可能变公开,不能说成草稿
  const accepted = error instanceof PromoteMetaError && error.kind === 'accepted_not_public'
  if (after.state === 'draft' && !accepted) {
    await releaseLease(deps, ref, attemptId, 'failed', reason)
    return fail(502, `转公开失败,报错后回读仍是草稿,可以重新预览再试: ${reason}`)
  }
  const why = after.state === 'draft' ? 'Facebook 收下了但还读不到公开' : `没读到状态: ${after.why}`
  // 回执只留 200 字:原报错和原因各截一段,谁也不把谁挤掉
  await releaseLease(deps, ref, attemptId, 'failed', `结果不明。原报错: ${reason.slice(0, 100)}。${why.slice(0, 70)}`, { outcome_unknown: true })
  return fail(502, `不确定有没有公开。先到 Facebook 主页看,再在视频工厂点「转为公开发布」(已公开的只会同步记录)。原报错: ${reason.slice(0, 100)}。${why}`)
}

/** 视频在 Facebook 上已经公开(人手转过,或上次调用成功但没记上):取已知的真实时间,否则估算,再不行就拒绝。 */
async function decideAlreadyPublic(
  deps: PromoteDeps, ctx: PromoteContext, ref: { id: string; client_id: string }, attemptId: string,
  auth: ReturnType<typeof readAuth>,
): Promise<PublishedFacts | Fail> {
  const known = auth.published_at // 上次成功调用 Meta 时记下的真实值(写库失败时保留)
  if (known) return { publishedAt: known, estimated: auth.published_at_estimated === true, permalink: ctx.view.permalink, synced: true }
  const at = auth.promote_called_at ?? ctx.view.updatedTime
  if (!at) {
    await releaseLease(deps, ref, attemptId, 'failed', '已被人手公开但读不到真实发布时间')
    return fail(409, '这条视频已被人手公开,但读不到真实发布时间,保守拒绝(不用现在时间冒充)')
  }
  return { publishedAt: at, estimated: true, permalink: ctx.view.permalink, synced: true }
}

/** 7.1 先写流量记录:video_state / published_at / permalink 对齐,读-改-写合并。状态仍保持 claimed(租约不放)。 */
export async function writeTraffic(deps: PromoteDeps, ctx: PromoteContext, facts: PublishedFacts, attemptId: string): Promise<Fail | null> {
  const ref = { id: ctx.row.id, client_id: ctx.row.client_id }
  const done = await mutatePayload(deps, ref, fenced(attemptId, (cur) => ({
    ...withAuth(cur, {
      published_at: facts.publishedAt, published_at_estimated: facts.estimated, late_backfill: facts.estimated,
      ...(facts.recoveredFrom ? { recovered_from_error: facts.recoveredFrom } : {}),
      ...(readAuth(cur).outcome_unknown ? { outcome_unknown: undefined } : {}),
    }),
    video_state: 'PUBLISHED', published_at: facts.publishedAt, published_at_estimated: facts.estimated,
    ...(facts.permalink ? { permalink: facts.permalink } : {}),
  })), 3)
  if (done.ok) return null
  if (done.reason === 'rejected') return fail(409, done.message)
  deps.alert(`Meta 已公开但流量记录写库失败 order=${ctx.order.id} (${done.message})`)
  // 释放租约以便立刻重试,并把已知的真实发布时间留在回执里(重入时沿用,不重取)
  await releaseLease(deps, ref, attemptId, 'failed', done.message, { published_at: facts.publishedAt, published_at_estimated: facts.estimated })
  return fail(500, 'Facebook 已公开,但写库失败;请再点一次「转公开」同步(不会重复调用 Facebook)')
}

/** 7.2 再写工单 published_ref:写前重读,拿新读到的 updated_at 比对,最多 3 次。失败时释放租约。 */
export async function writeOrder(deps: PromoteDeps, ctx: PromoteContext, facts: PublishedFacts, requestId: string, attemptId: string): Promise<Fail | null> {
  const failure = await writeOrderOnce(deps, ctx, facts, requestId)
  if (!failure) return null
  await releaseLease(deps, { id: ctx.row.id, client_id: ctx.row.client_id }, attemptId, 'meta_published_db_pending', failure.error)
  return failure
}

async function writeOrderOnce(deps: PromoteDeps, ctx: PromoteContext, facts: PublishedFacts, requestId: string): Promise<Fail | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const fresh = await deps.store.loadOrder(ctx.order.id)
    if (!fresh || !isOnPlatformOrderStatus(fresh.status)) return fail(409, '工单状态在转公开过程中变了,请核对')
    const cur = asRecord(fresh.published_ref)
    if (cur['video_state'] === 'PUBLISHED' && cur['promote_request_id'] === requestId) return null
    if (cur['video_state'] !== 'DRAFT') return fail(409, '工单已不是草稿状态,请核对')
    const next: Record<string, unknown> = {
      ...cur, video_state: 'PUBLISHED', published_at: facts.publishedAt, ...ctx.port.publishedRefExtras(),
      promote_request_id: requestId,
      ...(facts.permalink ? { permalink: facts.permalink } : {}),
      ...(facts.estimated ? { published_at_estimated: true } : {}),
    }
    delete next['event_ids'] // 清掉旧发布信号回执,补发任务才会重新发
    if (!facts.estimated) delete next['published_at_estimated']
    if (await deps.store.writeOrderPublishedRef(ctx.order.id, fresh.updated_at, next)) return null
  }
  deps.alert(`Meta 已公开但工单写库失败 order=${ctx.order.id}`)
  return fail(500, 'Facebook 已公开,流量记录已对齐,但工单没写成功;请再点一次「转公开」')
}

export interface FinishInput {
  orderId: string
  clientId: string
  masterBriefId: string
  target: PromoteContext['target']
  videoId: string
  firstComment: string
  rowId: string
  /** Set when the first comment must not go out (e.g. it no longer matches the tour catalog); the rest of the finish still runs. */
  commentBlockedReason?: string | null
}

export interface FinishOutcome {
  firstCommentStatus: 'ok' | 'failed'
  commentId: string | null
  /** fenced = 收尾回执被另一个请求接管而没写成。 */
  closed: 'ok' | 'fenced' | 'error'
}

/** 首评在发出前无条件过红线(不论是新转公开还是已被人手公开的分支)。返回拦截原因或 null。 */
async function firstCommentBlocked(deps: PromoteDeps, f: FinishInput): Promise<string | null> {
  if (f.commentBlockedReason) return f.commentBlockedReason
  try {
    return await deps.scanRedline(f.clientId, f.masterBriefId, redlineSurface(f.firstComment))
  } catch (e) {
    return `首评红线检查失败,保守不发: ${msgOf(e)}`
  }
}

function blockedLabel(f: FinishInput): string {
  if (!f.commentBlockedReason) return '首评命中红线'
  return f.firstComment ? '首评没过团目录复核' : '首评没有追踪链接'
}

async function sendFirstComment(deps: PromoteDeps, f: FinishInput, blocked: string | null): Promise<string | null> {
  if (blocked) { deps.alert(`${blockedLabel(f)},未发送 order=${f.orderId}: ${blocked}`); return null }
  try {
    return await deps.meta.ensureFirstComment({ target: f.target, videoId: f.videoId, idempotencyTag: f.orderId, message: f.firstComment })
  } catch (e) {
    deps.alert(`首评补发失败 order=${f.orderId}: ${msgOf(e)}`)
    return null
  }
}

async function rescanAfterPublish(deps: PromoteDeps, f: FinishInput): Promise<string | undefined> {
  try {
    const after = await deps.meta.readReel(f.target, f.videoId)
    const hit = await deps.scanRedline(f.clientId, f.masterBriefId, `${redlineSurface(after.description)}\n${redlineSurface(f.firstComment)}`)
    if (hit) deps.alert(`转公开后回读命中红线 order=${f.orderId}: ${hit}`)
    return hit ?? undefined
  } catch (e) {
    deps.alert(`转公开后回读失败 order=${f.orderId}: ${msgOf(e)}`)
    return undefined
  }
}

/** 工单侧标记「首评待补」(供工厂页显示补发入口)。尽力而为:写不成只告警。 */
async function markCommentPending(deps: PromoteDeps, orderId: string, pending: boolean): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const fresh = await deps.store.loadOrder(orderId)
    if (!fresh || !isOnPlatformOrderStatus(fresh.status)) return
    const cur = asRecord(fresh.published_ref)
    if ((cur['first_comment_pending'] === true) === pending) return
    const next = { ...cur }
    if (pending) next['first_comment_pending'] = true
    else delete next['first_comment_pending']
    if (await deps.store.writeOrderPublishedRef(orderId, fresh.updated_at, next)) return
  }
  deps.alert(`首评待补标记写入失败 order=${orderId}`)
}

/** 回执写入没写全:有错误记录,或有占位却没盖「写完」章(commentRetry 之后仍沿用,直到人处理)。 */
function booksIncomplete(auth: ReturnType<typeof readAuth>): boolean {
  return Boolean(auth.books_error) || (Boolean(auth.books_work_order_id) && !auth.books_written_at)
}

/** 补首评(永远执行,自带幂等;先过红线)→ 转公开后回读重扫红线 → 收尾回执。失败都不回滚公开。 */
export async function finishStage(deps: PromoteDeps, f: FinishInput, attemptId: string): Promise<FinishOutcome> {
  const blocked = await firstCommentBlocked(deps, f)
  const commentId = await sendFirstComment(deps, f, blocked)
  const redlineHit = await rescanAfterPublish(deps, f)
  const status = commentId ? 'ok' : 'failed'
  const closed = await mutatePayload(deps, { id: f.rowId, client_id: f.clientId }, fenced(attemptId, (cur) => ({
    ...withAuth(cur, {
      status: 'consumed', first_comment_status: status, fail_reason: blocked ?? undefined,
      needs_attention: status === 'failed' || redlineHit !== undefined || booksIncomplete(readAuth(cur)),
      post_publish_redline_hit: redlineHit,
    }),
    ...(commentId ? { first_comment_id: commentId } : {}),
  })), 3)
  if (!closed.ok) deps.alert(`收尾回执写入失败 order=${f.orderId} (${closed.message})`)
  if (closed.ok) await markCommentPending(deps, f.orderId, status === 'failed')
  const outcome: FinishOutcome['closed'] = closed.ok ? 'ok' : closed.reason === 'rejected' ? 'fenced' : 'error'
  return { firstCommentStatus: status, commentId, closed: outcome }
}
