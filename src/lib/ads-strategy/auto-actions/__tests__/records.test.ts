import { describe, expect, it } from 'vitest'
import { buildRecord, nzDate, sumWindow, windowsFor, type DailyRow, type RawRunRow, type RawStepRow } from '../records'
import { changeLine, effectLine, readbackLine, windowLine } from '../describe'

// Shapes copied from the real 2026-11-30 ads.cut_unit_budget run (CTS, read-only query 2026-12-06).
const RUN: RawRunRow = {
  id: 'run-1',
  action_key: 'ads.cut_unit_budget',
  input: { adset_id: '120250968455930307', cycle_date: '2026-11-30', after_cents: 16000, ad_account_id: 'act_1' },
  evidence: { source: 'ads_health_stop_loss', entity_name: '120250968455930307', current_daily_budget_cents: 20000 },
  rationale: '广告健康看板人工止损：cut_unit',
  status: 'succeeded',
  triggered_by: 'human',
  last_error: null,
  created_at: '2026-11-30T10:40:35.256Z',
  finished_at: '2026-11-30T10:40:50.000Z',
}

const STEPS: RawStepRow[] = [
  { run_id: 'run-1', step_key: 'snapshot_pre', status: 'succeeded', output: { rows_written: 131 }, verification: null },
  { run_id: 'run-1', step_key: 'apply', status: 'succeeded', output: { applied: true, new_daily_budget_cents: 16000, prior_daily_budget_cents: 20000 }, verification: null },
  { run_id: 'run-1', step_key: 'readback', status: 'succeeded', output: { daily_budget_now: 16000 }, verification: { checks: [{ name: 'daily_budget', detail: '16000', passed: true }], method: 'ads_readback_integrity', passed: true } },
]

function day(date: string, spend: number, results: number): DailyRow {
  return { entity_id: '120250968455930307', insight_date: date, spend: String(spend), results, entity_name: 'BF26 · NZ 45-65+' }
}

const DAILY: DailyRow[] = [
  day('2026-11-25', 190.71, 30), day('2026-11-26', 166.21, 20), day('2026-11-27', 173.51, 14),
  day('2026-11-28', 258.17, 19), day('2026-11-29', 262.95, 19), day('2026-11-30', 175.92, 5),
  day('2026-12-01', 26.58, 5), day('2026-12-02', 132.93, 10), day('2026-12-03', 241.01, 9), day('2026-12-04', 58.83, 2),
]

describe('auto-action records', () => {
  it('uses the New Zealand date for the action day', () => {
    expect(nzDate('2026-11-30T10:40:50.000Z')).toBe('2026-11-30')
    expect(nzDate('2026-11-30T11:30:00.000Z')).toBe('2026-12-01')
  })

  it('builds before → after, readback and the two windows from real receipt shapes', () => {
    const r = buildRecord({ run: RUN, steps: STEPS, daily: DAILY, today: '2026-12-06' })
    expect(r).not.toBeNull()
    if (!r) return
    expect(r.platform).toBe('meta')
    expect(r.entityName).toBe('BF26 · NZ 45-65+')
    expect(changeLine(r)).toBe('$200/天 → $160/天')
    expect(readbackLine(r)).toEqual({ tone: 'ok', text: '改完回平台核对过，一致' })
    expect(r.initiator).toBe('ads_health_button')
    // before window 11-23..11-29: only 5 days have data, action day 11-30 excluded
    expect(r.before7d).toEqual({ days: 5, spend: 1051.55, results: 102 })
    // after window 12-01..12-05 so far (today 12-06, today itself not counted), 4 days with data
    expect(r.after7d).toEqual({ state: 'waiting', daysElapsed: 5, window: { days: 4, spend: 459.35, results: 26 } })
    expect(effectLine(r)).toContain('满 7 天再下结论')
    expect(r.rollback).toBe('none')
  })

  it('reaches a verdict only after 7 full days and compares per-day averages', () => {
    const w = windowsFor('2026-11-30', '2026-12-08', DAILY)
    expect(w.after.state).toBe('ready')
    expect(effectLine({ outcome: 'done', before7d: w.before, after7d: w.after })).toBe('7 天后：日均花费 $210 → $115，日均结果 20.4 → 6.5')
  })

  it('reports no data as not measured, never as zero', () => {
    expect(sumWindow([], '2026-11-01', '2026-11-07')).toBeNull()
    expect(windowLine(null)).toContain('没测成，不是 0')
    const w = windowsFor('2026-10-01', '2026-10-20', [])
    expect(effectLine({ outcome: 'done', before7d: w.before, after7d: w.after })).toBe('7 天到了，但改前没有数据，判断不了')
  })

  it('shows a mismatched readback and a failed run plainly', () => {
    const bad = STEPS.map(s => s.step_key === 'readback'
      ? { ...s, verification: { passed: false, checks: [{ name: 'daily_budget', passed: false, detail: '期望 16000，实际 20000' }], failure_reason: 'Meta 回读跟预期不符：daily_budget(期望 16000，实际 20000)' } }
      : s)
    const r = buildRecord({ run: RUN, steps: bad, daily: [], today: '2026-12-06' })
    expect(r && readbackLine(r).tone).toBe('bad')
    const failed = buildRecord({ run: { ...RUN, status: 'dead_letter', last_error: 'Meta 拒绝' }, steps: [], daily: [], today: '2026-12-06' })
    expect(failed && readbackLine(failed).text).toBe('没改成：Meta 拒绝')
    expect(failed && changeLine(failed)).toBe('想改成 $160/天，没改成')
    expect(failed && effectLine(failed)).toBe('没改成，不看效果')
  })

  it('reads pause receipts and marks a rollback step', () => {
    const pause: RawRunRow = { ...RUN, id: 'run-2', action_key: 'ads.pause_campaign', input: { campaign_id: '999', cycle_date: '2026-12-01', ad_account_id: 'act_1' }, evidence: {} }
    const steps: RawStepRow[] = [
      { run_id: 'run-2', step_key: 'apply', status: 'succeeded', output: { applied: true, campaign_id: '999', prior_status: 'ACTIVE' }, verification: null },
      { run_id: 'run-2', step_key: 'rollback', status: 'succeeded', output: {}, verification: null },
    ]
    const r = buildRecord({ run: pause, steps, daily: [], today: '2026-12-06' })
    expect(r?.level).toBe('campaign')
    expect(r && changeLine(r)).toBe('在投 → 已暂停')
    expect(r?.rollback).toBe('rolled_back')
    expect(r?.initiator).toBe('person')
  })

  it('ignores action keys that are not shrink actions', () => {
    expect(buildRecord({ run: { ...RUN, action_key: 'ads.scale_unit_budget' }, steps: [], daily: [], today: '2026-12-06' })).toBeNull()
  })
})
