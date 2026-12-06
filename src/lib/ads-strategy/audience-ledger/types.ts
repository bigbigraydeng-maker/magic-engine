/**
 * 广告「找人」台账 · 类型契约（图纸 docs/specs/2026-12-05-ads-audience-ledger-v1.md）。
 *
 * 一条链五样东西：回报信号 → 种子名单 → 相似人群 → 排除名单 → 谁在用。
 * 🔴 平台共享：不许出现客户名、客户编号、客户阶段名、行业判断。客户差异全部来自配置和数据。
 * 🔴 只读：这里的任何东西都不对广告平台写入。
 */

export type LedgerAudienceKind = 'pool' | 'customer_list' | 'lookalike' | 'exclusion'

/** 名单快照一行（每日快照 level='audience' 的最新一行），只取台账要的列。 */
export interface AudienceSnapshotInput {
  id: string
  name: string | null
  /** 'act_…' */
  adAccountId: string
  /** Facebook 给的类型：LOOKALIKE / CUSTOM / ENGAGEMENT / WEBSITE …；读不到为 null */
  subtype: string | null
  /** Facebook 报的人数下限；≤ 1000 或 -1 视为「读不到」 */
  countLower: number | null
  /** 保留天数；0 或 null = 不滚出（客户名单、相似人群） */
  retentionDays: number | null
  /** ISO */
  createdAt: string | null
}

/**
 * 补查到的名单细节（连接层按编号读）。读不到的字段为 null。
 * 名单列表会漏掉一部分相似人群，所以补查也会读「广告组用到、但列表里没有」的编号：
 * 那种名单只有补查这一行，名字 / 类型 / 建立时间也从这里取。
 */
export interface AudienceDetailInput {
  id: string
  name: string | null
  subtype: string | null
  /** 'act_…'；读不到为 null */
  adAccountId: string | null
  /** ISO */
  createdAt: string | null
  retentionDays: number | null
  /** Facebook delivery_status.code：200 = 能投 */
  deliveryCode: number | null
  deliveryDescription: string | null
  /** Facebook time_updated（ISO） */
  updatedAt: string | null
  /** 相似人群的种子编号（lookalike_spec.origin 里 type=custom_audience 的 id）；null = 读不到 */
  seedAudienceIds: string[] | null
  countLower: number | null
}

/** 广告组（每日快照 level='adset' 的最新一行 + 近 30 天花费）。所有广告组都传，台账自己筛。 */
export interface AdsetInput {
  id: string
  name: string | null
  adAccountId: string
  effectiveStatus: string | null
  optimizationGoal: string | null
  destinationType: string | null
  includedAudienceIds: string[]
  excludedAudienceIds: string[]
  advantageAudience: number | null
  /** 近 30 天花费（账户币种，元）；没花为 0 */
  spend30d: number
  /** 近 30 天最后一天有花费的日期 YYYY-MM-DD；没花为 null */
  lastSpendDay: string | null
}

/** ME 名单登记表（client_audience_assets）一行。 */
export interface RegistryInput {
  audienceId: string
  /** page_engaged / viewed / intent / converted … */
  ladderStage: string
  isExclusion: boolean
  retired: boolean
}

export interface SignalTierInput {
  /** 客户配置里报回 Facebook 的阶段名（原样） */
  eventName: string
  /** 近 30 天 ME 写下的这一档回报条数 */
  count30d: number
  /** 最后一条的日期 YYYY-MM-DD（客户时区）；没有为 null */
  lastDay: string | null
}

export interface SignalInput {
  /** live = 真发；dry_run = 试运行；off = 没开或配置不对 */
  mode: 'live' | 'dry_run' | 'off'
  /** 按配置顺序，第一档在前 */
  tiers: SignalTierInput[]
  /** 近 30 天里「每天回报任务」一次都没跑的日子（YYYY-MM-DD，升序）；回报没开时为空 */
  jobMissedDays: string[]
}

export interface LedgerBuildInput {
  clientId: string
  /** 客户时区的今天 YYYY-MM-DD */
  asOfDate: string
  nowMs: number
  /** 这个客户登记的全部广告账户 'act_…' */
  accounts: string[]
  audiences: AudienceSnapshotInput[]
  /** null = 这次没补查（页面只看快照时） */
  details: AudienceDetailInput[] | null
  adsets: AdsetInput[]
  registry: RegistryInput[]
  signals: SignalInput
  /** 快照最近一次抓取时间（ISO）；读不到为 null */
  snapshotCapturedAt: string | null
  /** 读库 / 补查时自己发现看不全的地方（人话），原样进台账页头 */
  notes?: string[]
  /**
   * 广告组清单全不全：partial = 有账户核实不了哪些组是这个客户的、它的组没算进来（见 scope.ts）。
   * 缺省 = complete。partial 时「没有一个组……」这类断点（B1、B3、B7）不判。
   */
  adsetScope?: AdsetScope
  /** 切掉过别家广告组的账户（'act_…'）：名单是整个账户共有的，这些账户里的名单要有证据才算客户的（见 LedgerAudience.ownerUnverified） */
  mixedAccounts?: string[]
}

export type AdsetScope = 'complete' | 'partial'

export interface LedgerAdsetRef {
  id: string
  name: string | null
}

export interface LedgerAudience {
  id: string
  name: string | null
  adAccountId: string
  kind: LedgerAudienceKind
  subtype: string | null
  /** null = 读不到（Facebook 报 ≤1000、-1 或不给）。绝不写 0。 */
  size: number | null
  /** true 能投 / false 不能投 / null 读不到 */
  deliverable: boolean | null
  /** 不能投时 Facebook 给的原因；其余 null */
  deliveryNote: string | null
  /** 建了多少天；读不到为 null */
  ageDays: number | null
  /** 保留天数；null = 不滚出 */
  retentionDays: number | null
  /** Facebook 记的最近更新（ISO）；读不到为 null */
  updatedAt: string | null
  /** 最近更新距今几天（向下取整）；读不到为 null */
  updatedDaysAgo: number | null
  /** 相似人群的种子编号；不是相似人群为 []；读不到为 null */
  seedIds: string[] | null
  /** 近 30 天花过钱或现在开着的广告组里，包含它的 */
  includedBy: LedgerAdsetRef[]
  /** 同上，排除它的 */
  excludedBy: LedgerAdsetRef[]
  registered: boolean
  registryStage: string | null
  registryExclusion: boolean
  /**
   * 所在账户里混着别家的广告组，又没有证据说明这份名单是这个客户的
   * （客户自己的组包含 / 排除过、ME 登记过、相似人群的种子是这样的名单）→ true。
   * 台账照列；B3 不判它，也不给模型（子牙第二轮：别家的相似人群不能被点名「没人用」、更不能被提议去用）。
   */
  ownerUnverified: boolean
}

export interface LedgerAdset {
  id: string
  name: string | null
  adAccountId: string
  spend30d: number
  lastSpendDay: string | null
  /** effective_status === 'ACTIVE' */
  active: boolean
  optimizationGoal: string | null
  /** 找人目标的人话（表单数量最多 / 合格线索最多 …） */
  findGoal: string
  destinationType: string | null
  includedAudienceIds: string[]
  excludedAudienceIds: string[]
  advantageAudience: number | null
}

export interface AudienceLedger {
  clientId: string
  asOfDate: string
  accounts: string[]
  /** 近 30 天有广告组花过钱的账户 */
  spendingAccounts: string[]
  audiences: LedgerAudience[]
  /** 只放近 30 天花过钱、或现在开着的组；按近 30 天花费从高到低 */
  adsets: LedgerAdset[]
  signals: SignalInput
  registryCount: number
  detailsStatus: 'ok' | 'not_fetched'
  snapshotCapturedAt: string | null
  /** 台账自己承认看不全的地方（人话） */
  caveats: string[]
  /** 广告组清单全不全（见 LedgerBuildInput.adsetScope） */
  adsetScope: AdsetScope
}

export type BreakpointCode = 'B1' | 'B2' | 'B3' | 'B4' | 'B5' | 'B6' | 'B7' | 'B8'

export interface Breakpoint {
  code: BreakpointCode
  /** 一句人话 */
  title: string
  /** 细节：命中了哪些、为什么（人话） */
  detail: string
  /**
   * 出处：指回台账哪几行。名单编号 / 广告组编号原样；回报写 `signal:<档名>`；
   * 整体性的写 `ledger:registry` / `ledger:accounts`。
   */
  refs: string[]
}
