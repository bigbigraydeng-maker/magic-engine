import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
import { accountDayKey } from '@/lib/ads-strategy/account-timezone'
import { addDays, buildRecord, sumWindow, windowsFor, type DailyRow, type RawRunRow, type RawStepRow } from '../records'
import { changeLine, effectLine, readbackLine, rollbackLine, windowLine } from '../describe'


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

function day(date: string, spend: number, leads: number, messaging = 0): DailyRow {
  return { entity_id: '120250968455930307', insight_date: date, spend: String(spend), leads, messaging_conversations: messaging, entity_name: 'BF26 · NZ 45-65+' }
}

const DAILY: DailyRow[] = [
  day('2026-11-25', 190.71, 30), day('2026-11-26', 166.21, 20), day('2026-11-27', 173.51, 14),
  day('2026-11-28', 258.17, 19), day('2026-11-29', 262.95, 19), day('2026-11-30', 175.92, 5),
  day('2026-12-01', 26.58, 5), day('2026-12-02', 132.93, 10), day('2026-12-03', 241.01, 9), day('2026-12-04', 58.83, 2),
]
// Days the client's data was pulled at all (campaign level): 11-25 .. 12-04.
const COVERED = new Set(DAILY.map(d => d.insight_date))
const NZ = (iso: string) => accountDayKey('Pacific/Auckland', new Date(iso))
const NOW = new Date('2026-12-05T20:00:00Z') // 12-06 09:00 NZ

describe('auto-action records', () => {
  it('cuts days in the ad account timezone, not UTC', () => {
    expect(NZ('2026-11-30T10:40:50.000Z')).toBe('2026-11-30')
    expect(NZ('2026-11-30T11:30:00.000Z')).toBe('2026-12-01')
    expect(accountDayKey('Australia/Brisbane', new Date('2026-11-30T13:30:00.000Z'))).toBe('2026-11-30')
  })

  it('builds before → after, readback and the two windows from real receipt shapes', () => {
    const r = buildRecord({ run: RUN, steps: STEPS, daily: DAILY, covered: COVERED, dayOf: NZ, now: NOW })
    expect(r).not.toBeNull()
    if (!r) return
    expect(r.platform).toBe('meta')
    expect(r.entityName).toBe('BF26 · NZ 45-65+')
    expect(r.applied).toBe(true)
    expect(changeLine(r)).toBe('$200/天 → $160/天')
    expect(readbackLine(r)).toEqual({ tone: 'ok', text: '改完回平台核对过，一致' })
    expect(r.initiator).toBe('ads_health_button')
    // before 11-23..11-29: data only pulled from 11-25 → 5 days, action day excluded
    expect(r.before7d).toEqual({ days: 5, spend: 1051.55, leads: 102, messaging: 0 })
    expect(windowLine(r.before7d)).toBe('花了 $1,052，来了 102 条留资（只拉到 5 天）')
    // after 12-01..12-05; 12-05 not pulled yet → 4 days
    expect(r.after7d).toEqual({ state: 'waiting', daysElapsed: 5, window: { days: 4, spend: 459.35, leads: 26, messaging: 0 } })
    expect(effectLine(r)).toContain('满 7 天再下结论')
    expect(rollbackLine(r)).toBe('没撤回')
  })

  it('reaches a verdict only after 7 full days and never adds leads and chats together', () => {
    const rows = [...DAILY, day('2026-11-24', 100, 0, 7)]
    const covered = new Set([...COVERED, '2026-11-24', '2026-12-05', '2026-12-06', '2026-12-07'])
    const w = windowsFor('2026-11-30', '2026-12-08', rows, covered)
    // before 11-23..11-29: pulled 11-24..11-29 → 6 days ($1,151.55, 102 leads, 7 chats)
    expect(w.before).toEqual({ days: 6, spend: 1151.55, leads: 102, messaging: 7 })
    expect(w.after.state).toBe('ready')
    // 12-05..12-07 pulled but no row for this ad set → counted as $0 days
    expect(w.after.window).toEqual({ days: 7, spend: 459.35, leads: 26, messaging: 0 })
    expect(effectLine({ outcome: 'done', applied: true, before7d: w.before, after7d: w.after }))
      .toBe('7 天后日均：花费 $192 → $65.62，留资 17.0 → 3.7，开聊 1.2 → 0.0')
  })

  it('counts a pulled day with no row as zero, and an unpulled day as not measured', () => {
    expect(sumWindow([], new Set(['2026-11-02']), '2026-11-01', '2026-11-03')).toEqual({ days: 1, spend: 0, leads: 0, messaging: 0 })
    expect(sumWindow([], new Set(), '2026-11-01', '2026-11-07')).toBeNull()
    expect(windowLine(null)).toContain('没测成，不是 0')
    const w = windowsFor('2026-10-01', '2026-10-20', [], new Set())
    expect(effectLine({ outcome: 'done', applied: true, before7d: w.before, after7d: w.after })).toBe('7 天到了，但改前没拉到数据，判断不了')
  })

  it('shows a readback mismatch even though the kernel failed that step', () => {
    const bad = STEPS.map(s => s.step_key === 'readback'
      ? { ...s, status: 'failed', verification: { passed: false, checks: [{ name: 'daily_budget', passed: false, detail: '期望 16000，实际 20000' }], failure_reason: 'Meta 回读跟预期不符：daily_budget(期望 16000，实际 20000)' } }
      : s)
    const r = buildRecord({ run: { ...RUN, status: 'dead_letter', last_error: 'VERIFICATION_FAILED' }, steps: bad, daily: [], covered: new Set(), dayOf: NZ, now: NOW })
    expect(r && readbackLine(r)).toEqual({ tone: 'bad', text: '改完回平台核对，对不上：Meta 回读跟预期不符：daily_budget(期望 16000，实际 20000)' })
    expect(r?.applied).toBe(true)
    expect(r && changeLine(r)).toBe('$200/天 → $160/天（已经改到平台上，后面一步出了错）')
    expect(r && effectLine(r)).toContain('满 7 天再下结论')
  })

  it('says a run that never reached the platform did not change anything', () => {
    const failed = buildRecord({ run: { ...RUN, status: 'dead_letter', last_error: 'Meta 拒绝' }, steps: [], daily: [], covered: new Set(), dayOf: NZ, now: NOW })
    expect(failed && readbackLine(failed).text).toBe('没做成：Meta 拒绝')
    expect(failed && changeLine(failed)).toBe('想改成 $160/天，没改成')
    expect(failed && effectLine(failed)).toBe('没改成，不看效果')
  })

  it('reads pause receipts; a skipped rollback step is "nothing to undo", not a failed undo', () => {
    const pause: RawRunRow = { ...RUN, id: 'run-2', action_key: 'ads.pause_campaign', input: { campaign_id: '999', cycle_date: '2026-12-01', ad_account_id: 'act_1' }, evidence: {} }
    const steps = (rollbackStatus: string): RawStepRow[] => [
      { run_id: 'run-2', step_key: 'apply', status: 'succeeded', output: { applied: true, campaign_id: '999', prior_status: 'ACTIVE' }, verification: null },
      { run_id: 'run-2', step_key: 'readback', status: 'succeeded', output: { status: 'PAUSED' }, verification: { passed: true, checks: [] } },
      { run_id: 'run-2', step_key: 'rollback', status: rollbackStatus, output: {}, verification: null },
    ]
    const r = buildRecord({ run: pause, steps: steps('succeeded'), daily: [], covered: new Set(), dayOf: NZ, now: NOW })
    expect(r?.level).toBe('campaign')
    expect(r && changeLine(r)).toBe('在投 → 已暂停')
    expect(r?.rollback).toBe('rolled_back')
    expect(r?.initiator).toBe('person')
    expect(buildRecord({ run: pause, steps: steps('skipped'), daily: [], covered: new Set(), dayOf: NZ, now: NOW })?.rollback).toBe('none')
    expect(buildRecord({ run: pause, steps: steps('failed'), daily: [], covered: new Set(), dayOf: NZ, now: NOW })?.rollback).toBe('rollback_failed')
  })

  it('ignores action keys that are not shrink actions', () => {
    expect(buildRecord({ run: { ...RUN, action_key: 'ads.scale_unit_budget' }, steps: [], daily: [], covered: new Set(), dayOf: NZ, now: NOW })).toBeNull()
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
  })
})
