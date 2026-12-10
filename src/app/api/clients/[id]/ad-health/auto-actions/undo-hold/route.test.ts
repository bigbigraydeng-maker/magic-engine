import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ access: vi.fn(), release: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { tag: 'admin' } }))
vi.mock('@/lib/auth/client-access', () => ({ requirePlanApproverAccess: m.access }))
vi.mock('@/lib/action-submission/undo-auto-action', () => ({ releaseUndoHoldByPm: m.release }))

import { POST } from './route'

const call = (body: unknown) => POST(
  new Request('http://x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }) as never,
  { params: { id: 'c1' } },
)

describe('POST auto-actions/undo-hold', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.access.mockResolvedValue({ ok: true, user: { email: 'pm@example.com' } })
    m.release.mockResolvedValue({ status: 200, reason: 'ok', wroteMeta: false })
  })

  it('passes access failures through and does not touch the rule', async () => {
    m.access.mockResolvedValue({ ok: false, status: 403, error: 'nope' })
    const res = await call({ actionKey: 'ads.cut_unit_budget' })
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: 'nope' })
    expect(m.release).not.toHaveBeenCalled()
  })

  it.each([['not json', 'x{'], ['null', 'null'], ['array', '[]'], ['no key', {}], ['key not text', { actionKey: 5 }], ['key null', { actionKey: null }]])(
    'rejects a bad body (%s) with 400', async (_l, body) => {
      const res = await call(body)
      expect(res.status).toBe(400)
      expect(m.release).not.toHaveBeenCalled()
    })

  it('forwards client from the URL, the action key from the body, and the checked access', async () => {
    const acc = { ok: true, user: { email: 'pm@example.com' } }
    m.access.mockResolvedValue(acc)
    await call({ actionKey: 'ads.cut_unit_budget', clientId: 'evil' })
    expect(m.access).toHaveBeenCalledWith('c1')
    expect(m.release).toHaveBeenCalledWith({ tag: 'admin' }, { clientId: 'c1', access: acc, actionKey: 'ads.cut_unit_budget' })
  })

  it.each([200, 400, 403, 409])('returns the lib status %i and body as-is', async status => {
    const result = { status, reason: 'r', wroteMeta: false }
    m.release.mockResolvedValue(result)
    const res = await call({ actionKey: 'ads.pause_unit' })
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual(result)
  })

  it('a throw is a 500 with a fixed message and no leak', async () => {
    m.release.mockRejectedValue(new Error('secret db detail'))
    const res = await call({ actionKey: 'ads.pause_unit' })
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('secret')
  })
})
