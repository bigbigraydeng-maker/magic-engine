import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ access: vi.fn(), request: vi.fn(), createKernel: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { tag: 'admin' } }))
vi.mock('@/lib/kernel', () => ({ createKernel: m.createKernel }))
vi.mock('@/lib/action-submission/undo-auto-action', () => ({
  requireUndoRequestAccess: m.access, requestUndo: m.request,
}))

import { POST } from './route'

const call = () => POST(new Request('http://x', { method: 'POST' }) as never, { params: { id: 'c1', runId: 'run-9' } })

describe('POST auto-actions/[runId]/undo', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    m.createKernel.mockReturnValue({ kernel: true })
  })

  it('passes access failures through and does nothing else', async () => {
    m.access.mockResolvedValue({ ok: false, status: 403, error: '撤回需要 Magic Lab 内部账号' })
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: '撤回需要 Magic Lab 内部账号' })
    expect(m.request).not.toHaveBeenCalled()
    expect(m.createKernel).not.toHaveBeenCalled()
  })

  it('checks access for the client in the URL and passes ids from the URL only', async () => {
    const acc = { ok: true, user: { email: 'fde@example.com' } }
    m.access.mockResolvedValue(acc)
    m.request.mockResolvedValue({ status: 202, reason: 'r', wroteMeta: false, undoRunId: 'u', expectedDecisionId: 'd' })
    await call()
    expect(m.access).toHaveBeenCalledWith('c1')
    expect(m.createKernel).toHaveBeenCalledWith({ tag: 'admin' })
    expect(m.request).toHaveBeenCalledWith({ kernel: true }, { clientId: 'c1', access: acc, sourceRunId: 'run-9' })
  })

  it.each([202, 409, 400, 200])('returns the lib status %i and body as-is', async status => {
    m.access.mockResolvedValue({ ok: true, user: { email: 'a@b.c' } })
    const result = { status, reason: 'why', wroteMeta: false, undoRunId: 'u', expectedDecisionId: 'd' }
    m.request.mockResolvedValue(result)
    const res = await call()
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual(result)
  })

  it('an unexpected throw is a 500 that says the ad did not change and hides the raw error', async () => {
    m.access.mockResolvedValue({ ok: true, user: { email: 'a@b.c' } })
    m.request.mockRejectedValue(new Error('secret db detail'))
    const res = await call()
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.wroteMeta).toBe(false)
    expect(JSON.stringify(body)).not.toContain('secret')
  })
})
