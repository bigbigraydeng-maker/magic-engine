import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityStepContext } from '@/lib/kernel/types'
import { createFakeSupabase } from '@/lib/kernel/__tests__/fake-supabase'
import type { RawRunRow, RawStepRow } from '@/lib/ads-strategy/auto-actions/records'
import { planUndo, undoInput, type PausedBudgetFact, type UndoPlan } from '@/lib/ads-strategy/auto-actions/undo-plan'

const m = vi.hoisted(() => ({
  getAdSetStatus: vi.fn(),
  setAdSetDailyBudget: vi.fn(),
  setAdSetStatus: vi.fn(),
  getCampaignDetails: vi.fn(),
  setCampaignDailyBudget: vi.fn(),
  getRegisteredAccountIds: vi.fn(),
  findOtherClientRegistrations: vi.fn(),
  loadUndoSource: vi.fn(),
  applyUndoHold: vi.fn(),
  releaseHoldOfFailedUndo: vi.fn(),
  loadMoneyBudgetLive: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/meta/adsets', () => ({
  getAdSetStatus: m.getAdSetStatus, setAdSetDailyBudget: m.setAdSetDailyBudget, setAdSetStatus: m.setAdSetStatus,
}))
vi.mock('@/lib/meta/campaign-management', () => ({ getCampaignDetails: m.getCampaignDetails }))
vi.mock('@/lib/meta/campaign-writes', () => ({ setCampaignDailyBudget: m.setCampaignDailyBudget }))
vi.mock('@/lib/meta/campaign-ownership', () => ({ getRegisteredAccountIds: m.getRegisteredAccountIds }))
vi.mock('@/lib/meta/ad-account-binding', async () => {
  const actual = await vi.importActual<typeof import('@/lib/meta/ad-account-binding')>('@/lib/meta/ad-account-binding')
  return { ...actual, findOtherClientRegistrations: m.findOtherClientRegistrations }
})
vi.mock('@/lib/ads-strategy/auto-actions/undo-source', () => ({ loadUndoSource: m.loadUndoSource }))
vi.mock('@/lib/ads-strategy/auto-actions/undo-hold', () => ({
  applyUndoHold: m.applyUndoHold, releaseHoldOfFailedUndo: m.releaseHoldOfFailedUndo,
}))
vi.mock('@/lib/ads-budget-card/money-live', () => ({ loadMoneyBudgetLive: m.loadMoneyBudgetLive }))
vi.mock('../common', async () => {
  const actual = await vi.importActual<typeof import('../common')>('../common')
  return { ...actual, makeSnapshotPreStep: vi.fn(() => vi.fn()), requireMetaToken: vi.fn(async () => 'tok') }
})

import { createUndoAutoActionCapability } from '../undo-auto-action'

const ACCOUNT = 'act_1234567890'

function sourceRun(actionKey: string): RawRunRow {
  const entity = actionKey === 'ads.cut_campaign_budget' ? { campaign_id: '123456789' } : { adset_id: 'adset-1' }
  return {
    id: 'src-1', action_key: actionKey, input: { ad_account_id: ACCOUNT, ...entity, after_cents: 800 },
    evidence: {}, rationale: null, status: 'succeeded', triggered_by: 'system', last_error: null,
    created_at: '2026-12-01T00:00:00Z', finished_at: '2026-12-01T00:01:00Z',
  }
}

function sourceSteps(actionKey: string): RawStepRow[] {
  const output = actionKey === 'ads.pause_unit'
    ? { applied: true, prior_effective_status: 'ACTIVE' }
    : { applied: true, prior_daily_budget_cents: 1000, new_daily_budget_cents: 800 }
  return [
    { run_id: 'src-1', step_key: 'apply', status: 'succeeded', output, verification: {} },
    { run_id: 'src-1', step_key: 'readback', status: 'succeeded', output: {}, verification: { passed: true } },
  ]
}

/** 暂停那条默认：组上没有日预算（预算在系列上），跟 adsetLive(undefined) 对得上。 */
function setup(
  actionKey: 'ads.cut_unit_budget' | 'ads.cut_campaign_budget' | 'ads.pause_unit',
  pausedBudget: PausedBudgetFact = actionKey === 'ads.pause_unit' ? { cents: null } : 'unchecked',
) {
  const run = sourceRun(actionKey)
  const steps = sourceSteps(actionKey)
  const planned = planUndo(run, steps, 0, pausedBudget)
  if (!planned.ok) throw new Error(planned.reason)
  m.loadUndoSource.mockResolvedValue({ run, steps, liveUndoCount: 0, pausedBudget })
  return planned.plan
}

function stepFor(plan: UndoPlan, over: Partial<CapabilityStepContext> = {}, input?: Record<string, unknown>): CapabilityStepContext {
  return {
    ctx: { clientId: 'client-a', runId: 'undo-1' } as CapabilityStepContext['ctx'],
    stepKey: 'apply', attempt: 1, idempotencyKey: 'k', priorOutputs: {},
    runInput: input ?? undoInput(plan, '2026-12-06'),
    ...over,
  }
}

const adsetLive = (daily_budget: string | undefined, status = 'ACTIVE') =>
  ({ id: 'adset-1', name: 'x', status, daily_budget, account_id: ACCOUNT })
const campaignLive = (daily_budget: string | undefined, status = 'ACTIVE') =>
  ({ id: '123456789', name: 'x', status, daily_budget, account_id: ACCOUNT })

/** account/client caps leave plenty of room unless a test overrides. */
function capRoom(over: Record<string, unknown> = {}) {
  m.loadMoneyBudgetLive.mockResolvedValue({
    countedInLive: true, currentCents: 800,
    accountLiveCents: 5000, accountCapCents: 20000, otherAccountsLiveCents: 0, clientCapCents: 50000, ...over,
  })
}

const cap = createUndoAutoActionCapability(createFakeSupabase({}), { recheckMs: 0 })

beforeEach(() => {
  vi.resetAllMocks()
  m.setAdSetDailyBudget.mockResolvedValue(true)
  m.setAdSetStatus.mockResolvedValue(true)
  m.setCampaignDailyBudget.mockResolvedValue(true)
  m.getRegisteredAccountIds.mockResolvedValue({ ids: [ACCOUNT], error: null })
  m.findOtherClientRegistrations.mockResolvedValue([])
  m.applyUndoHold.mockResolvedValue('held')
  capRoom()
})

describe('capability shape', () => {
  it('registers the four steps and a rollback', () => {
    expect(cap.actionKey).toBe('ads.undo_auto_action')
    expect(Object.keys(cap.steps).sort()).toEqual(['apply', 'hold', 'readback', 'snapshot_pre'])
    expect(cap.rollback).toBeTypeOf('function')
  })
})

describe('hold step', () => {
  it('puts the SOURCE action key on hold for this client before any platform write', async () => {
    const plan = setup('ads.cut_unit_budget')
    const r = await cap.steps.hold(stepFor(plan))
    expect(m.applyUndoHold).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      clientId: 'client-a', actionKey: 'ads.cut_unit_budget', sourceRunId: 'src-1', undoRunId: 'undo-1',
    }))
    expect(r.output).toEqual({ source_key: 'ads.cut_unit_budget', hold: 'held' })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('a hold failure fails the step (no silent continue)', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.applyUndoHold.mockRejectedValue(new Error('写失败'))
    await expect(cap.steps.hold(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_STATE' })
  })

  it('refuses (no hold) when the card input no longer matches the source', async () => {
    const plan = setup('ads.cut_unit_budget')
    await expect(cap.steps.hold(stepFor(plan, {}, { ...undoInput(plan, 'd'), restore_cents: 1200 }))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.applyUndoHold).not.toHaveBeenCalled()
  })
})

describe('apply step · adset budget', () => {
  it('writes exactly the pre-AI value (1000), reads source with this undo run excluded, and reports it', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    const r = await cap.steps.apply(stepFor(plan))
    expect(m.loadUndoSource).toHaveBeenCalledWith(expect.anything(), 'client-a', 'src-1', 'undo-1')
    expect(m.setAdSetDailyBudget).toHaveBeenCalledTimes(1)
    expect(m.setAdSetDailyBudget).toHaveBeenCalledWith('adset-1', 'tok', 1000)
    expect(r.output).toEqual({
      applied: true, source_run_id: 'src-1', source_key: 'ads.cut_unit_budget',
      prior_daily_budget_cents: 800, restored_daily_budget_cents: 1000,
    })
  })

  it.each(['900', '600', '1000'])('someone changed the budget to %s after the AI cut → refuses, no write', async live => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive(live))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT', retryable: false })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it.each([undefined, '', 'abc'])('unreadable live budget (%s) → refuses, no write', async live => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive(live))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('object not readable or under a different ad account → refuses, no write', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(null)
    await expect(cap.steps.apply(stepFor(plan))).rejects.toThrow()
    m.getAdSetStatus.mockResolvedValue({ ...adsetLive('800'), account_id: 'act_9999999999' })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toThrow()
    m.getAdSetStatus.mockResolvedValue({ ...adsetLive('800'), id: 'other' })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toThrow()
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('raising would break the daily cap → refuses with the cap reason, no write', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    capRoom({ accountLiveCents: 20000, accountCapCents: 20000 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT', humanReason: expect.stringContaining('撤') })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('client-wide cap exceeded → refuses', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    capRoom({ accountLiveCents: 5000, otherAccountsLiveCents: 45000, clientCapCents: 50000 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('cap numbers unreadable / cap lookup throws → refuses (fail closed)', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    capRoom({ accountCapCents: null })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    m.loadMoneyBudgetLive.mockRejectedValue(new Error('boom'))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('object not counted in the live total (not delivering) → cap does not block', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    capRoom({ countedInLive: false, accountCapCents: null })
    await cap.steps.apply(stepFor(plan))
    expect(m.setAdSetDailyBudget).toHaveBeenCalledWith('adset-1', 'tok', 1000)
  })

  it('card input that does not match the reloaded plan → refuses before touching the platform', async () => {
    const plan = setup('ads.cut_unit_budget')
    for (const bad of [{ restore_cents: 1200 }, { expected_now_cents: 700 }, { source_run_id: 'src-2' }, { adset_id: 'adset-9' }, { ad_account_id: 'act_5555555555' }]) {
      await expect(cap.steps.apply(stepFor(plan, {}, { ...undoInput(plan, 'd'), ...bad }))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    }
    expect(m.getAdSetStatus).not.toHaveBeenCalled()
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('source record missing / no longer undoable → refuses', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.loadUndoSource.mockResolvedValue(null)
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    const run = { ...sourceRun('ads.cut_unit_budget'), status: 'failed' }
    m.loadUndoSource.mockResolvedValue({ run, steps: sourceSteps('ads.cut_unit_budget'), liveUndoCount: 0 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    // another undo already live for the same source
    m.loadUndoSource.mockResolvedValue({ run: sourceRun('ads.cut_unit_budget'), steps: sourceSteps('ads.cut_unit_budget'), liveUndoCount: 1 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('source read failing is retryable, not a refusal', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.loadUndoSource.mockRejectedValue(new Error('db down'))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ retryable: true })
  })

  it('platform refuses the write → apply fails, never reports applied', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
    m.setAdSetDailyBudget.mockResolvedValue(false)
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_STATE' })
    expect(m.setAdSetDailyBudget).toHaveBeenCalledTimes(1)
  })
})

describe('apply step · campaign budget', () => {
  it('restores the campaign to the pre-AI value via the source rollback', async () => {
    const plan = setup('ads.cut_campaign_budget')
    m.getCampaignDetails.mockResolvedValue(campaignLive('800'))
    const r = await cap.steps.apply(stepFor(plan))
    expect(m.setCampaignDailyBudget).toHaveBeenCalledWith('123456789', 'tok', 1000)
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
    expect(r.output).toMatchObject({ source_key: 'ads.cut_campaign_budget', restored_daily_budget_cents: 1000 })
  })

  it('campaign budget moved after the AI cut → no write', async () => {
    const plan = setup('ads.cut_campaign_budget')
    m.getCampaignDetails.mockResolvedValue(campaignLive('950'))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setCampaignDailyBudget).not.toHaveBeenCalled()
  })
})

describe('apply step · resume paused ad set', () => {
  it('still PAUSED → re-activates exactly this ad set', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'PAUSED'))
    capRoom({ currentCents: 0 })
    const r = await cap.steps.apply(stepFor(plan))
    expect(m.setAdSetStatus).toHaveBeenCalledWith('adset-1', 'tok', 'ACTIVE')
    expect(r.output).toMatchObject({ prior_status: 'PAUSED', restored_status: 'ACTIVE' })
  })

  it('someone already re-activated it (or archived it) → no write', async () => {
    const plan = setup('ads.pause_unit')
    for (const status of ['ACTIVE', 'ARCHIVED']) {
      m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, status))
      await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    }
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })

  it('ad set had its own budget at pause and still has it → re-activates; the card carried that budget', async () => {
    const plan = setup('ads.pause_unit', { cents: 3000 })
    expect(undoInput(plan, 'd')).toMatchObject({ expected_now_cents: 3000 })
    m.getAdSetStatus.mockResolvedValue(adsetLive('3000', 'PAUSED'))
    capRoom({ currentCents: 3000 })
    await cap.steps.apply(stepFor(plan))
    expect(m.setAdSetStatus).toHaveBeenCalledWith('adset-1', 'tok', 'ACTIVE')
  })

  it('budget raised while paused → no write (re-opening would spend more than before the AI paused it)', async () => {
    const plan = setup('ads.pause_unit', { cents: 3000 })
    m.getAdSetStatus.mockResolvedValue(adsetLive('9000', 'PAUSED'))
    capRoom({ currentCents: 9000 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })

  it('budget at pause unreadable → refuses before touching the platform', async () => {
    const plan = setup('ads.pause_unit', { cents: 3000 })
    m.loadUndoSource.mockResolvedValue({ run: sourceRun('ads.pause_unit'), steps: sourceSteps('ads.pause_unit'), liveUndoCount: 0, pausedBudget: 'missing' })
    m.getAdSetStatus.mockResolvedValue(adsetLive('3000', 'PAUSED'))
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })

  it('card made before the budget check (no budget in input) does not match → refuses', async () => {
    const plan = setup('ads.pause_unit', { cents: 3000 })
    const { expected_now_cents: _b, ...old } = undoInput(plan, 'd')
    await expect(cap.steps.apply(stepFor(plan, {}, old))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })

  it('ad set spends from a lifetime budget → no write', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue({ ...adsetLive(undefined, 'PAUSED'), lifetime_budget: '50000' })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })

  it('Meta returns daily_budget "0" for an ad set without its own budget → same as none (matches the snapshot), re-activates', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue({ ...adsetLive('0', 'PAUSED'), lifetime_budget: '0' })
    capRoom({ currentCents: 0 })
    await cap.steps.apply(stepFor(plan))
    expect(m.setAdSetStatus).toHaveBeenCalledWith('adset-1', 'tok', 'ACTIVE')
  })

  it('re-opening would exceed the cap → no write', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'PAUSED'))
    capRoom({ currentCents: 3000, accountLiveCents: 20000, accountCapCents: 20000 })
    await expect(cap.steps.apply(stepFor(plan))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })
})

describe('readback step', () => {
  const output = { applied: true }

  it('passes only when live equals the restored (pre-AI) value', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('1000'))
    const r = await cap.steps.readback(stepFor(plan, { stepKey: 'readback', priorOutputs: { apply: output } }))
    expect(r.verification?.passed).toBe(true)
    expect(r.output).toMatchObject({ daily_budget_now: 1000 })
  })

  it.each(['800', '1001', '999'])('live %s (platform clamped / drifted) → verification fails', async live => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive(live))
    const r = await cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))
    expect(r.verification?.passed).toBe(false)
    expect(r.verification?.failure_reason).toContain('daily_budget')
  })

  it('campaign readback checks the campaign budget', async () => {
    const plan = setup('ads.cut_campaign_budget')
    m.getCampaignDetails.mockResolvedValue(campaignLive('1000'))
    expect((await cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))).verification?.passed).toBe(true)
    m.getCampaignDetails.mockResolvedValue(campaignLive('800'))
    expect((await cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))).verification?.passed).toBe(false)
  })

  it('resume readback checks status ACTIVE', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'ACTIVE'))
    expect((await cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))).verification?.passed).toBe(true)
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'PAUSED'))
    expect((await cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))).verification?.passed).toBe(false)
  })

  it('unreadable platform → retryable error (no false pass)', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(null)
    await expect(cap.steps.readback(stepFor(plan, { stepKey: 'readback' }))).rejects.toMatchObject({ retryable: true })
  })

  it('input without numbers / ids is rejected', async () => {
    const plan = setup('ads.cut_unit_budget')
    await expect(cap.steps.readback(stepFor(plan, {}, { source_run_id: 'src-1', adset_id: 'a', ad_account_id: ACCOUNT }))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(cap.steps.readback(stepFor(plan, {}, { source_run_id: 'src-1' }))).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})

describe('rollback of the undo itself', () => {
  const applied = { apply: { applied: true } }

  it('apply never wrote and no hold was put on → noop, no platform call', async () => {
    const plan = setup('ads.cut_unit_budget')
    const r = await cap.rollback!(stepFor(plan), { apply: { applied: false } })
    expect(r).toMatchObject({ ok: true, rollbackKind: 'noop' })
    expect(await cap.rollback!(stepFor(plan), {})).toMatchObject({ ok: true, rollbackKind: 'noop' })
    expect(m.getAdSetStatus).not.toHaveBeenCalled()
    expect(m.releaseHoldOfFailedUndo).not.toHaveBeenCalled()
  })

  describe('undo failed before writing, but its hold was put on', () => {
    const heldOnly = { hold: { source_key: 'ads.cut_unit_budget', hold: 'held' } }

    it('platform still shows the AI value → lifts only this undo run\'s hold', async () => {
      const plan = setup('ads.cut_unit_budget')
      m.getAdSetStatus.mockResolvedValue(adsetLive('800'))
      m.releaseHoldOfFailedUndo.mockResolvedValue('released')
      const r = await cap.rollback!(stepFor(plan), heldOnly)
      expect(r).toMatchObject({ ok: true, rollbackKind: 'noop', detail: { hold_released: true } })
      expect(m.releaseHoldOfFailedUndo).toHaveBeenCalledWith(expect.anything(), {
        clientId: 'client-a', actionKey: 'ads.cut_unit_budget', undoRunId: 'undo-1',
      })
      expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
    })

    it('platform already shows the restored value (the write may have landed) → keeps the hold', async () => {
      const plan = setup('ads.cut_unit_budget')
      m.getAdSetStatus.mockResolvedValue(adsetLive('1000'))
      expect(await cap.rollback!(stepFor(plan), heldOnly)).toMatchObject({ ok: true, detail: { hold_released: false } })
      expect(m.releaseHoldOfFailedUndo).not.toHaveBeenCalled()
    })

    it('first read shows the AI value but the second read shows the restored value (platform lag) → keeps the hold', async () => {
      const plan = setup('ads.cut_unit_budget')
      m.getAdSetStatus.mockResolvedValueOnce(adsetLive('800')).mockResolvedValueOnce(adsetLive('1000'))
      expect(await cap.rollback!(stepFor(plan), heldOnly)).toMatchObject({ ok: true, detail: { hold_released: false } })
      expect(m.getAdSetStatus).toHaveBeenCalledTimes(2)
      expect(m.releaseHoldOfFailedUndo).not.toHaveBeenCalled()
    })

    it('platform unreadable → keeps the hold', async () => {
      const plan = setup('ads.cut_unit_budget')
      m.getAdSetStatus.mockRejectedValue(new Error('timeout'))
      expect(await cap.rollback!(stepFor(plan), heldOnly)).toMatchObject({ ok: true, detail: { hold_released: false } })
      m.getAdSetStatus.mockResolvedValue(null)
      expect(await cap.rollback!(stepFor(plan), heldOnly)).toMatchObject({ ok: true, detail: { hold_released: false } })
      expect(m.releaseHoldOfFailedUndo).not.toHaveBeenCalled()
    })

    it('hold step reported it did not put anything on → nothing to lift', async () => {
      const plan = setup('ads.cut_unit_budget')
      for (const hold of ['already_manual', 'no_rule']) {
        expect(await cap.rollback!(stepFor(plan), { hold: { source_key: 'ads.cut_unit_budget', hold } })).toMatchObject({ ok: true, rollbackKind: 'noop' })
      }
      expect(m.releaseHoldOfFailedUndo).not.toHaveBeenCalled()
    })
  })

  it('live equals the restored value → writes back the AI value (800)', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('1000'))
    const r = await cap.rollback!(stepFor(plan), applied)
    expect(r).toMatchObject({ ok: true, rollbackKind: 'provider_native' })
    expect(m.setAdSetDailyBudget).toHaveBeenCalledWith('adset-1', 'tok', 800)
  })

  it('live differs from the restored value (someone changed it after our undo) → does NOT revert', async () => {
    const plan = setup('ads.cut_unit_budget')
    for (const live of ['1200', '800', '999']) {
      m.getAdSetStatus.mockResolvedValue(adsetLive(live))
      const r = await cap.rollback!(stepFor(plan), applied)
      expect(r.ok).toBe(false)
      expect(r.failure_reason).toContain('没有改回')
    }
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('live unreadable → does not revert', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(null)
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(false)
    expect(m.setAdSetDailyBudget).not.toHaveBeenCalled()
  })

  it('platform refuses the revert → ok false', async () => {
    const plan = setup('ads.cut_unit_budget')
    m.getAdSetStatus.mockResolvedValue(adsetLive('1000'))
    m.setAdSetDailyBudget.mockResolvedValue(false)
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(false)
  })

  it('campaign: reverts to the AI value only when live is the restored value', async () => {
    const plan = setup('ads.cut_campaign_budget')
    m.getCampaignDetails.mockResolvedValue(campaignLive('1000'))
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(true)
    expect(m.setCampaignDailyBudget).toHaveBeenCalledWith('123456789', 'tok', 800)
    m.setCampaignDailyBudget.mockClear()
    m.getCampaignDetails.mockResolvedValue(campaignLive('1100'))
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(false)
    expect(m.setCampaignDailyBudget).not.toHaveBeenCalled()
  })

  it('resume: pauses again only while it is ACTIVE', async () => {
    const plan = setup('ads.pause_unit')
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'ACTIVE'))
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(true)
    expect(m.setAdSetStatus).toHaveBeenCalledWith('adset-1', 'tok', 'PAUSED')
    m.setAdSetStatus.mockClear()
    m.getAdSetStatus.mockResolvedValue(adsetLive(undefined, 'ARCHIVED'))
    expect((await cap.rollback!(stepFor(plan), applied)).ok).toBe(false)
    expect(m.setAdSetStatus).not.toHaveBeenCalled()
  })
})
