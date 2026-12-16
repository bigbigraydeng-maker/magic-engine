import { describe, expect, it } from 'vitest'
import { dayMessages, loadEarlyWarningState, parseState, pruneState } from '../state'
import { earlyWarningSettingsPatch, parsePredictiveEarlyWarningConfig, readEarlyWarningSettings } from '../switch'

describe('settings', () => {
  it('default off; a stored value outside its range falls back', () => {
    expect(readEarlyWarningSettings(null)).toEqual({ enabled: false, minSpendMajor: 20, overPct: 120, baselineDays: 7 })
    expect(parsePredictiveEarlyWarningConfig({ ads_predictive_early_warning_config: { min_spend_major: 60, over_pct: 100, baseline_days: 99 } }))
      .toEqual({ minSpendMajor: 60, overPct: 120, baselineDays: 7 })
  })

  it('round-trips through the saved keys', () => {
    const input = { enabled: true, minSpendMajor: 60, overPct: 140, baselineDays: 3 }
    const r = earlyWarningSettingsPatch(input)
    expect(r.ok && readEarlyWarningSettings(r.patch)).toEqual(input)
  })

  it.each([
    [null], [{ enabled: 'yes', minSpendMajor: 60, overPct: 140, baselineDays: 3 }], [{ enabled: true, minSpendMajor: 0, overPct: 140, baselineDays: 3 }],
    [{ enabled: true, minSpendMajor: 60, overPct: 109, baselineDays: 3 }], [{ enabled: true, minSpendMajor: 60, overPct: 140, baselineDays: 2.5 }],
    [{ enabled: true, minSpendMajor: Number.NaN, overPct: 140, baselineDays: 3 }],
  ])('refuses a bad save: %j', (input) => {
    expect(earlyWarningSettingsPatch(input).ok).toBe(false)
  })
})

const DAY = { receipts: { 'today:a': { cost: 24, times: 1 } }, lines: { 'today:a': '贵了' }, skipNote: null }
function db(result: { data: unknown; error: { message: string } | null }) {
  const q = { select: () => q, eq: () => q, not: () => q, order: () => q, limit: async () => result }
  return { from: () => q } as never
}

describe('state', () => {
  it('survives the log round trip and ignores junk', () => {
    expect(parseState(JSON.parse(JSON.stringify({ c: { '2026-11-30': DAY, bad: 3 }, d: 'x' })))).toEqual({ c: { '2026-11-30': DAY } })
  })

  it('keeps today and yesterday only', () => {
    const state = { c: { '2026-11-28': DAY, '2026-11-29': DAY, '2026-12-01': DAY }, d: { '2026-11-01': DAY } }
    expect(Object.keys(pruneState(state, '2026-11-30').c)).toEqual(['2026-11-29', '2026-12-01'])
    expect(pruneState(state, '2026-11-30').d).toBeUndefined()
  })

  it('reads the latest log row; none yet is empty; an error throws', async () => {
    expect(await loadEarlyWarningState(db({ data: [{ summary: { earlyWarning: { state: { c: { '2026-11-30': DAY } } } } }], error: null })))
      .toEqual({ c: { '2026-11-30': DAY } })
    expect(await loadEarlyWarningState(db({ data: [], error: null }))).toEqual({})
    await expect(loadEarlyWarningState(db({ data: null, error: { message: 'down' } }))).rejects.toThrow('down')
  })

  it('messages put the no-recipient note first', () => {
    expect(dayMessages({ ...DAY, skipNote: '没有收件人' })).toEqual(['没有收件人', '贵了'])
    expect(dayMessages(undefined)).toEqual([])
  })
})
