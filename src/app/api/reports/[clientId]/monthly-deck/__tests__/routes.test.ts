import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { makeReport } from '@/lib/reports/__tests__/deck-fixture'

const access = vi.fn()
vi.mock('@/lib/auth/client-access', () => ({ requireOperatorAccess: (...a: unknown[]) => access(...a) }))

const store = vi.hoisted(() => ({
  listDraftsForClient: vi.fn(),
  getDraft: vi.fn(),
  saveOverrides: vi.fn(),
  publishDraft: vi.fn(),
  revokeDraft: vi.fn(),
}))
vi.mock('@/lib/reports/monthly-deck-store', () => store)

import { GET as listGet } from '../route'
import { GET as detailGet, PATCH } from '../[draftId]/route'
import { POST as publish } from '../[draftId]/publish/route'
import { POST as revoke } from '../[draftId]/revoke/route'

const ok = { ok: true, user: { email: 'fde@example.com' }, role: 'admin' }
const denied = { ok: false, status: 403, error: 'Forbidden' }
const ctx = { params: { clientId: 'c1', draftId: 'd1' } }
const json = (body: unknown) =>
  new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  access.mockReset().mockResolvedValue(ok)
  Object.values(store).forEach(f => f.mockReset())
})

describe('FDE-only guard', () => {
  it('every route returns 403 for a non-operator and never touches the store', async () => {
    access.mockResolvedValue(denied)
    const req = json({})
    const results = await Promise.all([
      listGet(req, { params: { clientId: 'c1' } }),
      detailGet(req, ctx),
      PATCH(req, ctx),
      publish(req, ctx),
      revoke(req, ctx),
    ])
    expect(results.map(r => r.status)).toEqual([403, 403, 403, 403, 403])
    Object.values(store).forEach(f => expect(f).not.toHaveBeenCalled())
    expect(access).toHaveBeenCalledWith('c1')
  })
})

describe('detail / patch', () => {
  it('detail is scoped by client id, 404s a foreign draft, and never returns the snapshot raw', async () => {
    store.getDraft.mockResolvedValueOnce(null)
    expect((await detailGet(json({}), ctx)).status).toBe(404)
    expect(store.getDraft).toHaveBeenCalledWith('c1', 'd1')

    store.getDraft.mockResolvedValueOnce({ id: 'd1', client_id: 'c1', status: 'draft', overrides: {}, report_snapshot: makeReport() })
    const body = await (await detailGet(json({}), ctx)).json()
    expect(body.draft.report_snapshot).toBeUndefined()
    expect(body.previewHtml).toContain('<section class="slide')
  })
  it('patch normalises input and 409s when the draft is frozen', async () => {
    store.saveOverrides.mockResolvedValueOnce(true)
    const res = await PATCH(json({ overrides: { coreConclusion: ' hi ', junk: 1 } }), ctx)
    expect(res.status).toBe(200)
    expect(store.saveOverrides).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: 'c1', draftId: 'd1', overrides: { coreConclusion: 'hi' }, email: 'fde@example.com' }),
    )
    store.saveOverrides.mockResolvedValueOnce(false)
    expect((await PATCH(json({ overrides: {} }), ctx)).status).toBe(409)
    expect((await PATCH(json({}), ctx)).status).toBe(400)
  })
})

describe('publish / revoke', () => {
  it('publish stores only the hash, returns the link once, clamps expiry', async () => {
    store.publishDraft.mockResolvedValue(true)
    const res = await publish(json({ expiresInDays: 9999 }), ctx)
    const body = await res.json()
    expect(res.status).toBe(200)
    const token = body.shareUrl.split('/deck/')[1]
    const arg = store.publishDraft.mock.calls[0][0]
    expect(arg.tokenHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(arg)).not.toContain(token)
    const days = (arg.expiresAt.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89)
    expect(days).toBeLessThanOrEqual(90)
  })
  it('publish 409s when already published', async () => {
    store.publishDraft.mockResolvedValue(false)
    const res = await publish(json({}), ctx)
    expect(res.status).toBe(409)
    expect((await res.json()).shareUrl).toBeUndefined()
  })
  it('revoke 409s when nothing is published', async () => {
    store.revokeDraft.mockResolvedValueOnce(true)
    expect((await revoke(json({}), ctx)).status).toBe(200)
    store.revokeDraft.mockResolvedValueOnce(false)
    expect((await revoke(json({}), ctx)).status).toBe(409)
  })
})
