/**
 * 受限自治信封（spec `docs/specs/2026-09-24-ads-goal-driven-autonomous-impact-loop-v1.md` §3 G5）。
 *
 * PM 2026-09-24 把广告支柱从「逐次审批」改成「AI 在信封内自主执行、PM 只做日检」。
 * 这个文件是那个「信封」的**唯一判据**，纯函数、无 I/O，被三处共用：
 *   1. 提交前预检（孔明）—— 不在信封内就根本不提交，避免制造一条注定被拒的 run
 *   2. 授权层 `authorize.ts` ⑥b —— 纵深防御，用授权那一刻的真实快照重算
 *   3. 执行层 `gateway.ts` —— 碰 provider 之前用 `kernel_pre` 快照再算一次
 *
 * 🔴 **事实一律服务端自己读，绝不接受提交方传进来的数字。**
 *    提交方只说「我想把这个单位的日预算从 X 改成 Y」；X 是多少、账户合计多少、
 *    距上次改动几小时、在不在学习期、在不在实验里——全部由 `EnvelopeFacts` 从
 *    `ad_entity_snapshots` / `ad_strategy_configs` 读出来。让提交方报自己的约束
 *    等于没有约束。
 *
 * 🔴 **任何一项读不到（null）一律拒绝，不给默认值。**
 *    「读不到日预算上限」和「上限很宽」在代码里必须长得不一样，否则一次读失败
 *    就等于一次静默放行。同 `§14 M4`「缺行按锁定处理」。
 */

import type { ActionKey, AutonomyEnvelope, TriggeredBy } from './types'

/**
 * 这次动作对花费的性质。不同性质走不同判据——把暂停也套上「变动不超过 20%」
 * 会让暂停永远过不了闸（暂停等于降到 0，变动率 100%），而暂停恰恰是 PM 明确
 * 授权可以自动做的「收」类动作。
 */
export type EnvelopeChangeKind =
  /** 改某个单位的日预算（加或减）。走变动比例 + 日上限。 */
  | 'budget_change'
  /** 暂停 / 关停。只会让花费变少，不走变动比例。 */
  | 'pause'
  /** 新增会花钱的东西（加广告组）。不走变动比例，但必须过日上限。 */
  | 'new_spend'
  /** 只换素材，不碰钱。 */
  | 'creative_only'

/** 提交方说的「要做什么」——只有意图，没有事实。 */
export interface EnvelopeRequest {
  kind: EnvelopeChangeKind
  /**
   * 这个单位改动后的日预算（分）。
   * `pause` 传 0；`creative_only` 传改动前的值（等于不变）；`new_spend` 传新单位的日预算。
   */
  afterCents: number
}

/** 服务端读出来的事实。每一项 null 都表示「读不到」，不是「没有」。 */
export interface EnvelopeFacts {
  /** 这个单位改动前的日预算（分）。新增单位传 0。 */
  beforeCents: number | null
  /** 改动前，这个账户全部预算单位的日预算合计（分）。 */
  accountDailyTotalBeforeCents: number | null
  /** 改动前，客户所有 Meta 广告账户的日预算合计（分）；上调预算时必须读到。 */
  clientDailyTotalBeforeCents: number | null
  /** 客户配置的日预算上限（分）。null = 没设 → 拒绝。 */
  dailyCapCents: number | null
  /** 客户所有广告账户共用的日预算上限（分）；上调预算时必须读到。 */
  clientDailyCapCents: number | null
  /** 距这个单位上一次**真实**设置变化过了多少小时（按快照算，含人工改动，§14 K12）。 */
  hoursSinceLastChange: number | null
  /**
   * 学习期这条判据对这次动作**适不适用**。
   *
   * 🔴 新建一条还不存在的广告组时，没有任何东西在学习——这时判据不适用，
   *    跟「读不到学习期状态」必须分开。混在一起的话，新建类动作会因为
   *    「读不到 → 当作在学习期」而永远被拒，等于这个动作从来没上线过。
   */
  learningPhaseApplicable: boolean
  /** Meta 学习期状态原文。适用时：非 null 且不是「已退出学习期」一律当作在学习期。 */
  learningStage: string | null
  /** 这个单位当前所在的 Meta 实验个数。 */
  adStudyCount: number
  /** 这个动作的 capability 有没有注册撤回处理函数。 */
  hasRollbackHandler: boolean
  /**
   * 客户的广告「框」今天生效、而且明写「框里的事 AI 可以自己做」（框那一行 mode = auto_approve）。
   * 由域层解析器在服务端读库得出，提交方报不了。读不到 / 没配 / 只是要审批 = false 或缺省 = 原行为。
   */
  clientFrameAiActs?: boolean
  /**
   * 停完这个组，同一个广告账户里还剩几个在投的广告组（不算它自己）。只在客户框暂停时读：
   * 授权时按每个组最新一行快照数，碰平台之前按刚抓的那一整份 kernel_pre 快照数。null = 读不到。
   */
  otherDeliveringAdsetsInAccount?: number | null
}

export interface EnvelopeVerdict {
  within: boolean
  /** 不在信封内的原因（人话，进 deny 记录和 PM 待办）。在信封内时为空数组。 */
  reasons: string[]
}

/**
 * Meta 的学习期状态值里，只有这两个表示**已经出了**学习期。
 * 其余任何值（含读不到）都当作还在学习期——宁可不动，不要在学习期里瞎调。
 */
const LEARNING_DONE = new Set(['SUCCESS', 'FAIL'])

function inLearningPhase(stage: string | null): boolean {
  if (stage === null) return true // 读不到 → 当作在学习期
  return !LEARNING_DONE.has(stage.toUpperCase())
}

/**
 * 这次具体的动作在不在信封内。纯函数。
 *
 * 顺序刻意从「读不到」开始：先把事实不全的情况全部拒掉，再谈数值判断。
 * 这样任何一条读失败都不可能走到「数值看起来没超」的分支。
 */
export function isWithinEnvelope(
  request: EnvelopeRequest,
  facts: EnvelopeFacts,
  envelope: AutonomyEnvelope,
): EnvelopeVerdict {
  const reasons: string[] = []

  // ── 先拒「读不到」──────────────────────────────────────────────────────
  if (facts.beforeCents === null) reasons.push('读不到这个单位改动前的日预算')
  if (facts.accountDailyTotalBeforeCents === null) reasons.push('读不到这个账户当前的日预算合计')
  if (facts.hoursSinceLastChange === null) reasons.push('读不到这个单位上次设置变动的时间')
  if (envelope.respectDailyCapCents && facts.dailyCapCents === null) {
    reasons.push('这个客户还没设日预算上限，没有上限就不自动动钱')
  }
  const isIncreasing = facts.beforeCents !== null && request.afterCents > facts.beforeCents
  if (envelope.respectDailyCapCents && isIncreasing && facts.clientDailyTotalBeforeCents === null) {
    reasons.push('读不到客户所有广告账户的日预算合计')
  }
  if (envelope.respectDailyCapCents && isIncreasing && facts.clientDailyCapCents === null) {
    reasons.push('读不到客户所有广告账户共用的日预算上限')
  }

  // ── 再拒「明确不该动」──────────────────────────────────────────────────
  if (envelope.requiresRollbackHandler && !facts.hasRollbackHandler) {
    reasons.push('这个动作没有注册撤回处理函数，撤不回来的事不自动做')
  }
  if (envelope.excludeAdStudies && facts.adStudyCount > 0) {
    reasons.push(`这个单位正在 ${facts.adStudyCount} 个 Meta 对比测试里，测试期间不动它`)
  }
  if (envelope.excludeLearningPhase && facts.learningPhaseApplicable && inLearningPhase(facts.learningStage)) {
    reasons.push(
      facts.learningStage === null
        ? '读不到学习期状态，按还在学习期处理，不动它'
        : `这个单位还在 Meta 学习期（${facts.learningStage}），动了要重新学 7 天`,
    )
  }
  if (facts.hoursSinceLastChange !== null && facts.hoursSinceLastChange < envelope.minHoursSinceLastChange) {
    reasons.push(
      `距上次设置变动只过了 ${Math.floor(facts.hoursSinceLastChange)} 小时，` +
        `不足 ${envelope.minHoursSinceLastChange} 小时（反复改会一直重置学习期）`,
    )
  }

  if (reasons.length > 0) return { within: false, reasons }

  // 到这里 beforeCents / accountDailyTotalBeforeCents 必然非 null（上面已拒）。
  const before = facts.beforeCents as number
  const accountBefore = facts.accountDailyTotalBeforeCents as number
  const after = request.afterCents

  if (!Number.isFinite(after) || after < 0) {
    return { within: false, reasons: [`改动后的日预算不是一个有效金额（${String(after)}）`] }
  }

  // ── 变动比例：只管「改预算」这一类 ───────────────────────────────────────
  if (request.kind === 'budget_change') {
    if (before <= 0) {
      return { within: false, reasons: ['改动前的日预算是 0 或读成了 0，算不出变动比例，不自动改'] }
    }
    const ratio = Math.abs(after - before) / before
    if (ratio > envelope.maxBudgetDeltaRatio) {
      reasons.push(
        `一次改动 ${Math.round(ratio * 100)}%，超过信封允许的 ` +
          `${Math.round(envelope.maxBudgetDeltaRatio * 100)}%`,
      )
    }
  }

  // ── 日上限：PM 2026-09-24 拍板的三档 ────────────────────────────────────
  //   ① 改完 ≤ 上限                → 放行（本来就在规则内）
  //   ② 上限 < 改完 ≤ 上限×(1+缓冲) → 放行（缓冲区，真投手也会留几个百分点应对波动）
  //   ③ 改完 > 上限×(1+缓冲)       → 拒绝**加**类，同时**放行**减类
  //                                （账户已远超上限 → 让 AI 立刻自动往下降）
  //
  //   🔴 「减」的判据是 accountAfter < accountBefore，不是 request.kind：
  //     一个改预算动作既可能把这个单位加钱、也可能把它减钱；决定的是**账户**
  //     的总方向。信封在这一刻只放行「让账户往下走」的动作。
  //   🔴 暂停 / 换素材从来只会让花费变少或不变 → 一直放行，不进这段判据。
  //   🔴 new_spend 一律会让账户变多 → 走加类通道，超过缓冲上限就拒。
  const OVERSHOOT_TOLERANCE = 0.2
  if (envelope.respectDailyCapCents && request.kind !== 'pause' && request.kind !== 'creative_only') {
    const cap = facts.dailyCapCents as number
    const accountAfter = accountBefore - before + after
    const capWithBuffer = cap * (1 + OVERSHOOT_TOLERANCE)
    const isReducing = accountAfter < accountBefore
    if (accountAfter > capWithBuffer && !isReducing) {
      reasons.push(
        `改完账户当日预算合计 ${accountAfter} 分，超过上限 ${cap} 分的 ${Math.round(OVERSHOOT_TOLERANCE * 100)}% 缓冲` +
          `（${Math.floor(capWithBuffer)} 分）`,
      )
    }
  }

  // 上调预算前，还要把这次变动加到客户所有广告账户的预算总和里。
  // 这里按客户总上限硬拦（不套单账户信封的 20% 波动余量），避免多个账户
  // 各自未超上限、合计却越过客户总预算。完整的跨账户事实由 Ads resolver 提供。
  if (envelope.respectDailyCapCents && isIncreasing) {
    const clientBefore = facts.clientDailyTotalBeforeCents as number
    const clientCap = facts.clientDailyCapCents as number
    const clientAfter = clientBefore - (facts.beforeCents as number) + after
    if (!Number.isSafeInteger(clientBefore) || !Number.isSafeInteger(clientCap) || clientBefore < 0 || clientCap <= 0) {
      reasons.push('客户跨账户预算合计或总上限不是有效金额')
    } else if (clientAfter > clientCap) {
      reasons.push(`加完后客户所有广告账户日预算合计 ${clientAfter} 分，超过客户总上限 ${clientCap} 分`)
    }
  }

  return { within: reasons.length === 0, reasons }
}

// ── 人按的「收」类动作：另一套信封 ─────────────────────────────────────────

/**
 * 🔴 **人按的紧急止损专用信封 —— 跟 `AutonomyEnvelope` 是两种不同的东西，不是它的降级版。**
 *
 * ## 为什么必须另立一套（生产数据证明，不是偏好）
 *
 * `isWithinEnvelope` 在 kind 分流**之前**有 7 条拒绝条件，全部是为「防 AI 反复折腾」设计的。
 * 用它去拦**人按的刹车**，2026-09-27 实测的后果是刹车 100% 拧不动：
 *
 * | 客户 | 广告组 | `learning_stage` 为 NULL | 预算挂在系列上（CBO） |
 * |---|---|---|---|
 * | CTS Tours NZ | 36 | **36** | 20 |
 * | New Asian Logistics | 10 | **10** | 10 |
 *
 * · 46 个广告组的 `learning_stage` **全部是 NULL** → `inLearningPhase(null) === true`
 *   → 第 ⑦ 条「读不到学习期状态，按还在学习期处理」拒掉**每一个**
 * · CBO 广告组没有自己的日预算 → `beforeCents === null` → 第 ① 条拒
 *   （按账户级统计更狠：NAL 126/126 全 CBO、CTS 269/514）
 * · CTS 还在跑留资表单 A/B → 第 ⑥ 条 `excludeAdStudies` 再拒一层
 *
 * ## 判据差异的实质
 *
 * 那些条件防的是「AI 反复折腾学习期、把预算越调越离谱」。
 * **人按紧急停车是为了少花钱** —— 学习期和 72h 冷却保护的是**学习进度**，不是**钱**。
 * 把两件不同的事塞进同一个判据，结果就是上面那张表。
 *
 * ## 类型层面为什么不能「把字段改成 false」
 *
 * `AutonomyEnvelope` 的 `respectDailyCapCents` / `excludeLearningPhase` / `excludeAdStudies` /
 * `requiresRollbackHandler` 四项的类型是**字面量 `true`**（见 `types.ts`），
 * 所以「拿 AI 信封把字段置 false」**编译期就不成立** —— 这是好事：
 * 它保证 `AutonomyEnvelope` 永远是那套严格的 AI 信封，想放宽只能显式另立一套（就是这里）。
 *
 * ## 人工止损判据
 *
 * 1. **撤回处理函数存在** —— 在本函数里查（`facts.hasRollbackHandler`）
 * 2. **归属校验通过** —— 由 `authorize.ts` 的客户/目标归属段落 + 路由层
 *    `assertCampaignOwnedByClient` 保证，**不在这里重复**
 * 3. **实体存在** —— 由 `envelope-facts.ts` 保证：读不到实体它返回 `unavailable`，
 *    调用方在进本函数**之前**就已经 deny 了
 * 4. **动作真的只收不放** —— 暂停必须是 pause/0；减预算必须有有效原预算，
 *    且目标不大于它。不能仅凭 ActionKey 的名字认定这是止损。
 *
 * 🔴 第 2、3 条不在本函数里不等于没做。改这里之前先确认那两处还在，
 *    别因为「这里只剩一条」就以为人工路径没有归属校验。
 */
export interface HumanStopEnvelope {
  /** 判别标记 —— 让「拿错信封」在类型层就露出来，不是靠字段长得像。 */
  readonly kind: 'human_stop'
  /** 撤不回来的事，人按也不做；收缩方向另按动作及真实金额检查。 */
  readonly requiresRollbackHandler: true
}

export const HUMAN_STOP_ENVELOPE: HumanStopEnvelope = {
  kind: 'human_stop',
  requiresRollbackHandler: true,
}

/**
 * 🔴 **能走人工信封的 ActionKey —— 穷举白名单，不是黑名单。**
 *
 * 为什么必须白名单：以后新增 ActionKey 时，
 * · 黑名单会让新 key **默认落进人工信封（默认放宽）**
 * · 白名单会让新 key **默认走 AI 信封（默认收紧）**
 *
 * 同 `boundaries.ts` 那句「穷举白名单而不是黑名单否定」。这个仓库反复踩过「默认放宽」。
 *
 * 🔴 **只收类**（只会让花费变少）。放类 / 建类（`scale_unit_budget` /
 *    `add_retargeting_adset` / `swap_creative` / `create_reel_ad` 等）即使人触发也走 AI 信封 ——
 *    人手动加预算没有「只会变少」这个安全性。
 */
export const HUMAN_STOP_ACTION_KEYS: readonly ActionKey[] = [
  'ads.pause_unit',
  'ads.pause_campaign',
  'ads.cut_unit_budget',
  'ads.cut_campaign_budget',
]

/** 人按的收类动作在不在人工信封内。纯函数。 */
export function isWithinHumanStopEnvelope(
  actionKey: string,
  request: EnvelopeRequest,
  facts: EnvelopeFacts,
): EnvelopeVerdict {
  const reasons: string[] = []
  if (!facts.hasRollbackHandler) {
    reasons.push('这个动作没有注册撤回处理函数，撤不回来的事就算是人按的也不做')
  }
  if (actionKey === 'ads.pause_unit' || actionKey === 'ads.pause_campaign') {
    if (request.kind !== 'pause' || request.afterCents !== 0) {
      reasons.push('人工暂停必须是暂停请求，不能夹带预算变更')
    }
  } else if (actionKey === 'ads.cut_unit_budget' || actionKey === 'ads.cut_campaign_budget') {
    if (request.kind !== 'budget_change') reasons.push('人工减预算必须是预算变更请求')
    const before = facts.beforeCents
    const after = request.afterCents
    if (typeof before !== 'number' || !Number.isFinite(before) || before < 0) {
      reasons.push('读不到有效的原日预算，无法确认这次只会减预算')
    }
    if (!Number.isFinite(after) || after < 0) {
      reasons.push('目标日预算不是有效金额')
    } else if (typeof before === 'number' && after > before) {
      reasons.push('目标日预算高于当前预算，不能以人工止损名义加预算')
    }
  } else {
    reasons.push('这个动作不属于人工止损')
  }
  return { within: reasons.length === 0, reasons }
}

/**
 * PM 本人批的加钱类动作用的信封（第 3 刀 3a §2.3）。纯函数。
 *
 * 跟 AI 自治信封**只差一条**：学习期「读不到」不再当作在学习期（PM 知情批准；CTS/NAL
 * 广告组的学习期状态 09-27 实测全是空，照 AI 信封判，PM 批的加预算会全部死在执行前）。
 * 读到了、明确还在学习期 → 照样拒；±20%、日上限、72 小时、实验、撤回处理一条不放。
 *
 * 🔴 选不选这套信封不看可自报的 `triggered_by`，看放行是不是 PM 名单里的人签的
 *    （`spend-approval.ts` 的 `signedBySpendApprover`，由调用方从决策表读出来传进来）。
 */
export function isWithinPmScaleEnvelope(
  request: EnvelopeRequest,
  facts: EnvelopeFacts,
  envelope: AutonomyEnvelope,
): EnvelopeVerdict {
  const relaxed: EnvelopeFacts = facts.learningStage === null ? { ...facts, learningPhaseApplicable: false } : facts
  return isWithinEnvelope(request, relaxed, envelope)
}

/**
 * 客户框放行时 AI 可以自己做的动作：只有让一个广告组花得更少的两种（暂停、减日预算）。
 * 加钱、挪钱、整个系列的动作、换素材都不在这里，照旧走严格的 AI 信封或人批。
 */
export const CLIENT_FRAME_SPEND_DOWN_ACTION_KEYS: readonly ActionKey[] = ['ads.pause_unit', 'ads.cut_unit_budget']

/** 这次请求确实只会让这个单位花得更少：暂停到 0，或者日预算往下改。读不到原预算 = 不算。 */
function onlySpendsLess(request: EnvelopeRequest, facts: EnvelopeFacts): boolean {
  if (request.kind === 'pause') return request.afterCents === 0
  if (request.kind !== 'budget_change') return false
  const before = facts.beforeCents
  return before !== null && Number.isSafeInteger(request.afterCents) && request.afterCents >= 0 && request.afterCents < before
}

/**
 * 客户框里 AI 自己做「收」类动作用的信封（PM 2026-12-04「给框」、12-06 逐条定框、12-08「开工」）。纯函数。
 *
 * 跟 AI 自治信封比，放宽一条、多拦一条：
 *   · 放宽：学习期「读不到」不再当作在学习期，跟 PM 批加钱那套同一个放法——老版快照里广告组的学习期
 *     状态常年读不到，照 AI 信封判，框里的暂停 / 减钱会全部被拒，框等于没给。
 *     读到了、明确还在学习期 → 照样拒；±20%、日上限、72 小时、实验、撤回处理一条不放。
 *   · 多拦：暂停时，停完同一个账户里必须还有别的组在投（框里不许把广告全关掉）；读不到也拦。
 *     主脑挑的时候也查，但那边看的是旧快照、也管不到同一天第二轮，这里在碰平台之前按刚抓的快照再查一次。
 * 只接受「只会让花费变少」的请求；夹带加钱的一律退回严格信封判。
 */
export function isWithinClientFrameEnvelope(
  request: EnvelopeRequest,
  facts: EnvelopeFacts,
  envelope: AutonomyEnvelope,
): EnvelopeVerdict {
  if (!onlySpendsLess(request, facts)) return isWithinEnvelope(request, facts, envelope)
  const verdict = isWithinPmScaleEnvelope(request, facts, envelope)
  if (request.kind !== 'pause') return verdict
  const others = facts.otherDeliveringAdsetsInAccount
  if (typeof others === 'number' && Number.isSafeInteger(others) && others >= 1) return verdict
  const why = typeof others === 'number'
    ? '停完这个账户就没有在投的广告组了，框里不许把广告全关掉'
    : '读不到这个账户还有没有别的组在投，不敢停（框里不许把广告全关掉）'
  return { within: false, reasons: [...verdict.reasons, why] }
}

/**
 * 这一次该用哪套信封判。`'human_stop'` = 人按的收类动作；`'pm_scale'` = PM 本人批的加钱类；
 * `'client_frame'` = 客户框放行、AI 自己做的收类动作。
 */
export type EnvelopeChoice = 'human_stop' | 'ads_autonomy' | 'pm_scale' | 'client_frame'

/**
 * 分派：人按的收类动作走人工信封，其余一律走 AI 自治信封。
 *
 * 🔴 **两条必须同时成立**，缺一条就走 AI 信封：
 *   1. `triggeredBy === 'human'` —— 调用方必须从**服务端授权上下文**取，
 *      **不许从请求体读**（body 里给 triggeredBy 等于让调用方自报身份，
 *      同 spec §6.4 对解除接口 `actor` 的要求）。本函数只是纯判定，
 *      「这个值从哪来」由调用方保证 —— `authorize.ts` 传的是 `run.triggered_by`，
 *      那一列在提交时由 Kernel 自己写，不经请求体。
 *   2. `actionKey` 在 `HUMAN_STOP_ACTION_KEYS` 白名单里。
 *
 * 返回值带上 `envelopeUsed`，让调用方能把「走了哪套」写进 deny 理由与回执 ——
 * 否则排查时分不清「人工信封拒了」和「AI 信封拒了」，两者该做的处置完全不同。
 */
export function selectEnvelopeVerdict(args: {
  /** 从 `action_runs.triggered_by` 来 —— 那一列的类型**就是** `TriggeredBy`，所以这里收紧。 */
  readonly triggeredBy: TriggeredBy
  /**
   * 🔴 这里**如实用 `string`，不是 `ActionKey`** —— 不是偷懒，是实况：
   *    `action_runs.action_key` 那一列的类型是 `string`（`types.ts:380`），值从数据库来。
   *    硬标成 `ActionKey` 会逼调用点加一个类型强转，那等于把想要的检查亲手关掉。
   *    **不对称是对的**：进来的值如实是 `string`，而下面那张白名单是我自己写的代码、
   *    必须是 `readonly ActionKey[]`（拼错一个字符就编译不过）。
   */
  readonly actionKey: string
  readonly request: EnvelopeRequest
  readonly facts: EnvelopeFacts
  readonly envelope: AutonomyEnvelope
  /**
   * 放行是不是 PM 本人签的加钱类动作（调用方从决策表读出、经 `signedBySpendApprover` 判定）。
   * 缺省 = 否 = 原行为。
   */
  readonly pmApprovedSpendIncrease?: boolean
}): EnvelopeVerdict & { readonly envelopeUsed: EnvelopeChoice } {
  const human =
    args.triggeredBy === 'human' &&
    // 用 some 逐个比而不是 includes：白名单是 readonly ActionKey[]、进来的是 string，
    // includes 会要求两边同型 → 逼出一个类型强转。some 里的 === 不需要。
    HUMAN_STOP_ACTION_KEYS.some((key) => key === args.actionKey)

  if (human) {
    return { ...isWithinHumanStopEnvelope(args.actionKey, args.request, args.facts), envelopeUsed: 'human_stop' }
  }
  if (args.pmApprovedSpendIncrease === true) {
    return { ...isWithinPmScaleEnvelope(args.request, args.facts, args.envelope), envelopeUsed: 'pm_scale' }
  }
  // 🔴 三条同时成立才走客户框信封，缺一条照旧走严格的 AI 信封：
  //   1. 提交方是 AI（agent）——人按的走上面人工那套，信号 / 定时触发的不借这道口子；
  //   2. 动作是暂停 / 减一个广告组的日预算；
  //   3. 框放行这一项是解析器在服务端读库得出的（`facts.clientFrameAiActs`），提交方改不了。
  //   请求夹带加钱时，`isWithinClientFrameEnvelope` 自己退回严格判据。
  const frame =
    args.triggeredBy === 'agent' &&
    args.facts.clientFrameAiActs === true &&
    CLIENT_FRAME_SPEND_DOWN_ACTION_KEYS.some((key) => key === args.actionKey)
  if (frame) {
    return { ...isWithinClientFrameEnvelope(args.request, args.facts, args.envelope), envelopeUsed: 'client_frame' }
  }
  return {
    ...isWithinEnvelope(args.request, args.facts, args.envelope),
    envelopeUsed: 'ads_autonomy',
  }
}
