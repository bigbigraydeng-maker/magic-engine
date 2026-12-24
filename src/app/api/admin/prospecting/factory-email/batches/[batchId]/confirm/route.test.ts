// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { marker: 'db' } }))
vi.mock('@/lib/prospecting/factory-email/store', () => ({ createFactoryEmailStore: vi.fn(() => ({ marker: 'store' })) }))
vi.mock('@/lib/prospecting/factory-email/service', () => ({ confirmBatch: vi.fn() }))

import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { confirmBatch } from '@/lib/prospecting/factory-email/service'
import { POST } from './route'

const admin = requireGlobalAdmin as ReturnType<typeof vi.fn>
const confirm = confirmBatch as ReturnType<typeof vi.fn>
const BATCH = 'b0000000-0000-4000-8000-000000000001'
const BODY = { resolution: 'confirm', fingerprint: 'a'.repeat(64), confirmCount: 2 }

function post(body: unknown, headers: Record<string, string> = {}, batchId = BATCH) {
  return POST(new Request('https://x.test/api', { method: 'POST', headers, body: JSON.stringify(body) }), { params: { batchId } })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('FACTORY_OUTREACH_CONFIRMER_EMAILS', 'Ray@Example.Test')
  admin.mockResolvedValue({ ok: true, user: { email: 'ray@example.test' } })
  confirm.mockResolvedValue({ ok: true, confirmedBy: 'ray@example.test' })
})
afterEach(() => vi.unstubAllEnvs())

describe('POST factory-email confirm', () => {
  it('stops a caller who is not a global admin before reading anything', async () => {
    admin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await post(BODY)).status).toBe(403)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('hands the gate the signed-in person, the allowlist from the environment and the untouched body', async () => {
    const res = await post(BODY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, confirmedBy: 'ray@example.test' })
    expect(confirm).toHaveBeenCalledWith({ marker: 'store' }, expect.objectContaining({
      batchId: BATCH, body: BODY, allowlist: ['ray@example.test'],
      actor: { email: 'ray@example.test', globalAdmin: true, agentMarked: false },
    }))
  })

  it('marks an agent request as an agent, so the gate can refuse it', async () => {
    await post(BODY, { 'x-me-actor': 'agent' })
    expect(confirm.mock.calls[0][1].actor.agentMarked).toBe(true)
  })

  it('passes an empty allowlist when the environment does not name anyone', async () => {
    vi.stubEnv('FACTORY_OUTREACH_CONFIRMER_EMAILS', '')
    await post(BODY)
    expect(confirm.mock.calls[0][1].allowlist).toEqual([])
  })

  it('returns the gate refusal as it is', async () => {
    confirm.mockResolvedValue({ ok: false, status: 409, reason: 'stale', error: '请重新预览后再确认。' })
    const res = await post(BODY)
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: '请重新预览后再确认。', reason: 'stale' })
  })

  it('answers 404 for a malformed batch id and 503 when the store fails — never "ok"', async () => {
    expect((await post(BODY, {}, 'not-a-uuid')).status).toBe(404)
    confirm.mockRejectedValue(new Error('db down'))
    const res = await post(BODY)
    expect(res.status).toBe(503)
    expect((await res.json()).ok).toBeUndefined()
  })
})
