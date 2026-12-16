/**
 * 找人台账 · 断点和每周提议用到的门槛。每个数字写来源；标「候选」的还没验证过。
 * 🔴 平台默认参数，不许为某个客户改；客户差异进配置。
 */

/** 近多少天算「在用」：近 30 天花过钱的组。来源：图纸 §2.3（与成绩单合格块同一个 30 天窗口）。 */
export const LEDGER_WINDOW_DAYS = 30

/** Facebook 对小名单只报 1000（或 -1）当下限，不是真人数。来源：snapshot.ts AUDIENCE_DISPLAY_FLOOR、手册 §三十 第 7 条。 */
export const AUDIENCE_SIZE_UNREADABLE_AT_OR_BELOW = 1000

/** Facebook 名单类型里「上传的客户名单」。来源：Meta Custom Audience subtype 文档（CUSTOM = customer file）。 */
export const UPLOADED_LIST_SUBTYPES: readonly string[] = ['CUSTOM']

/** Facebook 名单类型里「相似人群」。 */
export const LOOKALIKE_SUBTYPE = 'LOOKALIKE'

/** Facebook delivery_status.code = 200 表示能投。来源：entity-settings.ts GraphCustomAudience 注释。 */
export const AUDIENCE_DELIVERABLE_CODE = 200

/**
 * 「按合格线索优化」够格条件（B1）。来源：手册 §四十八，Facebook 官方 Conversion Leads 文档（2026-11-10 读）：
 * 每月 ≥ 200 条线索；目标那一档的转化率 1%–40%；每天至少回报一次。
 */
export const B1_MIN_FIRST_TIER_30D = 200
export const B1_MIN_TIER_RATIO = 0.01
export const B1_MAX_TIER_RATIO = 0.4
/** 「每天回报」用近 7 天没断过来核。来源：手册 §四十八坑 4（停 7 天后就永远补不回）。 */
export const B1_NO_GAP_LOOKBACK_DAYS = 7

/** Facebook 「按合格线索优化」对应的找人目标。来源：core-metric.ts CLICK_DRIVEN_GOALS 里的 QUALITY_LEAD。 */
export const QUALITY_LEAD_GOAL = 'QUALITY_LEAD'

/**
 * 排除名单多久没更新算旧（B6）。**候选，未验证**：付款客人按周出现，
 * 30 天没更新至少漏一个月的付款人。
 */
export const B6_EXCLUSION_STALE_DAYS = 30

/** ME 登记表里算「照合格客人建的种子」的阶梯级别（B4）。来源：client_audience_assets.ladder_stage 定义。 */
export const QUALIFIED_SEED_LADDER_STAGES: readonly string[] = ['converted']

/** 每周提议：合格客人少于几个算「样本不够」。**候选，未验证**。 */
export const WEEKLY_MIN_QUALIFIED_SAMPLE = 3

/** 每周提议：建议试验日预算 = 上周日均花费 × 这个比例。来源：ME 改预算单次不超过 20% 的规矩（CLAUDE.md §8）。 */
export const WEEKLY_TEST_BUDGET_SHARE = 0.2

/** 每周提议：最多几条「本周想试」。来源：图纸 §4（PM 每周只看 1–2 条）。 */
export const WEEKLY_MAX_PROPOSALS = 2

/** Telegram 单条消息上限 4096 字，留余量。 */
export const TELEGRAM_MAX_CHARS = 3900
