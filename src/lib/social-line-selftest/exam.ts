/**
 * 社媒线六站自测 · 考卷里的固定口径（考卷 docs/specs/2026-12-06-social-line-six-station-exam.md §3、§4）。
 *
 * 这里只放跟平台、客户都无关的常数。考哪些客户从库里读（开着「每周社媒循环」的客户），
 * 共享代码里不出现任何客户名、客户编号、客户数字。
 */

import type { PlanFormat } from '@/lib/social/weekly-plan/types'

/** 第 1–4 站往回看几天：社媒按周排，两周够看见一整轮「排计划 → 出片 → 审 → 发」。 */
export const LOOKBACK_DAYS = 14

/** 发出去满多少小时才该有「回头看」的读数：72 小时读数 + 一天余量给测量任务跑。 */
export const MEASURE_DUE_HOURS = 96

/** 读数窗口：只认 72 小时那一次（4 小时那次太早，不算回头看）。 */
export const MEASURE_WINDOW_HOURS = 72

/**
 * 第 6 站的期限按客户自己的节奏算（stations.ts 的 learningDueDate），不用固定天数：
 * - 回看建议每周一 06:10 出一次（cloud-social-readback-weekly.ts）；跟读到数同一天的那份不算，所以等读到数之后的第一个周一；
 * - 每周计划只在排期内容变了时才新存一行（src/lib/social/weekly-plan/db.ts，指纹里不含回看建议）：
 *   开着社媒 agent 的客户每天 06:30 跑，周一换目标周时新存；没开的只在自己的出草稿日排（默认周四）；
 * - 再留 LEARNING_SLACK_DAYS 天余量。过了这一天还没有计划带上读数之后的回看建议，才算断。
 * 最慢（出草稿日设在周日）是读到数之后 7 + 6 + 1 = 14 天。
 */
export const LEARNING_SLACK_DAYS = 1

/**
 * 第 6 站往回看几天的公开片和读数（比第 1–5 站的 14 天长）：期限最慢要 14 天，只看 14 天内公开的片，
 * 它们最早也只读到 11 天左右，出草稿日排得晚的客户第 6 站就永远判不了断。跟读数的读取窗口一致。
 */
export const LEARNING_LOOKBACK_DAYS = 28

/**
 * 每周计划里算「短视频」的条目形式（第 2 站：计划里一条都没排时，这站不考）。
 * 标成上游的 PlanFormat：上游改名时这里编译不过，不会悄悄变成「永远没排」把真断盖过去。
 */
export const VIDEO_PLAN_FORMAT: PlanFormat = 'reel'

/** 回头看算「读到了」的回执状态：ok = 全读到；partial = 读到一部分。unmeasurable 不算。 */
export const MEASURED_STATUSES: readonly string[] = ['ok', 'partial']

/** 不能自己续期的平台，离到期还剩不到这么多天就报「授权快到期」。 */
export const EXPIRY_WARN_DAYS = 7

/**
 * 系统自己挑的题（视频工厂排产时写在工单 angle_source.type 上的几种角度来源）。
 * inventory_gap 是补素材库存，不是创意选题，不算。
 */
export const SYSTEM_TOPIC_TYPES: readonly string[] = ['content_pillar', 'core_proposition', 'winner_structure']

/** 人上传成片进审核页时，工单 angle_source.source 记的值。 */
export const UPLOADED_SOURCE = 'me_upload_entry'

/** 做坏了的片不算「出片」。 */
export const FAILED_ORDER_STATUSES: readonly string[] = ['failed', 'dead_letter']

/** 每张表最多读几行（读到上限会在回执里写 truncated）。 */
export const ORDER_READ_CAP = 200
export const PUBLIC_ORDER_READ_CAP = 50
export const STORY_READ_CAP = 500
export const MEASUREMENT_READ_CAP = 500
export const PLAN_READ_CAP = 10

const DAY_MS = 24 * 60 * 60 * 1000

export function daysAgo(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY_MS).toISOString()
}

export function hoursAgo(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString()
}

/** ISO 时间 → 新西兰日期（YYYY-MM-DD），给 PM 看的回执用。 */
export function nzDate(iso: string | null): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
}

/** 离 iso 还剩几天（向下取整，已过为负）；解析不了为 null。 */
export function daysUntil(iso: string | null, now: Date): number | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return Math.floor((ms - now.getTime()) / DAY_MS)
}

/** 两个 ISO 时间取较晚的一个（null 当没有）。 */
export function laterOf(a: string | null, b: string | null): string | null {
  if (!a) return b
  if (!b) return a
  return Date.parse(a) >= Date.parse(b) ? a : b
}
