/**
 * 卫青 · 主脑（每天早上排今天先做什么）的数据形状。设计：docs/specs/2026-12-05-ads-weiqing-head-v1.md。
 *
 * 🔴 早报本身只是提议；客户框放行时主脑会把暂停 / 减预算交给内核（act.ts），做成没做成照实记在 act 里，
 *    真正的「动作」以内核执行记录为准，不以这里为准。
 * 🔴 读不到的数用 Measured 的 ok:false + 原因表示，永远不拿 0 冒充。
 */
import type { HeadActRecord } from './act'
import type { ClientAdsFrame, FrameChannel } from '../../frame/client-frame'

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
  /** 巡察说这个组能不能被自动停：false = 只提醒（类似人群、引流组）；没写 = 巡察没表态 */
  autoPauseEligible?: boolean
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

/**
 * 每个合格客人花了多少。分子只算收表单的组（按每个组自己的结果种类），分母是这些组带来的合格客人：
 * 开聊、攒播放量、官网点击这类广告带来的人身上没有组的记号，数不进分母，所以它们的钱也不进分子。
 */
export interface CostPerQualified {
  /** 合格 0 人 = null（算不出每人多少，但花费是量到的） */
  value: number | null
  /** 收表单的组同一段日子的花费 */
  spend: number
  /** 收表单的组带来的合格客人 */
  qualified: number
  currency: string
  /** 不收表单的组（开聊、攒播放量、官网点击等）同一段日子的花费，没算进去 */
  otherSpend: number
  /** 认不出是哪种广告的组（库里没有它的设置快照）的花费，没算进去 */
  unknownSpend: number
  /** 合格、但带来他们的组不是收表单的（或认不出、或系列里几种混着）的人数，没算进去 */
  skippedQualified: number
}

/** 涨粉组最近 7 天：按涨了几个粉判，不按留资判（只在有涨粉组花过钱时有）。 */
export interface PageLikesProgress {
  windowStart: string
  windowEnd: string
  /** 这段日子花过钱的涨粉组有几个 */
  groups: number
  spend: number
  likes: number
  /** 一个粉都没涨 = null */
  costPerLike: number | null
  currency: string
}

/** 本月框里那几样合计花了多少、离每月上限还剩多少（只在框定了每月上限时有）。 */
export interface MonthSpend {
  monthStart: string
  through: string
  /** 这个月过去的天数占比（整数） */
  pctTime: number
  cap: number
  currency: string
  /** ME 读得到花费的那几样，各花了多少 */
  readable: Array<{ channel: FrameChannel; spent: number }>
  /** 框里算在内、但这次没读到花费的那几样 */
  unreadable: FrameChannel[]
  /** 没读到的原因（一句话）；都读到了 = null */
  unreadableReason: string | null
  /** 谷歌账户里既不是搜索、也不是视频的系列花的钱：算进已花（宁可说多，不说少） */
  otherGoogle: number
  spentReadable: number
  /** 上限减去已花；负数 = 已超。有任何一样没读到 = null：不知道还剩多少，绝不拿 0 顶 */
  remaining: number | null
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
  /** 这家客户的框（库里的客户配置）；没配 = null（消息里说「还没定」）；读不到 = ok:false */
  frame: Measured<ClientAdsFrame | null>
  /** 本月那几样花了多少；框没定每月上限（或没配框）= null，消息里不写这一行 */
  month: Measured<MonthSpend> | null
  /** 涨粉组最近 7 天；没有涨粉组花过钱 = 不写，消息里不出这一行 */
  pageLikes?: Measured<PageLikesProgress>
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

export type HeadExecution = 'proposal_only_not_executed' | 'acted_inside_frame' | 'submitted_result_unknown'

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
  /**
   * 只提议 = 一件都没交给内核、或交了但内核明确没做（拒了 / 要人批）；
   * acted_inside_frame = 至少一件在客户框里交给内核并做成了；
   * submitted_result_unknown = 交了，但结果还没出或出错了，说不准改没改到广告上（以健康页记录为准）。
   * 做成的每一件另有内核的执行记录，回头看按那份记录算，不按这里。
   */
  execution: HeadExecution
  /** 在客户框里动手的记录；没接动手的口子（考试）= null */
  act: HeadActRecord | null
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
  /**
   * 这一轮实际碰没碰东西（照实算，不是写死的口号）：考试恒为全 true；
   * 正式跑只要交过一件给内核，no_kernel_actions 就是 false；做成一件，proposal_only / no_ad_platform_calls 就是 false。
   * 客人和客户永远不发：no_customer_messages 恒为 true。
   */
  by_design: {
    proposal_only: boolean
    no_kernel_actions: boolean
    no_ad_platform_calls: boolean
    no_customer_messages: true
  }
}
