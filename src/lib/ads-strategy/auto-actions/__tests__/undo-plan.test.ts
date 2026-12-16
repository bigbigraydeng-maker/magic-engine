import { describe, expect, it } from 'vitest'
import type { RawRunRow, RawStepRow } from '../records'
import {
  UNDOABLE_KEYS,
  UNDO_ACTION_KEY,
  inputMatchesPlan,
  isUndoableKey,
  liveBlock,
  planUndo,
  undoInput,
  type UndoPlan,
} from '../undo-plan'

function run(over: Partial<RawRunRow> = {}): RawRunRow {
  return {
    id: 'run-1',
    action_key: 'ads.cut_unit_budget',
    input: { ad_account_id: 'act_1234567890', adset_id: 'adset-1' },
    evidence: {},
    rationale: null,
    status: 'succeeded',
    triggered_by: 'system',
    last_error: null,
    created_at: '2026-12-01T00:00:00Z',
    finished_at: '2026-12-01T00:01:00Z',
    ...over,
  }
}

function step(stepKey: string, over: Partial<RawStepRow> = {}): RawStepRow {
  return { run_id: 'run-1', step_key: stepKey, status: 'succeeded', output: {}, verification: {}, ...over }
}

function budgetSteps(prior: unknown = 1000, after: unknown = 800): RawStepRow[] {
  return [
    step('apply', { output: { applied: true, prior_daily_budget_cents: prior, new_daily_budget_cents: after } }),
    step('readback', { verification: { passed: true } }),
  ]
}

function pauseSteps(...args: [] | [unknown]): RawStepRow[] {
  const priorStatus = args.length === 0 ? 'ACTIVE' : args[0]
  return [
    step('apply', { output: { applied: true, prior_effective_status: priorStatus } }),
    step('readback', { verification: { passed: true } }),
  ]
}

const campaignRun = (): RawRunRow => run({
  action_key: 'ads.cut_campaign_budget',
  input: { ad_account_id: 'act_1234567890', campaign_id: 'camp-1' },
})
const pauseRun = (): RawRunRow => run({ action_key: 'ads.pause_unit' })

describe('isUndoableKey / constants', () => {
  it('only the three shrink actions are undoable here', () => {
    expect([...UNDOABLE_KEYS]).toEqual(['ads.cut_unit_budget', 'ads.cut_campaign_budget', 'ads.pause_unit'])
    expect(isUndoableKey('ads.pause_campaign')).toBe(false)
    expect(isUndoableKey('ads.raise_budget')).toBe(false)
    expect(UNDO_ACTION_KEY).toBe('ads.undo_auto_action')
  })
})

describe('planUndo refusals', () => {
  it('pause_campaign points at the existing resume card', () => {
    const r = planUndo(run({ action_key: 'ads.pause_campaign' }), pauseSteps(), 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('恢复系列') })
  })

  it('unknown action key is refused', () => {
    const r = planUndo(run({ action_key: 'ads.raise_budget' }), budgetSteps(), 0)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain('不能在这里撤回')
  })

  it.each(['failed', 'dead_letter', 'running', 'authorized', 'pending_approval'])('source status %s is refused', status => {
    const r = planUndo(run({ status }), budgetSteps(), 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('没有做成') })
  })

  it('apply step missing / failed / applied=false is refused', () => {
    const readback = step('readback', { verification: { passed: true } })
    for (const steps of [
      [readback],
      [step('apply', { status: 'failed', output: { applied: true, prior_daily_budget_cents: 1000, new_daily_budget_cents: 800 } }), readback],
      [step('apply', { output: { applied: false, prior_daily_budget_cents: 1000, new_daily_budget_cents: 800 } }), readback],
    ]) {
      const r = planUndo(run(), steps, 0)
      expect(r).toEqual({ ok: false, reason: expect.stringContaining('没有真的改到平台') })
    }
  })

  it.each([
    ['missing readback', undefined],
    ['readback not passed', { passed: false }],
    ['readback passed is a string', { passed: 'true' }],
    ['readback verification empty', {}],
  ])('%s is refused', (_label, verification) => {
    const steps = [budgetSteps()[0], ...(verification === undefined ? [] : [step('readback', { verification })])]
    const r = planUndo(run(), steps, 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('回读没有对上') })
  })

  it.each(['succeeded', 'failed', 'running'])('already rolled back by the kernel (rollback step %s) is refused', status => {
    const r = planUndo(run(), [...budgetSteps(), step('rollback', { status })], 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('已经被系统自己撤过') })
  })

  it('a skipped rollback step (kernel noop) does not block', () => {
    expect(planUndo(run(), [...budgetSteps(), step('rollback', { status: 'skipped' })], 0).ok).toBe(true)
  })

  it('an undo already live/pending/done (liveUndoCount>0) is refused', () => {
    const r = planUndo(run(), budgetSteps(), 1)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('已经撤回过') })
  })

  it('missing account or entity id is refused', () => {
    expect(planUndo(run({ input: { adset_id: 'a' } }), budgetSteps(), 0).ok).toBe(false)
    expect(planUndo(run({ input: { ad_account_id: 'act_1' } }), budgetSteps(), 0).ok).toBe(false)
    expect(planUndo(run({ input: { ad_account_id: '  ', adset_id: 'a' } }), budgetSteps(), 0).ok).toBe(false)
    expect(planUndo(run({ input: null }), budgetSteps(), 0).ok).toBe(false)
    // campaign action must carry campaign_id, an adset_id is not enough
    expect(planUndo(run({ action_key: 'ads.cut_campaign_budget', input: { ad_account_id: 'act_1', adset_id: 'a' } }), budgetSteps(), 0).ok).toBe(false)
  })

  it.each([
    ['prior missing', undefined, 800],
    ['after missing', 1000, undefined],
    ['prior negative', -1, 800],
    ['prior float', 1000.5, 800],
    ['prior string', '1000', 800],
  ])('unreadable budget numbers (%s) are refused', (_l, prior, after) => {
    const r = planUndo(run(), [
      step('apply', { output: { applied: true, prior_daily_budget_cents: prior, new_daily_budget_cents: after } }),
      step('readback', { verification: { passed: true } }),
    ], 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('读不到改前、改后的预算') })
  })

  it.each([[800, 800], [800, 1000]])('prior %i <= after %i (not a cut) is refused', (prior, after) => {
    const r = planUndo(run(), budgetSteps(prior, after), 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('没有减预算') })
  })

  it.each(['PAUSED', 'DELETED', null, undefined])('pause_unit whose prior status was %s is refused', prior => {
    const r = planUndo(pauseRun(), pauseSteps(prior), 0)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('暂停之前它就不在投') })
  })

  it('refusal order: source problem beats live-undo count', () => {
    const r = planUndo(run({ status: 'failed' }), budgetSteps(), 5)
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('没有做成') })
  })
})

describe('planUndo happy plans', () => {
  it('adset budget cut restores exactly the pre-AI value (no extra cent)', () => {
    expect(planUndo(run(), budgetSteps(1000, 800), 0)).toEqual({
      ok: true,
      plan: {
        kind: 'budget', sourceRunId: 'run-1', sourceKey: 'ads.cut_unit_budget', level: 'adset',
        entityId: 'adset-1', adAccountId: 'act_1234567890', expectedNowCents: 800, restoreCents: 1000,
      },
    })
  })

  it('campaign budget cut uses campaign_id and level campaign', () => {
    expect(planUndo(campaignRun(), budgetSteps(5000, 4000), 0)).toEqual({
      ok: true,
      plan: {
        kind: 'budget', sourceRunId: 'run-1', sourceKey: 'ads.cut_campaign_budget', level: 'campaign',
        entityId: 'camp-1', adAccountId: 'act_1234567890', expectedNowCents: 4000, restoreCents: 5000,
      },
    })
  })

  it('pause_unit that was ACTIVE gives a resume plan carrying the budget at pause time', () => {
    expect(planUndo(pauseRun(), pauseSteps('ACTIVE'), 0, { cents: 5000 })).toEqual({
      ok: true,
      plan: {
        kind: 'resume', sourceRunId: 'run-1', sourceKey: 'ads.pause_unit', level: 'adset',
        entityId: 'adset-1', adAccountId: 'act_1234567890', expectedNowStatus: 'PAUSED', restoreStatus: 'ACTIVE',
        budgetAtPause: { cents: 5000 },
      },
    })
  })

  it('pause_unit: budget at pause unreadable → refused; list view (unchecked) still plans', () => {
    const missing = planUndo(pauseRun(), pauseSteps('ACTIVE'), 0, 'missing')
    expect(missing.ok).toBe(false)
    expect(!missing.ok && missing.reason).toContain('日预算')
    const view = planUndo(pauseRun(), pauseSteps('ACTIVE'), 0)
    expect(view.ok && view.plan.kind === 'resume' && view.plan.budgetAtPause).toBe('unchecked')
  })

  it('budget facts are ignored for budget cuts', () => {
    expect(planUndo(run(), budgetSteps(), 0, 'missing').ok).toBe(true)
  })

  it('trims ids', () => {
    const r = planUndo(run({ input: { ad_account_id: ' act_1 ', adset_id: ' a ' } }), budgetSteps(), 0)
    expect(r.ok && r.plan.entityId).toBe('a')
    expect(r.ok && r.plan.adAccountId).toBe('act_1')
  })
})

const budgetPlan: UndoPlan = {
  kind: 'budget', sourceRunId: 'run-1', sourceKey: 'ads.cut_unit_budget', level: 'adset',
  entityId: 'adset-1', adAccountId: 'act_1234567890', expectedNowCents: 800, restoreCents: 1000,
}
const campaignPlan: UndoPlan = { ...budgetPlan, sourceKey: 'ads.cut_campaign_budget', level: 'campaign', entityId: 'camp-1' }
const resumePlan: UndoPlan = {
  kind: 'resume', sourceRunId: 'run-1', sourceKey: 'ads.pause_unit', level: 'adset',
  entityId: 'adset-1', adAccountId: 'act_1234567890', expectedNowStatus: 'PAUSED', restoreStatus: 'ACTIVE',
  budgetAtPause: { cents: 5000 },
}
/** 预算在系列上（组上没有日预算）。 */
const resumeCboPlan: UndoPlan = { ...resumePlan, budgetAtPause: { cents: null } }

describe('liveBlock', () => {
  it('budget unchanged since the AI cut → no block', () => {
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 800, status: 'ACTIVE' })).toBeNull()
  })
  it('budget changed by someone after the AI cut → blocked (up or down)', () => {
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 900, status: 'ACTIVE' })).toContain('预算被动过')
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 600, status: 'ACTIVE' })).toContain('预算被动过')
    // already back at the pre-AI value is also "moved", never write again
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 1000, status: 'ACTIVE' })).toContain('预算被动过')
  })
  it('budget plan ignores status', () => {
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 800, status: 'PAUSED' })).toBeNull()
  })
  it('unreadable budget / unreadable object → blocked', () => {
    expect(liveBlock(budgetPlan, { lifetimeBudgetCents: null, dailyBudgetCents: null, status: 'ACTIVE' })).toContain('读不到')
    expect(liveBlock(budgetPlan, null)).toContain('读不到')
    expect(liveBlock(campaignPlan, null)).toContain('读不到')
    expect(liveBlock(resumePlan, null)).toContain('读不到')
  })
  it('resume plan: still PAUSED with the same budget → no block; status moved → blocked', () => {
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 5000, status: 'PAUSED' })).toBeNull()
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 5000, status: 'ACTIVE' })).toContain('状态被动过')
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 5000, status: 'ARCHIVED' })).toContain('状态被动过')
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 5000, status: null })).toContain('状态被动过')
  })
  it('resume plan: budget raised (or lowered, or now unreadable) while paused → blocked', () => {
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 8000, status: 'PAUSED' })).toContain('日预算被动过')
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: 4000, status: 'PAUSED' })).toContain('日预算被动过')
    expect(liveBlock(resumePlan, { lifetimeBudgetCents: null, dailyBudgetCents: null, status: 'PAUSED' })).toContain('日预算被动过')
  })
  it('resume plan with no ad set budget (budget on the campaign): still none → no block; one added → blocked', () => {
    expect(liveBlock(resumeCboPlan, { lifetimeBudgetCents: null, dailyBudgetCents: null, status: 'PAUSED' })).toBeNull()
    expect(liveBlock(resumeCboPlan, { lifetimeBudgetCents: null, dailyBudgetCents: 3000, status: 'PAUSED' })).toContain('日预算被动过')
  })
  it('resume plan: ad set spends from a lifetime budget → blocked (its change during the pause cannot be checked)', () => {
    expect(liveBlock(resumeCboPlan, { lifetimeBudgetCents: 50000, dailyBudgetCents: null, status: 'PAUSED' })).toContain('总预算')
  })
  it('resume plan never checked against the budget at pause → blocked', () => {
    expect(liveBlock({ ...resumePlan, budgetAtPause: 'unchecked' }, { lifetimeBudgetCents: null, dailyBudgetCents: 5000, status: 'PAUSED' })).toContain('没有核对')
  })
})

describe('undoInput / inputMatchesPlan', () => {
  it('adset budget input shape', () => {
    expect(undoInput(budgetPlan, '2026-12-06')).toEqual({
      cycle_date: '2026-12-06', ad_account_id: 'act_1234567890', source_run_id: 'run-1',
      adset_id: 'adset-1', expected_now_cents: 800, restore_cents: 1000,
    })
  })
  it('campaign budget input uses campaign_id, not adset_id', () => {
    const input = undoInput(campaignPlan, '2026-12-06')
    expect(input.campaign_id).toBe('camp-1')
    expect(input).not.toHaveProperty('adset_id')
  })
  it('resume input carries restore_status and the budget at pause time', () => {
    const input = undoInput(resumePlan, '2026-12-06')
    expect(input).toMatchObject({ adset_id: 'adset-1', restore_status: 'ACTIVE', expected_now_cents: 5000 })
    expect(input).not.toHaveProperty('restore_cents')
    expect(undoInput(resumeCboPlan, '2026-12-06')).not.toHaveProperty('expected_now_cents')
  })

  it.each([budgetPlan, campaignPlan, resumePlan, resumeCboPlan])('round trip matches ($sourceKey)', plan => {
    expect(inputMatchesPlan(undoInput(plan, '2026-12-06'), plan)).toBe(true)
  })

  it('every mismatched field is rejected (budget)', () => {
    const base = undoInput(budgetPlan, '2026-12-06')
    for (const [k, v] of [
      ['source_run_id', 'run-2'], ['ad_account_id', 'act_9'], ['adset_id', 'adset-2'],
      ['expected_now_cents', 801], ['restore_cents', 1001],
    ] as const) {
      expect(inputMatchesPlan({ ...base, [k]: v }, budgetPlan), k).toBe(false)
    }
    // a stale card that asks for more money than the source supports
    expect(inputMatchesPlan({ ...base, restore_cents: 1200 }, budgetPlan)).toBe(false)
  })

  it('every mismatched field is rejected (campaign)', () => {
    const base = undoInput(campaignPlan, '2026-12-06')
    expect(inputMatchesPlan({ ...base, campaign_id: 'camp-2' }, campaignPlan)).toBe(false)
    const { campaign_id: _drop, ...noEntity } = base
    expect(inputMatchesPlan({ ...noEntity, adset_id: 'camp-1' }, campaignPlan)).toBe(false)
  })

  it('every mismatched field is rejected (resume)', () => {
    const base = undoInput(resumePlan, '2026-12-06')
    expect(inputMatchesPlan({ ...base, restore_status: 'PAUSED' }, resumePlan)).toBe(false)
    expect(inputMatchesPlan({ ...base, adset_id: 'x' }, resumePlan)).toBe(false)
    expect(inputMatchesPlan({ ...base, source_run_id: 'x' }, resumePlan)).toBe(false)
    expect(inputMatchesPlan({ ...base, ad_account_id: 'x' }, resumePlan)).toBe(false)
    expect(inputMatchesPlan({ ...base, expected_now_cents: 8000 }, resumePlan)).toBe(false)
    const { expected_now_cents: _b, ...noBudget } = base
    expect(inputMatchesPlan(noBudget, resumePlan)).toBe(false)
    expect(inputMatchesPlan(base, resumeCboPlan)).toBe(false)
    expect(inputMatchesPlan(base, { ...resumePlan, budgetAtPause: 'unchecked' })).toBe(false)
  })

  it('a budget input does not match a resume plan and vice versa', () => {
    expect(inputMatchesPlan(undoInput(budgetPlan, 'd'), resumePlan)).toBe(false)
    expect(inputMatchesPlan(undoInput(resumePlan, 'd'), budgetPlan)).toBe(false)
  })

  it('missing numeric fields do not match', () => {
    const { restore_cents: _r, ...rest } = undoInput(budgetPlan, 'd')
    expect(inputMatchesPlan(rest, budgetPlan)).toBe(false)
  })
})
