/**
 * 社媒线六站自测 · 回执契约（机器可读）。考卷：docs/specs/2026-12-06-social-line-six-station-exam.md。
 *
 * 六站名字固定、跟系统无关（考卷 §1）：
 *   1 选题 → 2 出片 → 3 审 → 4 发布 → 5 回头看 → 6 记下来交回选题。
 * 每站六种结果：pass（通）/ break（断，带原因）/ waiting（零件在、只是还没到时候，例如发出去还不满 96 小时）/
 * not_planned（计划本来就没排短视频，第 2 站不考）/ too_few_samples（回看跑过了、但读到数的片太少没给建议，第 6 站暂不考）/
 * not_reached（前一站没通，这站没轮到；原始结果留在 evidence.raw_status）。
 * 「通了 N 站」= 从第 1 站起连续通过的站数；「断在第 X 站」= 第一个不通的站。
 *
 * 🔴 全部按 ME 自己库里的记录判，没有去平台那头实测（考卷 §5）。
 */

import type { DeliveryStatus } from '@/lib/ads-line-selftest/types'
import type { StewardAgentItem, StewardClientFacts } from '@/lib/social-steward/types'

export type { DeliveryStatus }

export const SOCIAL_STATION_NAMES = ['选题', '出片', '审', '发布', '回头看', '记下来交回选题'] as const
export type SocialStationNo = 1 | 2 | 3 | 4 | 5 | 6
export type SocialStationStatus = 'pass' | 'break' | 'waiting' | 'not_planned' | 'too_few_samples' | 'not_reached'

export type EvidenceValue = string | number | boolean | null | string[]

export interface SocialStationResult {
  station: SocialStationNo
  name: (typeof SOCIAL_STATION_NAMES)[number]
  status: SocialStationStatus
  /** 凭什么判的：一句人话 */
  basis: string
  /** 判据用到的事实（条数、日期、状态），全是纯数据，不含授权内容 */
  evidence: Record<string, EvidenceValue>
}

// ─── 四平台体检 ──────────────────────────────────────────────────

export const CHECKED_PLATFORMS = ['facebook', 'instagram', 'youtube', 'tiktok'] as const
export type CheckedPlatform = (typeof CHECKED_PLATFORMS)[number]

/** 一行里每个平台一个短词。 */
export type PlatformWord = '通' | '没连' | '授权已过期' | '授权快到期' | '要处理' | '要核对' | '未知' | '没接'

export interface PlatformCheck {
  platform: CheckedPlatform
  label: string
  word: PlatformWord
  /** 问 1 + 问 2：连没连、授权到期没有（按 ME 库里的连接记录判） */
  connection: {
    authorization: string
    detail: string
    /** 记录上写的到期时间（ISO）；没有为 null */
    expires_at: string | null
    /** 这个平台的授权能不能自己续（不能的要提前预警） */
    renews_itself: boolean
    /** 离到期还剩几天（向下取整；已过期为负）；没有到期时间为 null */
    days_left: number | null
    /** 过了记录上的到期日之后，最近一次真用成的时间（判「通」的凭据）；没过期、或没有凭据为 null */
    used_after_expiry_at: string | null
  }
  /** 问 3：视频工厂出口接没接 */
  outlet: { wired: boolean; note: string }
  /** 问 4：最近一次真发出去是哪天（ISO）；系统里没记录为 null */
  last_published: { at: string | null; source: string }
  /** 固定写明：按系统记录判的，没去平台那头实测 */
  basis: 'system_records_only'
}

// ─── 每个客户一份、整轮一份 ──────────────────────────────────────

export interface ClientExam {
  client_id: string
  client_name: string
  stations: SocialStationResult[]
  passed_count: number
  /** 第一个不通的站；全通为 null */
  broken_at: SocialStationNo | null
  platforms: PlatformCheck[]
  /** 这个客户的那一行（不带客户名的写法；多客户时推送会在前面加客户名） */
  line: string
}

export interface SocialSelftestReceipt {
  request_id: string
  round_started_at: string
  trigger: 'cron' | 'manual'
  dry_run: boolean
  /** 考哪些客户：开着「每周社媒循环」的客户（clients.publishing_calendar_config.weekly_loop.enabled = true） */
  client_source: 'weekly_loop_enabled'
  clients: ClientExam[]
  /** 自测那一行（一个客户一行）；只进回执，接了总管就不推给 PM */
  line: string
  /** 社媒总管：每个客户的等审条数、下一张周卡、周卡上的片和昨天到点的片在 YouTube 走到哪；没接总管为 null */
  steward: StewardClientFacts[] | null
  /** 推给 PM 的那一条全文（演练也算出来，只是不推）：只有必须他本人做的事 */
  message: string
  /** 不用 PM 管、归 AI 窗口办的事（等审的片、图文放不了行、要核的授权、断了的站……）；不进消息，留在这里给 AI 窗口读 */
  agent_items: StewardAgentItem[]
  /** 推送时用的原文；演练为 null */
  line_sent: string | null
  delivery: DeliveryStatus
  delivery_fix: { what: string; how: string; href: string } | null
  /** 自测本身没跑好的地方（目前只有「推送失败」）；有一条，运行记录就记失败 */
  machine_errors: string[]
  /**
   * 设计上保证的：只读 ME 自己的库，不调任何平台接口，不发布、不给客户发东西、不往库里写业务数据。
   * 靠代码结构 + 护栏测试（__tests__/guardrails.test.ts）钉住，不是每轮现场测出来的。
   */
  by_design: { read_only: true; no_platform_calls: true; no_publishing: true; no_customer_messages: true }
}
