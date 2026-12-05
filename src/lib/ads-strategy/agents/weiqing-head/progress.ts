/**
 * 卫青 · 主脑：把读到的原始数算成「目标进度」那一段。纯函数，全部由程序算，模型不碰数。
 *
 * 🔴 读不到 / 算不出的一律 ok:false + 原因，不写 0。
 * 🔴 合格客人有滞后：第一次跟进不满观察期的单独计「还在观察期」，不算成没成。
 */
import { computeGoalPace } from '../../goal-pace'
import { withThinSampleGuard } from '../../portfolio/goal-context'
import type { QualifiedBlock } from '../../portfolio/qualified-leads'
import type {
  CostPerQualified,
  GoalCard,
  HeadProgress,
  HistoryReference,
  Measured,
  QualifiedProgress,
  ResultsProgress,
  SpendProgress,
} from './types'

const DAY_MS = 86_400_000

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** b - a 的整天数 */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
}

/** 每天的广告花费（所有账户合计，账户币种）。from/to 是这份数据覆盖的日期范围（含首尾）。 */
export interface SpendFacts {
  from: string
  to: string
  byDay: Record<string, number>
}

export interface ProgressInput {
  today: string
  dataThrough: string
  goal: Measured<GoalCard>
  /** 目标期内（截到数据截止日）的结果数，口径同目标卡页面 */
  resultsActual: Measured<number>
  spend: Measured<SpendFacts>
  currency: Measured<string>
  /** 巡察那一行的合格客人块；巡察读不到时是那句原因 */
  qualified: Measured<QualifiedBlock>
  patrolDate: string | null
  patrolNote: string | null
  targetCostPerQualified: number | null
  history: HistoryReference | null
}

const fail = <T>(reason: string): Measured<T> => ({ ok: false, reason })

const mmdd = (iso: string) => iso.slice(5)

/** 广告数据截止日还在目标期开始之前：说清是今天才开始，还是数据还没跟上。 */
export function beforeGoalStartReason(periodStart: string, dataThrough: string, today: string): string {
  if (periodStart >= today) return '目标期今天才开始，还没有一天的广告数据'
  return `目标期 ${mmdd(periodStart)} 才开始，广告数据只到 ${mmdd(dataThrough)}，还没有目标期里的数`
}

function sumSpend(spend: SpendFacts, from: string, to: string): { total: number; days: number } {
  let total = 0
  let days = 0
  for (const [day, v] of Object.entries(spend.byDay)) {
    if (day < from || day > to) continue
    total += v
    days += 1
  }
  return { total: Math.round(total * 100) / 100, days }
}

function goalDays(goal: GoalCard, today: string): { dayIndex: number; totalDays: number } {
  const totalDays = dayDiff(goal.periodStart, goal.periodEnd) + 1
  const dayIndex = Math.min(totalDays, Math.max(1, dayDiff(goal.periodStart, today) + 1))
  return { dayIndex, totalDays }
}

function resultsProgress(input: ProgressInput, goal: GoalCard): Measured<ResultsProgress> {
  if (input.dataThrough < goal.periodStart) return fail(beforeGoalStartReason(goal.periodStart, input.dataThrough, input.today))
  if (!input.resultsActual.ok) return fail(input.resultsActual.reason)
  const end = input.dataThrough < goal.periodEnd ? input.dataThrough : goal.periodEnd
  const dataDays = input.spend.ok ? sumSpend(input.spend.value, goal.periodStart, end).days : 0
  const raw = computeGoalPace({
    targetValue: goal.target,
    baselineValue: goal.baseline,
    periodStart: goal.periodStart,
    periodEnd: goal.periodEnd,
    today: input.today,
    actualToDate: input.resultsActual.value,
    dailyCapCents: null,
    medianCostPerResultCents7d: null,
    dataThrough: input.dataThrough,
  })
  const pace = withThinSampleGuard(raw, null, input.spend.ok ? dataDays : null)
  return {
    ok: true,
    value: {
      actual: input.resultsActual.value,
      expected: pace.expectedToDate === null ? null : Math.round(pace.expectedToDate),
      verdict: pace.verdict,
      reason: pace.reason,
      dataDays,
    },
  }
}

function spendProgress(input: ProgressInput, goal: GoalCard): Measured<SpendProgress> {
  if (!input.spend.ok) return fail(input.spend.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  // 广告数据还没进目标期：花了多少是不知道，不是 0。
  if (input.dataThrough < goal.periodStart) return fail('目标期里还没有广告数据')
  const currency = input.currency.value
  const end = input.dataThrough < goal.periodEnd ? input.dataThrough : goal.periodEnd
  const elapsed = Math.max(0, dayDiff(goal.periodStart, end) + 1)
  const totalDays = dayDiff(goal.periodStart, goal.periodEnd) + 1
  const pctTime = Math.round((elapsed / totalDays) * 100)
  const toDate = sumSpend(input.spend.value, goal.periodStart, end).total
  const mismatch = goal.budget !== null && goal.budgetCurrency !== null && goal.budgetCurrency.toUpperCase() !== currency.toUpperCase()
  const currencyNote = mismatch ? `目标卡写的是 ${goal.budgetCurrency}，广告账户是 ${currency}，不比` : null
  const pctSpent = goal.budget !== null && goal.budget > 0 && !mismatch ? Math.round((toDate / goal.budget) * 100) : null
  return { ok: true, value: { toDate, currency, budget: goal.budget, pctSpent, pctTime, currencyNote } }
}

export function qualifiedProgress(q: Measured<QualifiedBlock>): Measured<QualifiedProgress> {
  if (!q.ok) return fail(q.reason)
  const block = q.value
  if (!block.configured) return fail('这家客户还没设哪些阶段算合格客人')
  const sum = (pick: (r: QualifiedBlock['rows'][number]) => number) => block.rows.reduce((a, r) => a + pick(r), 0)
  return {
    ok: true,
    value: {
      windowStart: block.window.start,
      windowEnd: block.window.end,
      observeDays: block.observeDays,
      adLeads: sum(r => r.leads),
      qualified: sum(r => r.qualified.total),
      observing: sum(r => r.observing),
      noFollowup: sum(r => r.noFollowup),
      unattributed: block.unattributedQualified,
    },
  }
}

function costPerQualified(input: ProgressInput, q: Measured<QualifiedProgress>): Measured<CostPerQualified> {
  if (!q.ok) return fail(q.reason)
  if (!input.spend.ok) return fail(input.spend.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  const { windowStart, windowEnd, qualified } = q.value
  if (input.spend.value.from > windowStart || input.spend.value.to < windowEnd) return fail('合格客人那段日子的花费没读全')
  const spend = sumSpend(input.spend.value, windowStart, windowEnd).total
  // 合格 0 人是量到的数，不是没测成：照实写花了多少、一个都还没换来
  const value = qualified === 0 ? null : Math.round(spend / qualified)
  return { ok: true, value: { value, spend, qualified, currency: input.currency.value } }
}

export function buildProgress(input: ProgressInput): HeadProgress {
  const q = qualifiedProgress(input.qualified)
  const base = {
    today: input.today,
    dataThrough: input.dataThrough,
    goal: input.goal,
    qualified: q,
    costPerQualified: costPerQualified(input, q),
    targetCostPerQualified: input.targetCostPerQualified,
    history: input.history,
    patrolDate: input.patrolDate,
    patrolNote: input.patrolNote,
  }
  if (!input.goal.ok) {
    const reason = input.goal.reason
    return { ...base, dayIndex: null, totalDays: null, results: fail(reason), spend: fail(reason) }
  }
  const goal = input.goal.value
  const { dayIndex, totalDays } = goalDays(goal, input.today)
  return { ...base, dayIndex, totalDays, results: resultsProgress(input, goal), spend: spendProgress(input, goal) }
}
