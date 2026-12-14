/**
 * 社媒线六站自测 · 从库里读回来的事实（纯数据）+ 把原始行整理成事实的纯函数。
 *
 * 只留判站要用的字段：条数、日期、状态。授权内容、文案正文、视频地址都不进这里，也不进回执。
 */

import type { SocialClientFacts, SocialConnectionFact } from '@/lib/platform-oauth/social-onboarding'
import { SYSTEM_TOPIC_TYPES, UPLOADED_SOURCE } from './exam'

/** 一份「每周计划」（social_plans 里 planKind = weekly_slot_plan_v1 的那种）。 */
export interface PlanFact {
  id: string
  created_at: string
  week_start: string | null
  status: string | null
  item_count: number
  /** 各种形式各几条，例如 { reel: 5, story: 20 } */
  formats: Record<string, number>
  /** 这份计划带的「上周回看建议」读到了没有：ok / none / unreadable；没写为 null */
  readback_read: string | null
  readback_as_of: string | null
}

/** 片子是谁定的题 / 谁做的。 */
export type OrderSourceKind = 'system_topic' | 'uploaded' | 'other'

/** 一张视频工单。 */
export interface OrderFact {
  id: string
  status: string
  created_at: string
  source_kind: OrderSourceKind
  has_video: boolean
  /** 马良画面机审：pass / fail / unverifiable；没审为 null */
  maliang: string | null
  /** 苏东坡 + 马良双审：true / false；没审为 null */
  dual_review_passed: boolean | null
  /** 有人在审核页点了通过（review_ref.approved_at + approved_by 都有） */
  approved: boolean
  published: PublishedFact | null
}

export interface PublishedFact {
  platform: string | null
  /** 只认平台读回来的状态：PUBLISHED = 公开；DRAFT = 草稿 */
  video_state: string | null
  /** 平台那边这条的编号（post_id 或 video_id） */
  ref: string | null
  published_at: string | null
  /** true = 发布时间是估的（人在平台后台手动转的公开，不是系统发的） */
  estimated: boolean
}

export interface MeasurementFact {
  post_id: string
  status: string
  measured_at: string | null
}

export interface LineFacts {
  client_id: string
  client_name: string
  plans: PlanFact[]
  /** 往回看窗口里动过的工单 */
  orders: OrderFact[]
  orders_truncated: boolean
  /** 任何时候公开过的工单（算「最近一次公开」用，不限窗口） */
  public_orders: OrderFact[]
  measurements: MeasurementFact[]
  /** 自动下单开关（视频工厂自己排题的开关） */
  factory_auto_order: boolean
  stories: { sent_in_window: number; last_sent_at: string | null }
  daily_plan_posts: { last_published_at: string | null }
  /** YouTube 公开回执：最近一次（不限窗口），和往回看窗口里经人授权、读回是公开的条数 */
  youtube: { last_published_at: string | null; published_in_window: number }
  social_facts: SocialClientFacts
  connections: SocialConnectionFact[]
  instagram_available: boolean
  /**
   * 这个客户什么时候排每周计划（第 6 站算期限用）：开着社媒 agent = 每天跑、换目标周的那个周一新存一份；
   * 没开 = 只在自己的出草稿日排（1 = 周一 … 7 = 周日）。跟每周出稿的分发（planFanOut）同一套判断。
   */
  plan_cadence: { daily: boolean; draft_weekday: number }
}

// ─── 纯函数：原始行 → 事实 ───────────────────────────────────────

export function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

export function parsePlan(row: unknown): PlanFact | null {
  if (!isRecord(row)) return null
  const id = str(row.id)
  const createdAt = str(row.created_at)
  const data = isRecord(row.plan_data) ? row.plan_data : null
  if (!id || !createdAt || !data) return null
  const items = Array.isArray(data.items) ? data.items : []
  const formats: Record<string, number> = {}
  for (const item of items) {
    const format = isRecord(item) ? str(item.format) ?? 'unknown' : 'unknown'
    formats[format] = (formats[format] ?? 0) + 1
  }
  const readback = isRecord(data.readbackSuggestion) ? data.readbackSuggestion : null
  return {
    id,
    created_at: createdAt,
    week_start: str(data.weekStart),
    status: str(data.status),
    item_count: items.length,
    formats,
    readback_read: readback ? str(readback.read) : null,
    readback_as_of: readback ? str(readback.asOf) : null,
  }
}

export function orderSourceKind(angleSource: unknown): OrderSourceKind {
  if (!isRecord(angleSource)) return 'other'
  const type = str(angleSource.type)
  if (type && SYSTEM_TOPIC_TYPES.includes(type)) return 'system_topic'
  if (str(angleSource.source) === UPLOADED_SOURCE) return 'uploaded'
  return 'other'
}

export function parsePublished(raw: unknown): PublishedFact | null {
  if (!isRecord(raw)) return null
  return {
    platform: str(raw.platform),
    video_state: str(raw.video_state),
    ref: str(raw.video_id) ?? str(raw.post_id),
    published_at: str(raw.published_at),
    estimated: raw.published_at_estimated === true,
  }
}

export function parseOrder(row: unknown): OrderFact | null {
  if (!isRecord(row)) return null
  const id = str(row.id)
  const status = str(row.status)
  const createdAt = str(row.created_at)
  if (!id || !status || !createdAt) return null
  const output = isRecord(row.output) ? row.output : {}
  const review = isRecord(row.review_ref) ? row.review_ref : {}
  const maliang = isRecord(output.maliang_check) ? str(output.maliang_check.status) : null
  const dual = isRecord(review.dual_review) && typeof review.dual_review.passed === 'boolean' ? review.dual_review.passed : null
  return {
    id,
    status,
    created_at: createdAt,
    source_kind: orderSourceKind(row.angle_source),
    has_video: str(output.video_path) !== null,
    maliang,
    dual_review_passed: dual,
    approved: str(review.approved_at) !== null && str(review.approved_by) !== null,
    published: parsePublished(row.published_ref),
  }
}

export function parseMeasurement(row: unknown): MeasurementFact | null {
  if (!isRecord(row)) return null
  const postId = str(row.post_id)
  const status = str(row.status)
  if (!postId || !status) return null
  return { post_id: postId, status, measured_at: str(row.measured_at) }
}

/** 平台编号对得上：回执里的 post_id 可能是「主页号_视频号」，也可能就是视频号。 */
export function sameReel(measuredPostId: string, ref: string): boolean {
  return measuredPostId === ref || measuredPostId.endsWith(`_${ref}`)
}

/** 系统发的、平台读回确认公开的那种（人在后台手动转公开的不算）。 */
export function isSystemPublic(order: OrderFact): boolean {
  const p = order.published
  return p !== null && p.video_state === 'PUBLISHED' && p.ref !== null && p.published_at !== null && !p.estimated
}
