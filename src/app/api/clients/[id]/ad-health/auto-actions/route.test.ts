import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ access: vi.fn(), load: vi.fn() }))
vi.mock('@/lib/auth/client-access', () => ({ requireOperatorAccess: m.access }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/ads-strategy/auto-actions/load', () => ({ loadAutoActions: m.load }))

import { GET } from './route'

const call = () => GET(new Request('http://x') as never, { params: { id: 'c1' } })

describe('GET ad-health/auto-actions', () => {
  beforeEach(() => {
    m.access.mockReset()
    m.load.mockReset()
  })

  it('passes through access failures and does not read', async () => {
    m.access.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await call()).status).toBe(403)
    expect(m.load).not.toHaveBeenCalled()
  })

  it('returns the records for an operator', async () => {
    m.access.mockResolvedValue({ ok: true, role: 'admin' })
    m.load.mockResolvedValueOnce({ records: [{ runId: 'r1' }], truncated: false })
    const res = await call()
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.records).toHaveLength(1)
    expect(body.records[0].runId).toBe('r1')
    expect(body.truncated).toBe(false)
  })

  it('hides the raw error on a failed read', async () => {
    m.access.mockResolvedValue({ ok: true, role: 'admin' })
    m.load.mockRejectedValueOnce(new Error('relation missing'))
    const res = await call()
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('relation missing')
  })
})
