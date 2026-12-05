import { beforeEach, describe, expect, it, vi } from 'vitest'
import { KernelError } from '@/lib/kernel/errors'

const m = vi.hoisted(() => ({ access: vi.fn(), decide: vi.fn(), createKernel: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { tag: 'admin' } }))
vi.mock('@/lib/kernel', () => ({ createKernel: m.createKernel }))
vi.mock('@/lib/auth/client-access', () => ({ requirePlanApproverAccess: m.access }))
vi.mock('@/lib/action-submission/undo-auto-action', () => ({ decideUndo: m.decide }))

import { POST } from './route'

const UNDO = '0b8f8f0e-1111-4222-8333-444455556666'
const DECISION = '1c9a9a1f-2222-4333-8444-555566667777'
const good = { undoRunId: UNDO, resolution: 'approve', expectedDecisionId: DECISION }
const call = (body: unknown) => POST(
  new Request('http://x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }) as never,
  { params: { id: 'c1', runId: 'run-9' } },
)

describe('POST auto-actions/[runId]/undo/decision', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.createKernel.mockReturnValue({ kernel: true })
    m.access.mockResolvedValue({ ok: true, user: { email: 'pm@example.com' } })
    m.decide.mockResolvedValue({ status: 200, reason: 'ok', wroteMeta: true })
  })

  it('passes access failures through; nothing is parsed or executed', async () => {
    m.access.mockResolvedValue({ ok: false, status: 403, error: 'nope' })
    const res = await call(good)
    expect(res.status).toBe(403)
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('uses the plan-approver access check for the URL client', async () => {
    await call(good)
    expect(m.access).toHaveBeenCalledWith('c1')
  })

  it.each([
    ['not json', 'nope{'],
    ['null', 'null'],
    ['array', '[]'],
    ['missing undoRunId', { resolution: 'approve', expectedDecisionId: DECISION }],
    ['undoRunId not a uuid', { ...good, undoRunId: 'abc' }],
    ['resolution unknown', { ...good, resolution: 'maybe' }],
    ['resolution missing', { undoRunId: UNDO, expectedDecisionId: DECISION }],
    ['reason not text', { ...good, reason: 5 }],
    ['expectedDecisionId missing', { undoRunId: UNDO, resolution: 'approve' }],
    ['expectedDecisionId empty', { ...good, expectedDecisionId: '  ' }],
    ['expectedDecisionId not a uuid', { ...good, expectedDecisionId: 'dec-1' }],
  ])('rejects a bad body (%s) with 400 and never calls the lib', async (_l, body) => {
    const res = await call(body)
    expect(res.status).toBe(400)
    expect(typeof (await res.json()).error).toBe('string')
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('forwards ids from the URL (not the body), trims the decision id and caps reason at 200 chars', async () => {
    const acc = { ok: true, user: { email: 'pm@example.com' } }
    m.access.mockResolvedValue(acc)
    await call({ ...good, resolution: 'reject', expectedDecisionId: `  ${DECISION}  `, reason: 'x'.repeat(500), clientId: 'evil', sourceRunId: 'evil' })
    expect(m.decide).toHaveBeenCalledTimes(1)
    const [kernel, args] = m.decide.mock.calls[0]
    expect(kernel).toEqual({ kernel: true })
    expect(args).toEqual({
      clientId: 'c1', access: acc, sourceRunId: 'run-9',
      undoRunId: UNDO, resolution: 'reject', expectedDecisionId: DECISION, reason: 'x'.repeat(200),
    })
  })

  it('omits reason when none is given', async () => {
    await call(good)
    expect(m.decide.mock.calls[0][1]).not.toHaveProperty('reason')
  })

  it.each([200, 403, 404, 409, 502])('returns the lib status %i and body as-is', async status => {
    const result = { status, reason: 'r', wroteMeta: status === 502 }
    m.decide.mockResolvedValue(result)
    const res = await call(good)
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual(result)
  })

  it('a KernelError becomes 409 with wroteMeta false and the human reason', async () => {
    m.decide.mockRejectedValue(new KernelError('INVALID_INPUT', '加钱审批人不对'))
    const res = await call(good)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ error: '加钱审批人不对', code: 'INVALID_INPUT', wroteMeta: false })
  })

  it('any other throw is a 500 that admits the result is uncertain and leaks nothing', async () => {
    m.decide.mockRejectedValue(new Error('secret db detail'))
    const res = await call(good)
    expect(res.status).toBe(500)
    const text = JSON.stringify(await res.json())
    expect(text).toContain('不确定')
    expect(text).not.toContain('secret')
  })
})
