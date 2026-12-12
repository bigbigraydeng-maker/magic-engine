// 转公开动作:每次请求先装配「事实上下文」(库 + Meta 回读 + 红线 + 指纹),任何一项拿不准就拒绝。

import { buildReelFirstComment, buildReelPostCaption } from '@/lib/social/reel-publishing'
import type { PublishTarget } from '../../types'
import { sanitizeFailReason } from '../publish-display'
import {
  asRecord, checkOrderPrechecks, computeFingerprint, normalizeForCompare, redlineSurface,
} from './guards'
import { portFor, type PromotePlatformPort } from './platform-port'
import { recheckReelFacts, type FactRecheckSummary } from './fact-recheck'
import {
  PromoteMetaError,
  type MetaReelView, type PromoteDeps, type PromoteOrder, type PromoteResult, type TrafficRow,
} from './types'

export interface PromoteContext {
  order: PromoteOrder
  target: PublishTarget
  /** 该发布目标对应的平台规则端口(前置检查通过后一定存在)。 */
  port: PromotePlatformPort
  row: TrafficRow
  videoId: string
  pageId: string
  approvedAt: string
  view: MetaReelView
  caption: string
  firstComment: string
  fingerprint: string
  factCheck: FactRecheckSummary
  /** Already public and no longer matching the catalog: record what happened, but do not send the first comment. */
  commentBlockedReason: string | null
}

/** The first comment could not be built (no tracking link in the end card). The Reel still goes public without it;
 *  the receipt records why and a person is told (PM 2026-12-10: 照发，记一笔，不拦). */
export const NO_TRACKING_LINK = '首评做不出追踪链接(结尾卡缺行动语或网址),这条不发首评'

type Fail = Extract<PromoteResult, { ok: false }>
const fail = (status: number, error: string): Fail => ({ ok: false, status, error })

/** 读回 Meta;区分「视频已不存在」与「不属本页」(设计稿第 4 节)。 */
async function readView(deps: PromoteDeps, port: PromotePlatformPort, target: PublishTarget, videoId: string, pageId: string): Promise<MetaReelView | Fail> {
  try {
    const view = await deps.meta.readReel(target, videoId)
    const notOwned = port.checkOwnership(view, pageId)
    if (notOwned) return fail(notOwned.status, notOwned.error)
    return view
  } catch (e) {
    if (e instanceof PromoteMetaError && e.kind === 'video_missing') return fail(404, '这条视频在 Facebook 上已经不存在(可能被删了)')
    return fail(502, `读取 Facebook 视频失败: ${sanitizeFailReason(e instanceof Error ? e.message : String(e))}`)
  }
}

/** 草稿文案必须与库里一致,且不含红线;已被人手公开的帖子不做这一步(无法再拦,转为事后告警)。 */
async function checkDraftContent(deps: PromoteDeps, order: PromoteOrder, view: MetaReelView, caption: string, firstComment: string): Promise<Fail | null> {
  if (view.published) return null
  if (normalizeForCompare(view.description) !== normalizeForCompare(caption)) {
    return fail(409, '草稿文案与库里的不一致,请先核对 Facebook 上的草稿')
  }
  const text = `${redlineSurface(view.description)}\n${redlineSurface(firstComment)}`
  const hit = await deps.scanRedline(order.client_id, order.master_brief_id ?? '', text)
  return hit ? fail(422, hit) : null
}

/** Re-check the reel against the catalog published right now. A reel already public on Facebook is only synced,
 *  so a mismatch is flagged (alert) rather than blocking the record of what already happened. */
async function recheckFacts(
  deps: PromoteDeps, order: PromoteOrder, view: MetaReelView,
): Promise<{ summary: FactRecheckSummary; commentBlockedReason: string | null } | Fail> {
  const recheck = await recheckReelFacts({ loadFactSource: deps.loadFactSource, order, now: deps.now() })
  if (recheck.ok) return { summary: recheck.summary, commentBlockedReason: null }
  // Already public on Facebook (sync only): do not block recording what happened; flag it and hold the first comment.
  if (!view.published) return fail(recheck.status, recheck.error)
  deps.alert(`已公开的 Reel 与团目录对不上: ${order.id} ${recheck.error}`)
  return { summary: recheck.summary, commentBlockedReason: recheck.error }
}

export async function buildContext(deps: PromoteDeps, order: PromoteOrder): Promise<PromoteContext | Fail> {
  const target = await deps.resolveTarget(order.client_id)
  const rows = await deps.store.loadTrafficRows(order.id, order.client_id)
  const pre = checkOrderPrechecks({ order, rows, target })
  if (!pre.ok) return fail(pre.status, pre.error)
  const port = target ? portFor(target.platform) : null
  if (!target || !port) return fail(422, '发布目标未配置')

  const copy = asRecord(asRecord(order.brief)['copy'])
  const caption = buildReelPostCaption(copy)
  if (!caption) return fail(422, '工单的正文无效,不能转公开')
  const firstComment = buildReelFirstComment(asRecord(copy['endcard']), order.id)?.text ?? ''

  const view = await readView(deps, port, target, pre.videoId, pre.pageId)
  if ('ok' in view) return view
  const blocked = await checkDraftContent(deps, order, view, caption, firstComment)
  if (blocked) return blocked

  const factCheck = await recheckFacts(deps, order, view)
  if ('ok' in factCheck) return factCheck

  const fingerprint = computeFingerprint({
    videoId: pre.videoId, description: view.description, firstComment, approvedAt: pre.approvedAt,
    catalogVersion: factCheck.summary.catalog_version,
  })
  const commentBlockedReason = factCheck.commentBlockedReason ?? (firstComment ? null : NO_TRACKING_LINK)
  return { order, target, port, row: pre.row, videoId: pre.videoId, pageId: pre.pageId, approvedAt: pre.approvedAt, view, caption, firstComment, fingerprint, factCheck: factCheck.summary, commentBlockedReason }
}
