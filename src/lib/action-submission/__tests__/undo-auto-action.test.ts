import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KernelDeps } from '@/lib/kernel/deps'
import type { UndoPlan } from '@/lib/ads-strategy/auto-actions/undo-plan'

const m = vi.hoisted(() => ({
  runAction: vi.fn(),
  approveAndRun: vi.fn(),
  rejectPendingRun: vi.fn(),
  loadUndoPlan: vi.fn(),
  ensureUndoPolicy: vi.fn(),
  releaseUndoHold: vi.fn(),
  requirePaid: vi.fn(),
  requireAdmin: vi.fn(),
}))

vi.mock('@/lib/kernel/runner', () => ({
  runAction: m.runAction, approveAndRun: m.approveAndRun, rejectPendingRun: m.rejectPendingRun,
}))
vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: m.requirePaid }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: m.requireAdmin }))
vi.mock('@/lib/meta/token-manager', () => ({ getMetaTokenForClient: vi.fn(async () => 'tok') }))
vi.mock('@/lib/ads-strategy/auto-actions/undo-source', () => ({ loadUndoPlan: m.loadUndoPlan }))
vi.mock('@/lib/ads-strategy/auto-actions/undo-live', () => ({ readUndoLive: vi.fn(), undoCapBlock: vi.fn() }))
vi.mock('@/lib/ads-strategy/auto-actions/undo-hold', () => ({
  ensureUndoPolicy: m.ensureUndoPolicy, releaseUndoHold: m.releaseUndoHold,
}))

import {
  PM_ONLY_REASON,
  decideUndo,
  releaseUndoHoldByPm,
  requestUndo,
  requireUndoRequestAccess,
  type UndoIo,
} from '../undo-auto-action'

type Access = Parameters<typeof requestUndo>[1]['access']
const access = (email: string | null | undefined): Access => ({ ok: true, role: 'admin', user: { id: 'u1', email } } as unknown as Access)

const plan: UndoPlan = {
  kind: 'budget', sourceRunId: 'src-1', sourceKey: 'ads.cut_unit_budget', level: 'adset',
  entityId: 'adset-1', adAccountId: 'act_1234567890', expectedNowCents: 800, restoreCents: 1000,
}
const now = new Date('2026-12-06T01:00:00Z')

function io(over: Partial<UndoIo> = {}): UndoIo & { live: ReturnType<typeof vi.fn>; cap: ReturnType<typeof vi.fn> } {
  return {
    live: vi.fn(async () => ({ lifetimeBudgetCents: null, dailyBudgetCents: 800, status: 'ACTIVE' })),
    cap: vi.fn(async () => null),
    now: () => now,
    ...over,
  } as UndoIo & { live: ReturnType<typeof vi.fn>; cap: ReturnType<typeof vi.fn> }
}

/** supabase fake that answers only the one action_runs lookup decideUndo makes. */
function kernelWith(row: Record<string, unknown> | null, error: { message: string } | null = null): KernelDeps {
  const q: Record<string, unknown> = {}
  const eqs: Array<[string, unknown]> = []
  q.select = () => q
  q.eq = (k: string, v: unknown) => { eqs.push([k, v]); return q }
  q.maybeSingle = async () => ({ data: row, error })
  const supabase = { from: (t: string) => { if (t !== 'action_runs') throw new Error(`unexpected table ${t}`); return q } }
  return { supabase, eqs } as unknown as KernelDeps
}

const pendingRow = { id: 'undo-1', status: 'pending_approval', input: { source_run_id: 'src-1' } }

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('ADS_SPEND_APPROVER_EMAILS', 'pm@example.com')
  m.loadUndoPlan.mockResolvedValue({ ok: true, plan })
  m.ensureUndoPolicy.mockResolvedValue(null)
  m.runAction.mockResolvedValue({ kind: 'pending_approval', run: { id: 'undo-1', authorization_decision_id: 'dec-1' }, humanReason: null })
  m.approveAndRun.mockResolvedValue({ kind: 'succeeded', run: { id: 'undo-1' }, humanReason: null, execution: null })
  m.rejectPendingRun.mockResolvedValue({ kind: 'denied', run: { id: 'undo-1' }, humanReason: null })
})
afterEach(() => vi.unstubAllEnvs())

describe('requireUndoRequestAccess', () => {
  it('passes a paid-access failure straight through and does not check admin', async () => {
    m.requirePaid.mockResolvedValue({ ok: false, status: 402, error: 'pay', reason: 'x' })
    expect(await requireUndoRequestAccess('c1')).toMatchObject({ ok: false, status: 402 })
    expect(m.requireAdmin).not.toHaveBeenCalled()
  })
  it('non-internal account → 403', async () => {
    m.requirePaid.mockResolvedValue({ ok: true, user: { id: 'u' } })
    m.requireAdmin.mockResolvedValue({ ok: false })
    expect(await requireUndoRequestAccess('c1')).toMatchObject({ ok: false, status: 403 })
  })
  it('internal account on a paid client → ok', async () => {
    const paid = { ok: true, user: { id: 'u' } }
    m.requirePaid.mockResolvedValue(paid)
    m.requireAdmin.mockResolvedValue({ ok: true })
    expect(await requireUndoRequestAccess('c1')).toBe(paid)
  })
})

describe('requestUndo', () => {
  const kernel = kernelWith(null)
  const run = (i: UndoIo, a: Access = access('FDE@Example.com')) => requestUndo(kernel, { clientId: 'c1', access: a, sourceRunId: 'src-1' }, i)

  it('pending approval → 202 with the ids the card needs; never executes', async () => {
    const r = await run(io())
    expect(r).toMatchObject({ status: 202, wroteMeta: false, undoRunId: 'undo-1', expectedDecisionId: 'dec-1' })
    expect(m.approveAndRun).not.toHaveBeenCalled()
    expect(m.runAction).toHaveBeenCalledTimes(1)
    expect(m.runAction.mock.calls[0][1]).toMatchObject({
      clientId: 'c1', actionKey: 'ads.undo_auto_action', triggeredBy: 'human', triggeredByRef: 'fde@example.com',
      input: {
        cycle_date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), ad_account_id: 'act_1234567890', source_run_id: 'src-1',
        adset_id: 'adset-1', expected_now_cents: 800, restore_cents: 1000,
      },
    })
    expect(m.ensureUndoPolicy).toHaveBeenCalledWith(kernel.supabase, 'c1', 'fde@example.com', now)
  })

  it('each request gets its own idempotency nonce built from source id + time', async () => {
    await run(io())
    expect(m.runAction.mock.calls[0][1].idempotencyNonce).toBe(`src-1:${now.toISOString()}`)
  })

  it('no email on the login → 400, nothing read or written', async () => {
    for (const a of [access(null), access(undefined), access('  '), access('no-at-sign')]) {
      expect((await run(io(), a)).status).toBe(400)
    }
    expect(m.loadUndoPlan).not.toHaveBeenCalled()
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('source not undoable → 409 with the reason, no card', async () => {
    m.loadUndoPlan.mockResolvedValue({ ok: false, reason: '这条已经撤回过' })
    const i = io()
    expect(await run(i)).toMatchObject({ status: 409, reason: '这条已经撤回过', wroteMeta: false })
    expect(i.live).not.toHaveBeenCalled()
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('someone changed the budget after the AI cut → 409, no policy write, no card', async () => {
    const i = io({ live: vi.fn(async () => ({ lifetimeBudgetCents: null, dailyBudgetCents: 900, status: 'ACTIVE' })) })
    const r = await run(i)
    expect(r.status).toBe(409)
    expect(r.reason).toContain('预算被动过')
    expect(m.ensureUndoPolicy).not.toHaveBeenCalled()
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('unreadable platform → 409, no card', async () => {
    const i = io({ live: vi.fn(async () => null) })
    expect((await run(i)).status).toBe(409)
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('daily cap would be exceeded → 409 with the cap reason, no card', async () => {
    const i = io({ cap: vi.fn(async () => '改完会超过这个广告账户的每日上限，没有撤。') })
    expect(await run(i)).toMatchObject({ status: 409, reason: expect.stringContaining('每日上限') })
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('live block is checked before the cap is even read', async () => {
    const i = io({ live: vi.fn(async () => ({ lifetimeBudgetCents: null, dailyBudgetCents: 1, status: 'ACTIVE' })) })
    await run(i)
    expect(i.cap).not.toHaveBeenCalled()
  })

  it('policy refuses (undo rule is not require_approval) → 409, no card', async () => {
    m.ensureUndoPolicy.mockResolvedValue('这个客户「撤回」的规则不是要人批，没有出卡')
    expect(await run(io())).toMatchObject({ status: 409, reason: expect.stringContaining('不是要人批') })
    expect(m.runAction).not.toHaveBeenCalled()
  })

  it('kernel denies / fails → 409 with its human reason, wroteMeta false', async () => {
    m.runAction.mockResolvedValue({ kind: 'denied', run: { id: 'u' }, humanReason: '被拒了' })
    expect(await run(io())).toMatchObject({ status: 409, reason: '被拒了', wroteMeta: false })
    m.runAction.mockResolvedValue({ kind: 'failed', run: { id: 'u' }, humanReason: null })
    expect((await run(io())).status).toBe(409)
  })

  it('pending_approval WITHOUT a decision id is not a usable card → 409', async () => {
    m.runAction.mockResolvedValue({ kind: 'pending_approval', run: { id: 'u', authorization_decision_id: null }, humanReason: null })
    expect((await run(io())).status).toBe(409)
  })

  it('if the kernel somehow ran it straight away it is reported honestly as written (200, wroteMeta)', async () => {
    m.runAction.mockResolvedValue({ kind: 'succeeded', run: { id: 'u' }, humanReason: null })
    expect(await run(io())).toMatchObject({ status: 200, wroteMeta: true, undoRunId: 'u' })
  })
})

describe('decideUndo', () => {
  const base = { clientId: 'c1', sourceRunId: 'src-1', undoRunId: 'undo-1', expectedDecisionId: 'dec-1' } as const
  const approve = (email: string | null, i: UndoIo = io(), kernel: KernelDeps = kernelWith(pendingRow)) =>
    decideUndo(kernel, { ...base, access: access(email), resolution: 'approve' }, i)
  const reject = (email: string | null, kernel: KernelDeps = kernelWith(pendingRow)) =>
    decideUndo(kernel, { ...base, access: access(email), resolution: 'reject', reason: '先不撤' }, io())

  it('no email → 400', async () => {
    expect((await approve(null)).status).toBe(400)
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it.each([
    ['missing row', null],
    ['not pending any more', { ...pendingRow, status: 'succeeded' }],
    ['already denied', { ...pendingRow, status: 'denied' }],
    ['belongs to another source record', { ...pendingRow, input: { source_run_id: 'src-OTHER' } }],
    ['no source in input', { ...pendingRow, input: null }],
    ['row has no id', { status: 'pending_approval', input: { source_run_id: 'src-1' } }],
  ])('pending lookup refuses (%s) → 404, nothing executed', async (_l, row) => {
    for (const email of ['pm@example.com', 'fde@example.com']) {
      expect((await approve(email, io(), kernelWith(row))).status).toBe(404)
      expect((await reject(email, kernelWith(row))).status).toBe(404)
    }
    expect(m.approveAndRun).not.toHaveBeenCalled()
    expect(m.rejectPendingRun).not.toHaveBeenCalled()
  })

  it('looks the run up by client, run id and the undo action key', async () => {
    const kernel = kernelWith(pendingRow) as unknown as { eqs: Array<[string, unknown]> } & KernelDeps
    await approve('pm@example.com', io(), kernel)
    expect(kernel.eqs).toEqual(expect.arrayContaining([['client_id', 'c1'], ['id', 'undo-1'], ['action_key', 'ads.undo_auto_action']]))
  })

  it('a db error on the lookup throws (never silently approves)', async () => {
    await expect(approve('pm@example.com', io(), kernelWith(null, { message: 'down' }))).rejects.toThrow('down')
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it('approve by a non-PM email → 403 PM-only, approveAndRun never called, nothing read', async () => {
    const i = io()
    const r = await approve('fde@example.com', i)
    expect(r).toMatchObject({ status: 403, reason: PM_ONLY_REASON, wroteMeta: false })
    expect(m.approveAndRun).not.toHaveBeenCalled()
    expect(m.loadUndoPlan).not.toHaveBeenCalled()
    expect(i.live).not.toHaveBeenCalled()
  })

  it('approve is refused when the PM list env is empty or unset (fail closed)', async () => {
    vi.stubEnv('ADS_SPEND_APPROVER_EMAILS', '')
    expect((await approve('pm@example.com')).status).toBe(403)
    vi.unstubAllEnvs()
    delete process.env.ADS_SPEND_APPROVER_EMAILS
    expect((await approve('pm@example.com')).status).toBe(403)
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it('approve by the PM → approveAndRun with the expected decision id; success is 200 and wrote Meta', async () => {
    const r = await approve('PM@Example.com')
    expect(m.approveAndRun).toHaveBeenCalledTimes(1)
    expect(m.approveAndRun.mock.calls[0].slice(1)).toEqual(['undo-1', 'pm@example.com', { expectedDecisionId: 'dec-1' }])
    expect(r).toMatchObject({ status: 200, wroteMeta: true, undoRunId: 'undo-1' })
    // the plan is reloaded excluding this undo run itself
    expect(m.loadUndoPlan).toHaveBeenCalledWith(expect.anything(), 'c1', 'src-1', 'undo-1')
  })

  it('PM approves but the budget was changed since the card → 409 and no execution', async () => {
    const i = io({ live: vi.fn(async () => ({ lifetimeBudgetCents: null, dailyBudgetCents: 950, status: 'ACTIVE' })) })
    expect(await approve('pm@example.com', i)).toMatchObject({ status: 409, reason: expect.stringContaining('预算被动过') })
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it('PM approves but the cap now blocks → 409 and no execution', async () => {
    const i = io({ cap: vi.fn(async () => '这位客户的每日上限读不到，没有撤。') })
    expect((await approve('pm@example.com', i)).status).toBe(409)
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it('PM approves but the source is no longer undoable → 409 and no execution', async () => {
    m.loadUndoPlan.mockResolvedValue({ ok: false, reason: '已经撤回过' })
    expect(await approve('pm@example.com')).toMatchObject({ status: 409, reason: '已经撤回过' })
    expect(m.approveAndRun).not.toHaveBeenCalled()
  })

  it('execution outcomes: dead_letter → 502 (wroteMeta follows the apply step), other failures → 409', async () => {
    m.approveAndRun.mockResolvedValue({
      kind: 'dead_letter', run: { id: 'undo-1' }, humanReason: '回读对不上',
      execution: { steps: [{ step_key: 'apply', status: 'succeeded' }, { step_key: 'readback', status: 'failed' }] },
    })
    expect(await approve('pm@example.com')).toMatchObject({ status: 502, wroteMeta: true, reason: '回读对不上' })
    m.approveAndRun.mockResolvedValue({
      kind: 'dead_letter', run: { id: 'undo-1' }, humanReason: null,
      execution: { steps: [{ step_key: 'apply', status: 'failed' }] },
    })
    expect(await approve('pm@example.com')).toMatchObject({ status: 502, wroteMeta: false })
    m.approveAndRun.mockResolvedValue({ kind: 'denied', run: { id: 'undo-1' }, humanReason: '被拒', execution: null })
    expect(await approve('pm@example.com')).toMatchObject({ status: 409, wroteMeta: false, reason: '被拒' })
  })

  it('reject works for a non-PM, passes the decision id, never executes or reads the platform', async () => {
    const r = await reject('fde@example.com')
    expect(r).toMatchObject({ status: 200, wroteMeta: false })
    expect(m.rejectPendingRun).toHaveBeenCalledTimes(1)
    expect(m.rejectPendingRun.mock.calls[0].slice(1)).toEqual(['undo-1', 'fde@example.com', '先不撤', { expectedDecisionId: 'dec-1' }])
    expect(m.approveAndRun).not.toHaveBeenCalled()
    expect(m.loadUndoPlan).not.toHaveBeenCalled()
  })

  it('reject without a reason uses the default text; a non-denied outcome is a 409', async () => {
    await decideUndo(kernelWith(pendingRow), { ...base, access: access('pm@example.com'), resolution: 'reject' }, io())
    expect(m.rejectPendingRun.mock.calls[0][3]).toBe('不撤回')
    m.rejectPendingRun.mockResolvedValue({ kind: 'idempotent_hit', run: { id: 'x' }, humanReason: '已经批过了' })
    expect(await reject('pm@example.com')).toMatchObject({ status: 409, reason: '已经批过了' })
  })
})

describe('releaseUndoHoldByPm', () => {
  const sb = {} as KernelDeps['supabase']
  const release = (email: string | null, actionKey: string) => releaseUndoHoldByPm(sb, { clientId: 'c1', access: access(email), actionKey })

  it('non-PM or no email → 403 and no write', async () => {
    expect((await release('fde@example.com', 'ads.cut_unit_budget')).status).toBe(403)
    expect((await release(null, 'ads.cut_unit_budget')).status).toBe(403)
    expect(m.releaseUndoHold).not.toHaveBeenCalled()
  })

  it.each(['ads.pause_campaign', 'ads.undo_auto_action', 'ads.raise_budget', '', 'whatever'])('non-undoable key %j → 400, no write', async key => {
    expect((await release('pm@example.com', key)).status).toBe(400)
    expect(m.releaseUndoHold).not.toHaveBeenCalled()
  })

  it.each(['ads.cut_unit_budget', 'ads.cut_campaign_budget', 'ads.pause_unit'])('PM releases %s → 200', async key => {
    m.releaseUndoHold.mockResolvedValue('released')
    expect(await release('PM@example.com', key)).toMatchObject({ status: 200, wroteMeta: false })
    expect(m.releaseUndoHold).toHaveBeenCalledWith(sb, { clientId: 'c1', actionKey: key, by: 'pm@example.com' })
  })

  it('released but the client is on observe → 200 and says it still needs approval (does not claim auto)', async () => {
    m.releaseUndoHold.mockResolvedValue('released_still_manual')
    const r = await release('pm@example.com', 'ads.cut_unit_budget')
    expect(r.status).toBe(200)
    expect(JSON.stringify(r)).toContain('仍然要人批')
  })

  it('nothing to release (no mark / wrong mode) → 409', async () => {
    m.releaseUndoHold.mockResolvedValue('not_held')
    expect((await release('pm@example.com', 'ads.cut_unit_budget')).status).toBe(409)
  })
})
