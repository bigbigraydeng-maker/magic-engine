/**
 * 广告线六站自测 · 回执契约（机器可读）。
 *
 * 六站名字固定、跟系统无关（考卷 docs/specs/2026-12-04-ads-line-six-station-exam.md §1）：
 *   1 发现 → 2 告诉 PM → 3 决定 → 4 动手 → 5 回头看 → 6 记下来。
 * 每站三种结果：pass（通）/ break（断，带原因）/ not_reached（前一站断了，这站没轮到）。
 * 整条线「通了 N 站」= 从第 1 站起连续通过的站数；「断在第 X 站」= 第一个不通的站。
 */

export const STATION_NAMES = ['发现', '告诉 PM', '决定', '动手', '回头看', '记下来'] as const
export type StationNo = 1 | 2 | 3 | 4 | 5 | 6
export type StationStatus = 'pass' | 'break' | 'not_reached'

export interface StationResult {
  station: StationNo
  name: (typeof STATION_NAMES)[number]
  status: StationStatus
  /** 凭什么判的：一句人话 */
  basis: string
  /** 判据用到的事实（编号、条数、状态），全是纯数据 */
  evidence: Record<string, string | number | boolean | null | string[]>
}

/** 第 2 站把那一行推出去的结果（沿用服务器现成的 Telegram 发送的状态值）。 */
export type DeliveryStatus =
  | 'sent'
  | 'partial_sent'
  | 'no_chat_ids'
  | 'telegram_unconfigured'
  | 'send_failed'
  | 'dry_run'

export interface SelftestReceipt {
  /** 回执编号（每轮一个） */
  request_id: string
  client_id: string
  /** 这一轮开始的时刻（ISO）；第 3–6 站只认这之后产生的记录 */
  round_started_at: string
  /** 假题评估日（账户时区的昨天） */
  eval_date: string
  trigger: 'cron' | 'manual'
  dry_run: boolean
  /** 喂题：每张表写了几行 */
  seeded: Record<string, number>
  stations: StationResult[]
  passed_count: number
  /** 第一个不通的站；全通为 null */
  broken_at: StationNo | null
  /** 这一轮的真实结果（那一行的写法）；推不出去时它会说「断在第 2 站」 */
  line: string
  /** 推送时用的原文（按「推成了」拼的；推成没推成看 delivery）；演练为 null */
  line_sent: string | null
  delivery: DeliveryStatus
  /** 发不出去时缺什么、去哪填（what / how / href） */
  delivery_fix: { what: string; how: string; href: string } | null
  /** 收题：这一轮写进去的假数据都删了。删不掉这一轮会报错重跑，不会写出回执 */
  cleanup: { ok: true; removed: Record<string, number> }
  /** 自测本身没跑好的地方（目前只有「推送失败」）；有一条，运行记录就记失败 */
  machine_errors: string[]
  /**
   * 设计上保证的两条：不调广告平台、不给客户或客人发任何东西。
   * 靠代码结构 + 护栏测试（__tests__/guardrails.test.ts）钉住，不是每轮现场测出来的。
   */
  by_design: { no_ad_platform_calls: true; no_customer_messages: true }
}
