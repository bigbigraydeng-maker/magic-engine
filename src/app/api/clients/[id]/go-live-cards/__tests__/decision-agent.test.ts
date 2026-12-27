import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ access: vi.fn(), decide: vi.fn(), load: vi.fn(), confirm: vi.fn(), execute: vi.fn() }))
vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: m.access }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/kernel', () => ({ createKernel: () => ({}) }))
vi.mock('@/lib/ads-go-live', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ads-go-live')>()), decideGoLive: m.decide, loadGoLive: m.load,
}))
vi.mock('@/lib/confirmation-card/standing-confirm', () => ({ confirmGoLiveByAgent: m.confirm, STANDING_CONFIRMER: '客户框常设授权' }))
vi.mock('../execute', () => ({ executeConfirmedGoLive: m.execute }))

import { POST } from '../[draftId]/decision/route'

const ID = '11111111-1111-4111-8111-111111111111'
const BODY = { resolution: 'confirm', expectedDecisionId: ID, fingerprint: 'a'.repeat(64), runId: ID }
const NOTE = 'PM 2026-12-27：AI Agent 负责'

function post(body: Record<string, unknown>, agent = true) {
  const req = new Request('http://x', { method: 'POST', headers: agent ? { 'x-me-actor': 'agent' } : {}, body: JSON.stringify(body) })
  return POST(req, { params: { id: ID, draftId: 'draft-1' } })
}

beforeEach(() => {
  vi.clearAllMocks()
  m.access.mockResolvedValue({ ok: true, role: 'admin', allowedClientId: null, user: { id: 'u1', email: 'op@example.com' } })
  m.load.mockResolvedValue({ ok: true, facts: {}, ids: null, reusedSpend: null })
  m.decide.mockResolvedValue({ outcome: 'live' })
})

describe('go-live decision by the AI operator', () => {
  it('refuses a client account that only claims to be an agent', async () => {
    m.access.mockResolvedValue({ ok: true, role: 'client-viewer', allowedClientId: ID, user: { id: 'u2', email: 'c@example.com' } })
    expect((await post({ ...BODY, agentNote: NOTE })).status).toBe(403)
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('refuses without a written basis', async () => {
    expect((await post(BODY)).status).toBe(400)
    expect((await post({ ...BODY, agentNote: '好' })).status).toBe(400)
    expect(m.decide).not.toHaveBeenCalled()
  })

  it('spends under its own basis and credits no person', async () => {
    expect((await post({ ...BODY, agentNote: NOTE })).status).toBe(200)
    const args = m.decide.mock.calls[0][0]
    expect(args.agentConfirm).toBeTypeOf('function')
    await args.settle()
    expect(m.execute.mock.calls[0][0].authority).toMatchObject({ basis: 'agent_go_live', actorEmail: '客户框常设授权', cardRunId: ID })
  })

  it('leaves a person\'s click as it was', async () => {
    expect((await post(BODY, false)).status).toBe(200)
    const args = m.decide.mock.calls[0][0]
    expect(args.agentConfirm).toBeUndefined()
    await args.settle()
    expect(m.execute.mock.calls[0][0].authority).toMatchObject({ basis: 'go_live_card', actorEmail: 'op@example.com' })
  })
})
