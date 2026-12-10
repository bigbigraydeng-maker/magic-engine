import { describe, expect, it } from 'vitest'
import type { RawRunRow, RawStepRow } from '../records'
import { undoPlanLine, undoViewOf, type UndoRunRow } from '../undo-view'
import type { UndoPlan } from '../undo-plan'

const run: RawRunRow = {
  id: 'run-1', action_key: 'ads.cut_unit_budget',
  input: { ad_account_id: 'act_1234567890', adset_id: 'adset-1' },
  evidence: {}, rationale: null, status: 'succeeded', triggered_by: 'system', last_error: null,
  created_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:01:00Z',
}
const steps: RawStepRow[] = [
  { run_id: 'run-1', step_key: 'apply', status: 'succeeded', output: { applied: true, prior_daily_budget_cents: 1000, new_daily_budget_cents: 800 }, verification: {} },
  { run_id: 'run-1', step_key: 'readback', status: 'succeeded', output: {}, verification: { passed: true } },
]

function undo(over: Partial<UndoRunRow> = {}): UndoRunRow {
  return {
    id: 'undo-1', status: 'pending_approval', input: { source_run_id: 'run-1' },
    authorization_decision_id: 'dec-1', triggered_by_ref: 'fde@example.com',
    created_at: '2026-12-06T01:00:00Z', finished_at: null, last_error: null, ...over,
  }
}

describe('undoViewOf', () => {
  it('available when nothing is in flight', () => {
    const v = undoViewOf(run, steps, [])
    expect(v).toEqual({ state: 'available', line: '日预算 $8/天 → 加回 $10/天（AI 改之前的数）' })
  })

  it('pending exposes the ids the card needs', () => {
    const v = undoViewOf(run, steps, [undo()])
    expect(v).toMatchObject({
      state: 'pending', undoRunId: 'undo-1', expectedDecisionId: 'dec-1',
      requestedBy: 'fde@example.com', requestedAt: '2026-12-06T01:00:00Z',
    })
  })

  it('pending without a decision id is blocked (cannot approve it, and no second request is offered)', () => {
    const v = undoViewOf(run, steps, [undo({ authorization_decision_id: null })])
    expect(v).toEqual({ state: 'blocked', reason: '撤回正在等批，刷新再看', lastTry: null })
  })

  it('done wins over pending, uses finished_at, falls back to created_at', () => {
    const done = undo({ id: 'undo-2', status: 'succeeded', finished_at: '2026-12-06T02:00:00Z' })
    expect(undoViewOf(run, steps, [undo(), done])).toMatchObject({ state: 'done', at: '2026-12-06T02:00:00Z' })
    expect(undoViewOf(run, steps, [undo({ status: 'succeeded', finished_at: null })])).toMatchObject({ state: 'done', at: '2026-12-06T01:00:00Z' })
  })

  it.each(['queued', 'running', 'authorized'])('an in-flight undo (%s) blocks with a refresh hint', status => {
    const v = undoViewOf(run, steps, [undo({ status, authorization_decision_id: null })])
    expect(v).toEqual({ state: 'blocked', reason: '撤回正在执行，刷新再看', lastTry: null })
  })

  it('ignores undos for other source runs', () => {
    const other = undo({ input: { source_run_id: 'run-OTHER' }, status: 'succeeded' })
    expect(undoViewOf(run, steps, [other]).state).toBe('available')
    const otherPending = undo({ input: { source_run_id: 'run-OTHER' } })
    expect(undoViewOf(run, steps, [otherPending]).state).toBe('available')
  })

  it('tolerates undos with malformed input', () => {
    expect(undoViewOf(run, steps, [undo({ input: null }), undo({ input: 'x' }), undo({ input: { source_run_id: 5 } })]).state).toBe('available')
  })

  it('blocked carries the plan refusal reason', () => {
    const failedRun = { ...run, status: 'failed' }
    const v = undoViewOf(failedRun, steps, [])
    expect(v).toMatchObject({ state: 'blocked', reason: expect.stringContaining('没有做成'), lastTry: null })
  })

  it('lastTry uses the newest failed undo error text', () => {
    const failedRun = { ...run, status: 'failed' }
    const older = undo({ id: 'u-old', status: 'failed', last_error: '旧错误', created_at: '2026-12-05T00:00:00Z' })
    const newer = undo({ id: 'u-new', status: 'failed', last_error: '新错误', created_at: '2026-12-06T00:00:00Z' })
    expect(undoViewOf(failedRun, steps, [older, newer])).toMatchObject({ lastTry: '新错误' })
  })

  it('lastTry fallbacks: denied without error / failed without error', () => {
    const failedRun = { ...run, status: 'failed' }
    expect(undoViewOf(failedRun, steps, [undo({ status: 'denied', last_error: null })])).toMatchObject({ lastTry: '上一次撤回被驳回或过期了' })
    expect(undoViewOf(failedRun, steps, [undo({ status: 'dead_letter', last_error: null })])).toMatchObject({ lastTry: '上一次撤回没有做成' })
  })

  it('a denied earlier undo does not hide a fresh available undo', () => {
    const v = undoViewOf(run, steps, [undo({ status: 'denied', last_error: '不撤回' })])
    expect(v).toMatchObject({ state: 'available' })
  })

  it('a source already rolled back by the kernel is blocked even with no undo rows', () => {
    const withRollback = [...steps, { run_id: 'run-1', step_key: 'rollback', status: 'succeeded', output: {}, verification: {} }]
    expect(undoViewOf(run, withRollback, [])).toMatchObject({ state: 'blocked', reason: expect.stringContaining('撤过') })
  })

  it('pending line falls back to a generic text when the plan is no longer valid', () => {
    const v = undoViewOf({ ...run, status: 'failed' }, steps, [undo()])
    expect(v).toMatchObject({ state: 'pending', line: '等 PM 批准' })
  })
})

describe('undoPlanLine', () => {
  it('formats money with cents under $100 and whole dollars above', () => {
    const plan: UndoPlan = {
      kind: 'budget', sourceRunId: 'r', sourceKey: 'ads.cut_unit_budget', level: 'adset', entityId: 'a', adAccountId: 'x',
      expectedNowCents: 7550, restoreCents: 12000,
    }
    expect(undoPlanLine(plan)).toBe('日预算 $75.5/天 → 加回 $120/天（AI 改之前的数）')
  })
  it('resume text', () => {
    const plan: UndoPlan = {
      kind: 'resume', sourceRunId: 'r', sourceKey: 'ads.pause_unit', level: 'adset', entityId: 'a', adAccountId: 'x',
      expectedNowStatus: 'PAUSED', restoreStatus: 'ACTIVE', budgetAtPause: 'unchecked',
    }
    expect(undoPlanLine(plan)).toContain('重新在投')
  })
})
