/**
 * 撤回一条「自动处理记录」的纯判据（不碰数据库、不碰平台）。
 *
 * PM 2026-12-06 回「允许」：撤回可以把 AI 减掉的预算原样加回去，三个条件缺一不可——
 *   1. 只加回到 AI 减之前那个数，不多一分；
 *   2. 必须 PM 本人点确认卡；
 *   3. AI 减完之后有人动过，就不撤。
 * 这里管第 1、3 条的判据；第 2 条在出卡 / 点卡那一层和内核加钱闸里。
 *
 * 只撤三类：减广告组预算、减系列预算、暂停广告组。
 * 暂停整个系列不在这里撤：重开系列另有「绑定已批计划 + Messenger 草稿系列」两道闸，
 * 走现有的「恢复系列」确认卡，不在这里另开一条更松的路。
 */
import type { RawRunRow, RawStepRow } from './records'

export const UNDOABLE_KEYS = ['ads.cut_unit_budget', 'ads.cut_campaign_budget', 'ads.pause_unit'] as const
export type UndoableKey = (typeof UNDOABLE_KEYS)[number]

/** 撤回本身的内核动作键。 */
export const UNDO_ACTION_KEY = 'ads.undo_auto_action' as const

/** 这些状态的撤回算「已经撤过 / 正在撤」，不许再出一次。 */
export const LIVE_UNDO_STATUSES = ['queued', 'running', 'authorized', 'pending_approval', 'succeeded'] as const

export type UndoPlan =
  | {
    readonly kind: 'budget'
    readonly sourceRunId: string
    readonly sourceKey: 'ads.cut_unit_budget' | 'ads.cut_campaign_budget'
    readonly level: 'adset' | 'campaign'
    readonly entityId: string
    readonly adAccountId: string
    /** AI 改完之后应该还是这个数（分）；不是 = 有人动过。 */
    readonly expectedNowCents: number
    /** 撤回要写回的数（分）= AI 减之前的数。 */
    readonly restoreCents: number
  }
  | {
    readonly kind: 'resume'
    readonly sourceRunId: string
    readonly sourceKey: 'ads.pause_unit'
    readonly level: 'adset'
    readonly entityId: string
    readonly adAccountId: string
    readonly expectedNowStatus: 'PAUSED'
    readonly restoreStatus: 'ACTIVE'
    /**
     * 暂停那会儿这个组的日预算（分；组上没有日预算 = null）。重开前平台上必须还是这个数，
     * 不然暂停期间有人调高了预算，重开会比 AI 暂停之前花得多（复审 2026-12-06）。
     * 只有列表展示时可以是 'unchecked'；申请、批准、执行三处都必须读到真值。
     */
    readonly budgetAtPause: { readonly cents: number | null } | 'unchecked'
  }

export type UndoPlanResult = { ok: true; plan: UndoPlan } | { ok: false; reason: string }

/** 暂停那会儿的日预算：读到了（可能是 null = 组上没日预算）/ 读不到 / 列表展示不读。 */
export type PausedBudgetFact = { readonly cents: number | null } | 'missing' | 'unchecked'

/** 平台上这个对象此刻的样子。读不到就是 null。 */
export interface LiveTarget {
  readonly dailyBudgetCents: number | null
  /** 总预算（分）；按日预算花钱的为 null。 */
  readonly lifetimeBudgetCents: number | null
  readonly status: string | null
}

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function cents(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function isUndoableKey(key: string): key is UndoableKey {
  return UNDOABLE_KEYS.some(k => k === key)
}

function stepOf(steps: readonly RawStepRow[], key: string): RawStepRow | null {
  return steps.find(s => s.step_key === key) ?? null
}

/** 源动作本身有没有毛病：没成功、没写到平台、读回对不上、已经被内核自己撤过。 */
function sourceBlock(run: RawRunRow, steps: readonly RawStepRow[]): string | null {
  if (!isUndoableKey(run.action_key)) {
    return run.action_key === 'ads.pause_campaign'
      ? '暂停整个系列的撤回，请用现有的「恢复系列」确认卡'
      : '这类动作不能在这里撤回'
  }
  if (run.status !== 'succeeded') return '这条没有做成，没有可撤的'
  const apply = stepOf(steps, 'apply')
  if (apply?.status !== 'succeeded' || obj(apply.output).applied === false) return '这条没有真的改到平台上，没有可撤的'
  const readback = obj(stepOf(steps, 'readback')?.verification)
  if (readback.passed !== true) return '这条改完回读没有对上，先人工看一下再说，不自动撤'
  const rollback = stepOf(steps, 'rollback')
  if (rollback && rollback.status !== 'skipped') return '这条已经被系统自己撤过了'
  return null
}

function budgetPlan(run: RawRunRow, apply: Record<string, unknown>, entityId: string, account: string): UndoPlanResult {
  const prior = cents(apply.prior_daily_budget_cents)
  const after = cents(apply.new_daily_budget_cents)
  if (prior === null || after === null) return { ok: false, reason: '读不到改前、改后的预算，不知道该恢复成多少' }
  if (prior <= after) return { ok: false, reason: '这条没有减预算，没有可撤的' }
  const sourceKey = run.action_key === 'ads.cut_unit_budget' ? 'ads.cut_unit_budget' : 'ads.cut_campaign_budget'
  return {
    ok: true,
    plan: {
      kind: 'budget', sourceRunId: run.id, sourceKey,
      level: sourceKey === 'ads.cut_unit_budget' ? 'adset' : 'campaign',
      entityId, adAccountId: account, expectedNowCents: after, restoreCents: prior,
    },
  }
}

/**
 * 从源动作记录算出撤回计划。`liveUndoCount` = 针对这条源动作、已经在撤或撤成的撤回数。
 */
export function planUndo(
  run: RawRunRow,
  steps: readonly RawStepRow[],
  liveUndoCount: number,
  pausedBudget: PausedBudgetFact = 'unchecked',
): UndoPlanResult {
  const block = sourceBlock(run, steps)
  if (block) return { ok: false, reason: block }
  if (liveUndoCount > 0) return { ok: false, reason: '这条已经撤回过，或者撤回正在等确认' }
  const input = obj(run.input)
  const account = str(input.ad_account_id)
  const entityId = run.action_key === 'ads.cut_campaign_budget' ? str(input.campaign_id) : str(input.adset_id)
  if (!account || !entityId) return { ok: false, reason: '读不到广告账户或对象编号，不知道该撤哪一个' }
  const apply = obj(stepOf(steps, 'apply')?.output)
  if (run.action_key !== 'ads.pause_unit') return budgetPlan(run, apply, entityId, account)
  if (apply.prior_effective_status !== 'ACTIVE') return { ok: false, reason: '暂停之前它就不在投，撤回等于不做' }
  if (pausedBudget === 'missing') return { ok: false, reason: '读不到暂停那会儿这个组的日预算，不知道重开会花多少，没有撤' }
  return {
    ok: true,
    plan: {
      kind: 'resume', sourceRunId: run.id, sourceKey: 'ads.pause_unit', level: 'adset',
      entityId, adAccountId: account, expectedNowStatus: 'PAUSED', restoreStatus: 'ACTIVE', budgetAtPause: pausedBudget,
    },
  }
}

/** 条件 3：AI 改完之后有人动过，就不撤。读不到也不撤。 */
export function liveBlock(plan: UndoPlan, live: LiveTarget | null): string | null {
  if (!live) return '平台上这个对象现在读不到，没有撤'
  if (plan.kind === 'budget') {
    if (live.dailyBudgetCents === null) return '平台上现在的日预算读不到，没有撤'
    return live.dailyBudgetCents === plan.expectedNowCents
      ? null
      : '改完之后预算被动过（现在不是当时改成的数），为了不覆盖新的决定，没有撤'
  }
  if (live.status !== plan.expectedNowStatus) return '改完之后状态被动过（现在不是暂停），为了不覆盖新的决定，没有撤'
  // 按总预算花钱的组：快照只记日预算，核不了暂停期间总预算有没有被调高，一律不撤（复审 2026-12-06）。
  if (live.lifetimeBudgetCents !== null) return '这个组按总预算花钱，核不了暂停期间预算有没有被动过，没有撤'
  if (plan.budgetAtPause === 'unchecked') return '没有核对暂停那会儿的日预算，没有撤'
  return live.dailyBudgetCents === plan.budgetAtPause.cents
    ? null
    : '暂停期间这个组的日预算被动过，重开会跟 AI 暂停之前花得不一样，没有撤'
}

/**
 * 撤回动作的内核输入。带上对象编号，冷却期和「外部改动」识别才认得出这是我们自己动的。
 * 卡上给 PM 看的数字也进输入（内核对输入做指纹校验），执行时再跟源记录逐项对一遍。
 */
export function undoInput(plan: UndoPlan, cycleDate: string): Record<string, unknown> {
  return {
    cycle_date: cycleDate,
    ad_account_id: plan.adAccountId,
    source_run_id: plan.sourceRunId,
    ...(plan.level === 'campaign' ? { campaign_id: plan.entityId } : { adset_id: plan.entityId }),
    ...(plan.kind === 'budget'
      ? { expected_now_cents: plan.expectedNowCents, restore_cents: plan.restoreCents }
      : { restore_status: plan.restoreStatus, ...resumeBudgetInput(plan.budgetAtPause) }),
  }
}

/** 撤回暂停：暂停那会儿的日预算也进输入（PM 批的是这一份）；组上没日预算就不带。 */
function resumeBudgetInput(fact: { readonly cents: number | null } | 'unchecked'): Record<string, number> {
  return fact !== 'unchecked' && fact.cents !== null ? { expected_now_cents: fact.cents } : {}
}

/** 执行时：内核输入里写的，跟源记录现在算出来的，是不是同一件事。不是就停。 */
export function inputMatchesPlan(input: Readonly<Record<string, unknown>>, plan: UndoPlan): boolean {
  if (input.source_run_id !== plan.sourceRunId || input.ad_account_id !== plan.adAccountId) return false
  const entity = plan.level === 'campaign' ? input.campaign_id : input.adset_id
  if (entity !== plan.entityId) return false
  if (plan.kind === 'budget') {
    return input.expected_now_cents === plan.expectedNowCents && input.restore_cents === plan.restoreCents
  }
  if (plan.budgetAtPause === 'unchecked') return false
  const budget = plan.budgetAtPause.cents === null ? undefined : plan.budgetAtPause.cents
  return input.restore_status === plan.restoreStatus && input.expected_now_cents === budget
}
