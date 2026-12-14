import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const { verifyApiKeyMock, loadDeskInputsMock } = vi.hoisted(() => ({
  verifyApiKeyMock: vi.fn(),
  loadDeskInputsMock: vi.fn(),
}))

vi.mock('@/lib/auth/api-key-access', () => ({
  extractBearer: (h: string | null) => (h ? h.replace(/^Bearer\s+/i, '') : null),
  verifyApiKey: verifyApiKeyMock,
}))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/desk-device/load', async () => {
  class DeskLoadError extends Error {}
  return { DeskLoadError, loadDeskInputs: loadDeskInputsMock }
})

import { GET } from '../route'
import { resetDeskRateLimit } from '@/lib/desk-device/rate-limit'
import { DeskLoadError } from '@/lib/desk-device/load'

const CLIENT_ID = 'client-1'
const req = () => new NextRequest('https://me.example.test/api/device/v1/state', { headers: { Authorization: 'Bearer me_live_x' } })
const deviceAuth = (keyId = 'k1') => ({ ok: true, auth: { kind: 'client', keyId, clientId: CLIENT_ID, scopes: ['read:device'] } })

function inputs() {
  return {
    businessName: 'Sample Flooring', currency: 'AUD', day: '2026-12-11', localHour: 10,
    leadsToday: 2, spendToday: 30, targetCpl: null, latestLead: null, unreplied: [], now: new Date(),
  }
}

describe('GET /api/device/v1/state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDeskRateLimit()
    verifyApiKeyMock.mockResolvedValue(deviceAuth())
    loadDeskInputsMock.mockResolvedValue(inputs())
  })

  it('returns the device state for a device key, not cached', async () => {
    const res = await GET(req())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toContain('no-store')
    const body = await res.json()
    expect(body).toMatchObject({ business_name: 'Sample Flooring', today: { leads: 2, spend: 30, cpl: 15 }, mood: 'normal' })
    expect(loadDeskInputsMock).toHaveBeenCalledWith({}, CLIENT_ID, expect.any(Date))
  })

  it('rejects a missing or revoked key with 401 and a lookup outage with 503', async () => {
    verifyApiKeyMock.mockResolvedValueOnce({ ok: false, reason: 'not_found_or_revoked' })
    expect((await GET(req())).status).toBe(401)
    verifyApiKeyMock.mockResolvedValueOnce({ ok: false, reason: 'lookup_error' })
    expect((await GET(req())).status).toBe(503)
    expect(loadDeskInputsMock).not.toHaveBeenCalled()
  })

  it('rejects MCP keys and mixed-scope keys', async () => {
    verifyApiKeyMock.mockResolvedValueOnce({ ok: true, auth: { kind: 'client', keyId: 'k', clientId: CLIENT_ID, scopes: ['read:all'] } })
    expect((await GET(req())).status).toBe(403)
    verifyApiKeyMock.mockResolvedValueOnce({ ok: true, auth: { kind: 'client', keyId: 'k', clientId: CLIENT_ID, scopes: ['read:all', 'read:device'] } })
    expect((await GET(req())).status).toBe(403)
    expect(loadDeskInputsMock).not.toHaveBeenCalled()
  })

  it('limits one key to 6 calls a minute without affecting another key', async () => {
    for (let i = 0; i < 6; i++) expect((await GET(req())).status).toBe(200)
    expect((await GET(req())).status).toBe(429)
    verifyApiKeyMock.mockResolvedValueOnce(deviceAuth('k2'))
    expect((await GET(req())).status).toBe(200)
  })

  it('answers 503 when a data source is unavailable instead of showing zeros', async () => {
    loadDeskInputsMock.mockRejectedValueOnce(new DeskLoadError('leads_unavailable'))
    const res = await GET(req())
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: 'leads_unavailable' })
  })
})
