/**
 * 卫青 · 主脑（每天早上排今天先做什么）的数据形状。设计：docs/specs/2026-12-05-ads-weiqing-head-v1.md。
 *
 * 🔴 只提议，不动手：这里的任何记录都不是「动作」，执行状态恒为 proposal_only_not_executed。
 * 🔴 读不到的数用 Measured 的 ok:false + 原因表示，永远不拿 0 冒充。
 */

/** 读到了就是值；读不到就是一句人话原因（「没测成：…」由消息拼装时加）。 */
export type Measured<T> = { ok: true; value: T } | { ok: false; reason: string }

/** 分工（同一个目标、同一个主脑，分工只是发现的来源）。 */
export type HeadDuty = 'guard' | 'money' | 'audience' | 'creative'

export const DUTY_LABEL: Record<HeadDuty, string> = {
  guard: '守门',
  money: '管钱',
  audience: '找人',
  creative: '素材',
}

export type CandidateSource = 'patrol_problem' | 'patrol_opportunity' | 'patrol_cost' | 'head_check'

export interface CandidateTarget {
  level: 'client' | 'account' | 'campaign' | 'adset' | 'ad'
  id: string
  name: string | null
}

/** 一条候选：程序判定成立的问题或机会，带「看到的数 / 据此判断 / 建议」三段。模型不改这三段。 */
export interface HeadCandidate {
  /** 稳定编号，模型只能从这些编号里挑 */
  id: string
  duty: HeadDuty
  source: CandidateSource
  /** 诊断编号（D1…/O1…）或主脑自己的检查名（zero_spend / goal_behind / cost_high） */
  code: string
  /** 固定先后，数字越小越急（兜底排序和默认顺序都按它） */
  priority: number
  targets: CandidateTarget[]
  seen: string
  judgment: string
  suggestion: string
  /** 这件事涉及的花费（账户币种），兜底排序同级时按它大小排；不知道 = null */
  spend: number | null
  /** 诊断自带的人工任务直达链接（有就带上） */
  href: string | null
}

export interface GoalCard {
  id: string
  title: string
  status: 'active' | 'draft'
  metricKey: string
  metricLabel: string
  baseline: number
  target: number
  periodStart: string
  periodEnd: string
  budget: number | null
  budgetCurrency: string | null
}

export interface ResultsProgress {
  actual: number
  /** 按线性节奏到数据截止日该到多少；算不出 = null */
  expected: number | null
  verdict: 'on_track' | 'behind' | 'unreachable_within_caps' | 'unknown'
  reason: string
  /** 目标期内有广告日报的天数 */
  dataDays: number
}

export interface SpendProgress {
  toDate: number
  currency: string
  /** 目标卡上的这笔钱；没写 = null */
  budget: number | null
  /** 已花占这笔钱的百分比（整数）；没写这笔钱或币种对不上 = null */
  pctSpent: number | null
  /** 目标期过去的天数占比（整数） */
  pctTime: number
  /** 目标卡币种跟广告账户币种对不上时的一句话 */
  currencyNote: string | null
}

export interface QualifiedProgress {
  windowStart: string
  windowEnd: string
  observeDays: number
  adLeads: number
  qualified: number
  observing: number
  noFollowup: number
  unattributed: number
}

export interface CostPerQualified {
  /** 合格 0 人 = null（算不出每人多少，但花费是量到的） */
  value: number | null
  spend: number
  qualified: number
  currency: string
}

export interface HistoryReference {
  value: number
  currency: string
  source: string
}

export interface HeadProgress {
  /** 今天（新西兰日期）和广告数据截至哪天 */
  today: string
  dataThrough: string
  goal: Measured<GoalCard>
  dayIndex: number | null
  totalDays: number | null
  results: Measured<ResultsProgress>
  spend: Measured<SpendProgress>
  qualified: Measured<QualifiedProgress>
  costPerQualified: Measured<CostPerQualified>
  /** 每个合格客人的目标成本：客户配置里的数；没配 = null（消息里说「还没定」） */
  targetCostPerQualified: number | null
  history: HistoryReference | null
  /** 巡察那一行是哪天的；读不到 = null */
  patrolDate: string | null
  /** 巡察那一行不新鲜 / 读不到时的一句话；新鲜 = null */
  patrolNote: string | null
}

export type RankMethod = 'model' | 'fallback' | 'none'

export interface RankedPick {
  candidateId: string
  rank: number
  why: string
}

export interface RankUsage {
  input_tokens: number
  output_tokens: number
  cost_usd: number
}

export interface RankOutcome {
  method: RankMethod
  picks: RankedPick[]
  model: string | null
  usage: RankUsage | null
  /** 走兜底的原因（模型没配、调用失败、输出不合格、考试固定走兜底）；没走兜底 = null */
  fallbackReason: string | null
}

export type HeadDelivery = 'sent' | 'partial_sent' | 'no_chat_ids' | 'telegram_unconfigured' | 'send_failed' | 'dry_run' | 'not_sent_exam'

/** 一个客户一天的决定记录（机器可读，供以后「回头看」和考卷用）。 */
export interface HeadClientRecord {
  client_id: string
  label: string
  progress: HeadProgress
  candidates: HeadCandidate[]
  rank: RankOutcome
  message: string
  delivery: HeadDelivery
  delivery_fix: { what: string; how: string; href: string } | null
  /** 恒为只提议：这份记录不进动作账，回头看不会把它当成已执行 */
  execution: 'proposal_only_not_executed'
}

export interface HeadReceipt {
  request_id: string
  trigger: 'cron' | 'manual' | 'exam'
  dry_run: boolean
  started_at: string
  /** 这一轮涉及的客户（自测第 3 站按它认出演示旅行社那一份） */
  client_ids: string[]
  /** 考试那一题记下的自测轮次开始时刻；正式跑 = null */
  exam_round_started_at: string | null
  clients: HeadClientRecord[]
  /** 某个客户整份没跑成的原因（读数抛错等）和「今天没跑成」那一行推没推出去；跑成 = 不在这里 */
  client_errors: Array<{ client_id: string; label: string; error: string; delivery: HeadDelivery }>
  by_design: {
    proposal_only: true
    no_kernel_actions: true
    no_ad_platform_calls: true
    no_customer_messages: true
  }
}
