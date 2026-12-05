import { describe, expect, it } from 'vitest'
import { MAX_ALERTS_PER_DAY, averageBaselineCpr, evaluateEntityEarlyWarning, shouldReAlert } from '../compare'

const BASE = [{ spendMajor: 50, resultCount: 5 }, { spendMajor: 40, resultCount: 4 }, { spendMajor: 30, resultCount: 3 }]
const evaluate = (spendMajor: number, resultCount: number, over: Partial<Parameters<typeof evaluateEntityEarlyWarning>[0]> = {}) =>
  evaluateEntityEarlyWarning({
    today: { spendMajor, resultCount }, baselineDays: BASE, minSpendMajor: 20, overPct: 140, prior: null, ...over,
  })

describe('early warning compare', () => {
  it('averages only days with results', () => {
    expect(averageBaselineCpr([{ spendMajor: 40, resultCount: 4 }, { spendMajor: 20, resultCount: 0 }, { spendMajor: 30, resultCount: 3 }]))
      .toEqual({ avg: 10, usedDays: 2 })
  })

  it('stays quiet below the spend floor and without a real baseline', () => {
    expect(evaluate(19.99, 0)).toEqual({ alert: false, skip: 'below_spend_floor' })
    expect(evaluate(100, 1, { baselineDays: [] })).toEqual({ alert: false, skip: 'no_baseline' })
    expect(evaluate(100, 1, { baselineDays: BASE.slice(0, 1) })).toEqual({ alert: false, skip: 'no_baseline' })
  })

  it('uses the client threshold: exactly at it is fine, above it alerts', () => {
    expect(evaluate(28, 2)).toMatchObject({ alert: false, skip: 'not_over_threshold' })
    expect(evaluate(28.2, 2)).toMatchObject({ alert: true, todayCprMajor: 14.1, baselineCprMajor: 10 })
    expect(evaluate(28.2, 2, { overPct: 200 })).toMatchObject({ alert: false })
  })

  it('zero results: spend itself has to clear the line', () => {
    expect(evaluate(20, 0)).toMatchObject({ alert: true, zeroResults: true, todayCprMajor: null, cost: 20 })
    expect(evaluate(20, 0, { baselineDays: [{ spendMajor: 100, resultCount: 2 }, { spendMajor: 90, resultCount: 2 }] }))
      .toMatchObject({ alert: false, skip: 'not_over_threshold' })
  })

  it('zero results no longer alerts every round', () => {
    expect(evaluate(22, 0, { prior: { cost: 20, times: 1 } })).toEqual({ alert: false, skip: 'already_alerted_stable' })
    expect(evaluate(26, 0, { prior: { cost: 20, times: 1 } })).toMatchObject({ alert: true })
  })

  it('re-alerts only when 25% worse, and never past the daily limit', () => {
    expect(shouldReAlert(25, { cost: 20, times: 1 })).toBe(false)
    expect(shouldReAlert(25.1, { cost: 20, times: 1 })).toBe(true)
    expect(shouldReAlert(500, { cost: 20, times: MAX_ALERTS_PER_DAY })).toBe(false)
  })

  it('replays a real week hour by hour: fires on the three bad days, silent on the good one', () => {
    const days = [{ spendMajor: 190.71, resultCount: 30 }, { spendMajor: 166.21, resultCount: 20 }, { spendMajor: 173.51, resultCount: 14 },
      { spendMajor: 258.17, resultCount: 19 }, { spendMajor: 261.48, resultCount: 19 }]
    const at = (i: number, spendMajor: number, resultCount: number) => evaluate(spendMajor, resultCount, {
      minSpendMajor: 60, baselineDays: days.slice(Math.max(0, i - 3), i) }).alert
    expect(at(2, 66.6, 5)).toBe(true)
    expect(at(3, 106.1, 8)).toBe(true)
    expect([[76, 6], [107, 8], [139, 11], [169, 14], [211, 17]].some(([s, n]) => at(4, s, n))).toBe(false)
    expect(at(5, 64.9, 3)).toBe(true)
  })
})
