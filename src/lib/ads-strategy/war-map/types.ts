/**
 * 广告作战地图 S1 · 数据形状（只读页面，不建表、不加定时任务）。
 *
 * 设计稿：docs/specs/2026-10-16-ads-war-map-page-design-v0.1.md
 *
 * 🔴 三种「没有数」必须分开，不许渲染成 0：
 *    读不到（接口出错）· 还没有 / 过期了（今天没有这一行，或最新一行太旧）· 判不了（数据不全 / 人数是显示下限）。
 *    这里统一用 `Light = 'unknown'` + 一句话原因表达「判不了」；「读不到」由 API 返回 error 字段表达。
 * 🔴 「正常」只能在数据新、读得全的时候说；数据停了或不全，一律不许绿（魏征 2026-10-16 复审）。
 */

export type Light = 'green' | 'yellow' | 'red' | 'unknown'

// ── 输入（从库里读出来的原始行，已经去重到「每个实体一行」，并去掉「已消失」的实体）──

export interface AccountInput {
  adAccountId: string
  /** 账户在 Meta 里的名字（个人号会是一个人名）；读不到就是 null */
  name: string | null
  /** Meta account_status：1 = 正常，3 = 一般是欠款未结，其它见 Meta 文档；null = 读不到 */
  statusCode: number | null
  /** 这个状态是哪一轮快照读的（ISO）。太旧的状态不能说「正常」 */
  capturedAt: string | null
  /** 账户时区，池子按它划「哪一天」；null = 按 UTC（与 D11 一致） */
  timezoneName: string | null
}

export interface AudienceInput {
  id: string
  name: string | null
  adAccountId: string
  /** Meta 给的人数下限；null = 没读到；−1 = Meta 返回「取不到」；≤ 1000 是显示下限，不是真实人数 */
  countLower: number | null
  /** 这个人数是哪一轮快照读的（ISO） */
  capturedAt: string | null
  /** Meta audience_subtype，如 ENGAGEMENT / CUSTOM / LOOKALIKE */
  subtype: string | null
  /** 收人规则里的事件（判断是不是视频池要用） */
  ruleEvents: string[]
}

/** 一个池子在某一轮快照里的人数（用来看近 7 天长没长） */
export interface AudienceHistoryPoint {
  audienceId: string
  capturedAt: string
  countLower: number | null
}

export interface AdsetInput {
  id: string
  /** Meta effective_status。注意：账户欠款时它仍可能是 ACTIVE，不等于真在投 */
  effectiveStatus: string | null
  includedAudienceIds: string[]
  /** 所属广告账户；老调用方不带 = 不参与「账户在不在投」的判断 */
  adAccountId?: string
}

export interface CampaignFrequencyInput {
  campaignId: string
  campaignName: string | null
  adAccountId: string
  /** 窗口（数据日往前 7 天）内的花费，账户币种主单位 */
  spend7d: number
  /** 窗口内最近一个非空的 7 天不重复频率；null = 没有 */
  frequency7d: number | null
  /** 窗口内最近一个有花费的数据日；null = 窗口内没花过钱；不带 = 不判「已停」 */
  lastSpendDay?: string | null
  /** 这个系列里「现在不在投」的广告组，在窗口内花的钱；系列频率混进了它们。不带 = 没查 / 不知道 */
  stoppedAdsetSpend7d?: number
  /** 这个系列里「现在在投」的广告组个数；不带 = 没查 / 不知道 */
  liveAdsetCount?: number
}

/** 一个账户现在在不在投：最近有花费，或设置里有 ACTIVE 广告组 */
export interface AccountActivity {
  /** 这个账户最近一个有花费的数据日；null = 从没花过 */
  lastSpendDay: string | null
  /** true = 看到 ACTIVE；false = 看到了广告组但没有 ACTIVE；null = 这两天没看到快照，不能当成没有 */
  hasActiveAdset: boolean | null
}

export interface GrowthProblemInput {
  code: string
  title: string
  /** 怎么办（人话）；没有就是 null */
  how: string | null
}

export interface GrowthInput {
  /** 经营视图这一行是哪天写的（YYYY-MM-DD）。不是今天就是旧的 */
  date: string
  /** 目标标题；这条进度对的是哪个目标 */
  goalTitle: string | null
  /** 目标进度结论的一句话（例如「落后线性节奏 65.7%」） */
  paceReason: string | null
  problems: GrowthProblemInput[]
  opportunities: Array<{ code: string; title: string }>
}

export interface PlanPhaseInput {
  name: string
  /** YYYY-MM-DD */
  startDate: string
  endDate: string
}

export interface PlanInput {
  /** 计划还是草稿时，阶段日期只是「计划里写的日子」，不等于广告真的开了 */
  status: 'draft' | 'approved'
  phases: PlanPhaseInput[]
  /** 计划挂的目标标题；读不到 = null */
  goalTitle: string | null
  /** 这条计划记录最后一次更新是新西兰哪一天（YYYY-MM-DD）；读不到 = null。用来判断「计划写完之后才有广告开始跑」。 */
  recordUpdatedDay: string | null
  /** 该计划所挂目标的最新处方一行。没有处方时不填。 */
  prescriptionLine?: string | null
}

export interface WarMapInput {
  /** 现在（ISO），用来算倒计时和「过期没有」；放进输入是为了测试可重放 */
  now: string
  accounts: AccountInput[]
  audiences: AudienceInput[]
  audienceHistory: AudienceHistoryPoint[]
  adsets: AdsetInput[]
  campaigns: CampaignFrequencyInput[]
  /** 数据日 = ad_daily_insights 里最新的 insight_date；取数时间 = 最新的 fetched_at */
  clocks: { dataDay: string | null; fetchedAt: string | null }
  /** null = 经营视图一行都没有 */
  growth: GrowthInput | null
  /** null = 没有推广计划 */
  plan: PlanInput | null
  /** 实际已经在跑的最早日子（新西兰日期 YYYY-MM-DD）：在用账户里有「系列开着且下面有在投广告组」的那个最早起算日。null = 没有在跑的，或读不到。用来判断「计划记录是不是过时了」。 */
  runningSince: string | null
  /** 每个绑定账户自己的数据日（该账户 ad_daily_insights 里最新的 insight_date）。键是 adAccountId；没有数据 = null。 */
  accountDataDays: Record<string, string | null>
  /** 每个绑定账户最近一次取数时间（ad_daily_insights.fetched_at 最大值）。不带 = 退回用数据日判断。 */
  accountFetchedAt?: Record<string, string | null>
  /** 每个绑定账户在不在投。不带 = 所有在用账户都算在投（老行为）。 */
  accountActivity?: Record<string, AccountActivity>
  /** 素材池里「已批准」的条数；null = 读不到素材池 */
  creativePoolApproved: number | null
  /** 广告线索跟进。不带 = 调用方还没接，清单里不加这张卡。 */
  followup?: FollowupInput
}

// ── 输出（页面直接渲染）────────────────────────────────────────────────

export interface Headline {
  light: Light
  /** 一句大白话，PM 只看这三句 */
  sentence: string
}

export interface CountdownView {
  planStatus: 'draft' | 'approved' | null
  phaseName: string | null
  launchDate: string | null
  targetDate: string | null
  /** 距计划开投日几天；负数 = 已过；null = 没有计划 */
  daysToLaunch: number | null
  daysToTarget: number | null
  /** 实际开投日：仅当计划开投日晚于它时才有值；否则 null */
  actualLaunchDay: string | null
  /** 计划记录是不是过时了（计划写的开投日晚于实际已在跑的日子） */
  planStale: boolean
}

export interface AccountView {
  adAccountId: string
  name: string
  statusCode: number | null
  capturedAt: string | null
  light: Light
  sentence: string
}

export type PoolTrend = 'growing' | 'flat' | 'shrinking' | 'unknown'

export interface PoolRow {
  id: string
  name: string
  adAccountId: string
  accountName: string
  /** null = 判不了（没读到 / −1） */
  sizeLower: number | null
  sizeNote: string
  trend: PoolTrend
  trendNote: string
  /** 设置里有几个广告组把它当受众（账户欠款时不等于真在投） */
  usedByAdsets: number
  /** 这个池子所属的广告账户现在能不能用（账户状态异常=不能用） */
  accountUsable: boolean
  /** 不能用时的一句话原因，例如「欠款停用·不可用」；能用时 null */
  accountNote: string | null
  light: Light
}

/** 一个绑定账户在观众池这一块的小结（每个账户一行） */
export interface AccountPoolSummary {
  adAccountId: string
  name: string
  statusCode: number | null
  usable: boolean
  /** 不可用原因，例如「欠款停用·不可用」；可用时 null */
  note: string | null
  /** 这个账户自己的数据日；null = 没有数据 */
  dataDay: string | null
  /** 这个账户的数据落后今天几天；null = 没有数据日 */
  staleDays: number | null
  /** 这个账户里最大的池子（读得准的才算）；没有 = null */
  biggestPoolName: string | null
  biggestPoolSize: number | null
  /** 这个账户现在没在投：有够新且完整的停投证据；没有新数据是正常的 */
  dormant: boolean
  poolCount: number
  light: Light
}

export interface FrequencyRow {
  campaignId: string
  campaignName: string
  accountName: string
  frequency7d: number | null
  spend7d: number
  light: Light
  note: string
  /** true = 系列频率超红线，但数字混进了已暂停的广告组，在投的组单独的频率读不到，所以不亮红灯 */
  mixedWithStopped?: boolean
}

export interface FollowupGroup {
  label: string
  count: number
}

export interface FollowupInput {
  unreadable: boolean
  groups: FollowupGroup[]
  inWindow: number
  outsideWindow: number
  /** null = 还没有够老的线索，或这一段读不到。 */
  rateWithin24h: number | null
  /**
   * 窗口内那几位里，留资之后 AI 已经发过目录信的人数（只有卫青早报读）。
   * 没读 = 不写；读了但读不到 = null。
   */
  aiCatalogue?: number | null
}

export type ActionSeverity = 'red' | 'yellow' | 'info'
/** pm = 要你本人做 · agent = 系统/我去查 · dev = 开发 */
export type ActionOwner = 'pm' | 'agent' | 'dev'

export interface ActionRow {
  key: string
  severity: ActionSeverity
  what: string
  how: string
  owner: ActionOwner
}

export interface GoalNote {
  title: string
  paceReason: string | null
  /** 只陈述事实：这条进度对的是哪个目标、当前计划挂的是哪个 */
  warning: string
}

export interface WarMapView {
  generatedAt: string
  countdown: CountdownView
  /** note：不算「取数挂了」但值得说一句的事（全停账户没新数据 / 取数正常只是没花钱）；没有就是 null */
  clocks: { dataDay: string | null; fetchedAt: string | null; staleDays: number | null; note: string | null }
  accounts: AccountView[]
  accountSummaries: AccountPoolSummary[]
  pools: { headline: Headline; rows: PoolRow[]; hiddenCount: number; unusableRows: PoolRow[] }
  /** windowLabel：花费和频率对应的真实日期区间（实际读取的窗口往前 7 天），如「10/4–10/10」 */
  frequency: { headline: Headline; rows: FrequencyRow[]; stoppedRows: FrequencyRow[]; windowLabel: string | null }
  adjust: { headline: Headline; actions: ActionRow[] }
  goalNote: GoalNote | null
  /** 计划所挂目标的最新处方一行；没有就是 null */
  prescriptionLine: string | null
  /** 近 7 天广告线索的 24 小时跟进率低于 80%。 */
  budgetHold: boolean
}
