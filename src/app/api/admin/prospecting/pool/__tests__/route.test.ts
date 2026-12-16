import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireGlobalAdmin: vi.fn(),
  listPool: vi.fn(),
  importContacted: vi.fn(),
  applyHumanAction: vi.fn(),
}))

vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/prospecting/pool/admin', () => ({
  listPool: mocks.listPool,
  importContacted: mocks.importContacted,
  applyHumanAction: mocks.applyHumanAction,
}))

import { GET, POST } from '../route'
import { PATCH } from '../[id]/route'

const ID = '123e4567-e89b-12d3-a456-426614174000'
const admin = { ok: true as const, user: { email: 'admin@test.com' } }
const denied = { ok: false as const, status: 403 as const, error: 'Forbidden — scoped admins cannot use it' }

function req(method: string, body?: unknown, url = 'http://localhost:3001/api/admin/prospecting/pool') {
  return new NextRequest(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireGlobalAdmin.mockResolvedValue(admin)
})

describe('pool admin API', () => {
  it('a scoped demo admin (or anyone not a global admin) gets 403 on every verb and nothing is read or written', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue(denied)
    expect((await GET(req('GET'))).status).toBe(403)
    expect((await POST(req('POST', { lines: ['a.example'] }))).status).toBe(403)
    expect((await PATCH(req('PATCH', { action: 'keep' }), ctx(ID))).status).toBe(403)
    expect(mocks.listPool).not.toHaveBeenCalled()
    expect(mocks.importContacted).not.toHaveBeenCalled()
    expect(mocks.applyHumanAction).not.toHaveBeenCalled()
  })

  it('GET returns the list; a missing table is a normal answer, not an error', async () => {
    mocks.listPool.mockResolvedValue({ tableMissing: true, rows: [], counts: {}, spentTodayUsd: 0 })
    const res = await GET(req('GET'))
    expect(res.status).toBe(200)
    expect((await res.json()).tableMissing).toBe(true)
  })

  it('POST validates the body and records who imported', async () => {
    expect((await POST(req('POST', { lines: 'a.example' }))).status).toBe(400)
    mocks.importContacted.mockResolvedValue({ imported: 1, skipped: 0 })
    const res = await POST(req('POST', { lines: ['https://a.example'] }))
    expect(res.status).toBe(200)
    expect(mocks.importContacted).toHaveBeenCalledWith(['https://a.example'], 'admin@test.com')
  })

  it('PATCH accepts only the four actions and a real id', async () => {
    expect((await PATCH(req('PATCH', { action: 'delete' }), ctx(ID))).status).toBe(400)
    expect((await PATCH(req('PATCH', { action: 'keep' }), ctx('../../x'))).status).toBe(400)
    mocks.applyHumanAction.mockResolvedValue({ ok: true })
    expect((await PATCH(req('PATCH', { action: 'refused', note: 'asked us to stop' }), ctx(ID))).status).toBe(200)
    expect(mocks.applyHumanAction).toHaveBeenCalledWith(ID, 'refused', 'admin@test.com', 'asked us to stop')
  })
})
