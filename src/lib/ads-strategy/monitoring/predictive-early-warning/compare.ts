import type { CostMetric } from '@/lib/ads-strategy/portfolio/goal-context'
import type { AlertReceipt } from './state'

/** A second alert the same day needs the cost this much worse than at the last one. */
const WORSEN_RE_ALERT_PCT = 125
export const MAX_ALERTS_PER_DAY = 3
/** One day is not an average. */
const MIN_BASELINE_DAYS = 2

export interface EntityDayTotals {
  spendMajor: number
  resultCount: number
}

export interface EntityEvalInput {
  today: EntityDayTotals
  baselineDays: readonly EntityDayTotals[]
  minSpendMajor: number
  overPct: number
  prior: AlertReceipt | null
}

export type EarlyWarningSkip = 'below_spend_floor' | 'no_baseline' | 'not_over_threshold' | 'already_alerted_stable'

export type EarlyWarningVerdict =
  | { alert: false; skip: EarlyWarningSkip }
  | { alert: true; todayCprMajor: number | null; baselineCprMajor: number; cost: number; zeroResults: boolean }

export function costPerResultMajor(spendMajor: number, results: number): number | null {
  if (!Number.isFinite(spendMajor) || spendMajor < 0) return null
  if (results <= 0) return null
  return round2(spendMajor / results)
}

export function averageBaselineCpr(days: readonly EntityDayTotals[]): { avg: number | null; usedDays: number } {
  const cprs = days
    .map((day) => costPerResultMajor(day.spendMajor, day.resultCount))
    .filter((c): c is number => c !== null)
  if (cprs.length === 0) return { avg: null, usedDays: 0 }
  return { avg: round2(cprs.reduce((a, b) => a + b, 0) / cprs.length), usedDays: cprs.length }
}

export function isOverPct(value: number, base: number, pct: number): boolean {
  return base > 0 && value * 100 > base * pct
}

export function shouldReAlert(cost: number, prior: AlertReceipt | null): boolean {
  if (prior === null) return true
  if (prior.times >= MAX_ALERTS_PER_DAY) return false
  return isOverPct(cost, prior.cost, WORSEN_RE_ALERT_PCT)
}

export function evaluateEntityEarlyWarning(input: EntityEvalInput): EarlyWarningVerdict {
  const { spendMajor, resultCount } = input.today
  if (spendMajor < input.minSpendMajor) return { alert: false, skip: 'below_spend_floor' }
  const { avg, usedDays } = averageBaselineCpr(input.baselineDays)
  if (avg === null || usedDays < MIN_BASELINE_DAYS) return { alert: false, skip: 'no_baseline' }
  // No result yet counts as one, so spend alone has to clear the same line.
  const cost = round2(spendMajor / Math.max(resultCount, 1))
  if (!isOverPct(cost, avg, input.overPct)) return { alert: false, skip: 'not_over_threshold' }
  if (!shouldReAlert(cost, input.prior)) return { alert: false, skip: 'already_alerted_stable' }
  return {
    alert: true,
    todayCprMajor: costPerResultMajor(spendMajor, resultCount),
    baselineCprMajor: avg,
    cost,
    zeroResults: resultCount <= 0,
  }
}

export function metricLabel(metric: CostMetric): string {
  if (metric === 'leads') return '每条表单的成本'
  if (metric === 'messaging') return '每个私信对话的成本'
  return '每个结果的成本'
}

export function resultNoun(metric: CostMetric): string {
  return metric === 'leads' ? '表单' : metric === 'messaging' ? '私信对话' : '结果'
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
