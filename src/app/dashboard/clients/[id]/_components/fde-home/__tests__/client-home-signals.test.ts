import { describe, expect, it } from 'vitest'
import {
  adCardSpendFromLive,
  executionProgressTone,
  summarizeLiveSpend,
  toneForAdVerdict,
} from '../client-home-signals'

describe('client-home-signals', () => {
  it('maps ad verdicts to status tones', () => {
    expect(toneForAdVerdict('alert')).toBe('rej')
    expect(toneForAdVerdict('healthy')).toBe('track')
  })

  it('sums live spend when present', () => {
    const { spend, budget } = summarizeLiveSpend([
      { active: [{ spendToday: 10, dailyBudget: 50 }, { spendToday: 5, dailyBudget: null }] },
    ])
    expect(spend).toBe(15)
    expect(budget).toBe(50)
  })

  it('scores execution progress', () => {
    expect(executionProgressTone(8, 2)).toBe('track')
    expect(executionProgressTone(1, 9)).toBe('rej')
  })

  it('fills ad sub from live spend when view arrives', () => {
    const { spendLine, readAtIso } = adCardSpendFromLive(
      { headline: '旧标题', overall_verdict: 'healthy' },
      {
        view: {
          readAtIso: '2026-12-01T08:00:00.000Z',
          accounts: [{ active: [{ spendToday: 42, dailyBudget: 100 }] }],
        },
      },
    )
    expect(spendLine).toContain('今天 $42')
    expect(spendLine).toContain('日预算约 $100')
    expect(readAtIso).toBe('2026-12-01T08:00:00.000Z')
  })
})
