import { describe, expect, it } from 'vitest'
import { createFakeSupabase, type Row } from '@/lib/kernel/__tests__/fake-supabase'
import { loadUndoPlan, loadUndoSource } from '../undo-source'

const CLIENT = 'client-a'

const pauseRun: Row = {
  id: 'src-1', client_id: CLIENT, action_key: 'ads.pause_unit',
  input: { ad_account_id: 'act_1234567890', adset_id: 'adset-1' },
  evidence: {}, rationale: null, status: 'succeeded', triggered_by: 'system', last_error: null,
  created_at: '2026-12-01T00:00:00.000Z', finished_at: '2026-12-01T00:05:00.000Z',
}
const pauseSteps: Row[] = [
  { client_id: CLIENT, run_id: 'src-1', step_key: 'snapshot_pre', status: 'succeeded', output: { snapshotted_at: '2026-12-01T00:00:30.000Z' }, verification: null },
  { client_id: CLIENT, run_id: 'src-1', step_key: 'apply', status: 'succeeded', output: { applied: true, prior_effective_status: 'ACTIVE' }, verification: null },
  { client_id: CLIENT, run_id: 'src-1', step_key: 'readback', status: 'succeeded', output: {}, verification: { passed: true } },
]

function snap(over: Row): Row {
  return {
    client_id: CLIENT, level: 'adset', entity_id: 'adset-1', capture_reason: 'kernel_pre',
    daily_budget_minor: 3000, captured_at: '2026-12-01T00:00:20.000Z', ...over,
  }
}

function db(snapshots: Row[], run: Row = pauseRun, steps: Row[] = pauseSteps) {
  return createFakeSupabase({
    action_runs: [run],
    action_run_steps: steps,
    ad_entity_snapshots: snapshots,
  })
}

describe('loadUndoSource · budget at pause time', () => {
  it('uses the kernel_pre snapshot the source run itself took (inside its own window)', async () => {
    const source = await loadUndoSource(db([snap({})]), CLIENT, 'src-1')
    expect(source?.pausedBudget).toEqual({ cents: 3000 })
  })

  it('ignores snapshots outside the window, of another reason, entity, level or client', async () => {
    const noise = [
      snap({ captured_at: '2026-11-30T23:59:59.000Z', daily_budget_minor: 1 }), // before the run started
      snap({ captured_at: '2026-12-01T00:00:31.000Z', daily_budget_minor: 2 }), // after snapshot_pre recorded
      snap({ capture_reason: 'daily', daily_budget_minor: 3 }),
      snap({ entity_id: 'adset-2', daily_budget_minor: 4 }),
      snap({ level: 'campaign', daily_budget_minor: 5 }),
      snap({ client_id: 'client-b', daily_budget_minor: 6 }),
    ]
    expect((await loadUndoSource(db(noise), CLIENT, 'src-1'))?.pausedBudget).toBe('missing')
    expect((await loadUndoSource(db([...noise, snap({})]), CLIENT, 'src-1'))?.pausedBudget).toEqual({ cents: 3000 })
  })

  it('without a snapshot_pre time it falls back to the run finish time', async () => {
    const steps = pauseSteps.filter(s => s.step_key !== 'snapshot_pre')
    const late = snap({ captured_at: '2026-12-01T00:04:00.000Z', daily_budget_minor: 4500 })
    expect((await loadUndoSource(db([late], pauseRun, steps), CLIENT, 'src-1'))?.pausedBudget).toEqual({ cents: 4500 })
  })

  it('ad set with no budget of its own (budget on the campaign) → { cents: null }', async () => {
    expect((await loadUndoSource(db([snap({ daily_budget_minor: null })]), CLIENT, 'src-1'))?.pausedBudget).toEqual({ cents: null })
  })

  it.each([
    ['no snapshot', [] as Row[]],
    ['a negative amount', [snap({ daily_budget_minor: -1 })]],
  ])('%s → missing, and the plan refuses', async (_label, snapshots) => {
    expect((await loadUndoSource(db(snapshots), CLIENT, 'src-1'))?.pausedBudget).toBe('missing')
    const plan = await loadUndoPlan(db(snapshots), CLIENT, 'src-1')
    expect(plan.ok).toBe(false)
    expect(!plan.ok && plan.reason).toContain('日预算')
  })

  it('snapshot read error throws (the kernel treats it as retry, not a refusal)', async () => {
    const sb = createFakeSupabase(
      { action_runs: [pauseRun], action_run_steps: pauseSteps, ad_entity_snapshots: [] },
      { failOn: [{ table: 'ad_entity_snapshots', op: 'select', message: 'db down' }] },
    )
    await expect(loadUndoSource(sb, CLIENT, 'src-1')).rejects.toThrow('db down')
  })

  it('a budget cut never needs the snapshot', async () => {
    const cut = { ...pauseRun, action_key: 'ads.cut_unit_budget' }
    const sb = createFakeSupabase({ action_runs: [cut], action_run_steps: [] })
    expect((await loadUndoSource(sb, CLIENT, 'src-1'))?.pausedBudget).toBe('unchecked')
  })

  it('the plan carries the budget at pause into the card input', async () => {
    const plan = await loadUndoPlan(db([snap({})]), CLIENT, 'src-1')
    expect(plan.ok && plan.plan.kind === 'resume' && plan.plan.budgetAtPause).toEqual({ cents: 3000 })
  })
})
