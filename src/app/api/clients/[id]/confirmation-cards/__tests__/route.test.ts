import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  requirePaidClientAccess: vi.fn(),
  createKernel: vi.fn(() => ({ name: 'kernel' })),
  issueConfirmationCard: vi.fn(),
  decideConfirmationCard: vi.fn(),
  listConfirmationCards: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/auth/client-access', () => ({
  requirePaidClientAccess: mocks.requirePaidClientAccess,
}))
vi.mock('@/lib/kernel', () => ({ createKernel: mocks.createKernel }))
vi.mock('@/lib/confirmation-card', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/confirmation-card')>()
  return {
    ...actual,
    issueConfirmationCard: mocks.issueConfirmationCard,
    decideConfirmationCard: mocks.decideConfirmationCard,
    listConfirmationCards: mocks.listConfirmationCards,
  }
})
vi.mock('@/lib/confirmation-card/agent-shadow/stats', () => ({
  loadShadowMatchRates: vi.fn(async () => ({
    ads: { decided: 0, matched: 0, rate: null },
    social: { decided: 0, matched: 0, rate: null },
    total: { decided: 0, matched: 0, rate: null },
  })),
}))

import { GO_LIVE_GENERIC_REFUSAL } from '@/lib/ads-go-live/generic-block'
import { GO_LIVE_WHAT, PAUSE_AD_SET_WHAT } from '@/lib/ads-strategy/paused-draft-copy'
import {
  MONEY_GENERIC_REFUSAL_BUDGET,
  MONEY_GENERIC_REFUSAL_PAUSE,
  MONEY_GENERIC_UNREAD,
} from '@/lib/action-submission/money-card-generic-block'
import { GET, POST } from '../route'
import { POST as decidePOST } from '../[runId]/decision/route'

const CLIENT = 'c11e0000-0000-4000-8000-00000000000a'
const RUN = '40000000-0000-4000-8000-000000001111'
const DECISION = 'dec00000-0000-4000-8000-000000000001'
const FINGERPRINT = 'a'.repeat(64)

function access(role: 'admin' | 'client-viewer', allowedClientId: string | null) {
  return {
    ok: true as const,
    user: { email: role === 'admin' ? 'opc@example.com' : 'staff@example.com' },
    role,
    tier: role === 'admin' ? 'admin' as const : 'paid_client' as const,
    allowedClientId,
  }
}

type DbRead = { data: unknown[] | null; error: { message: string } | null }

/** Answers flywheel_actions reads: money-card holds when asked for them, nothing otherwise. */
function fakeDb(moneyRows: unknown[] = [], fail = false) {
  return {
    from: () => {
      const filters = new Map<string, unknown>()
      const read = (): DbRead => {
        if (fail) return { data: null, error: { message: 'down' } }
        return { data: filters.get('action_type') === 'ads.money_card' ? moneyRows : [], error: null }
      }
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { filters.set(column, value); return query },
        order: () => query,
        limit: () => query,
        then: (resolve: (value: DbRead) => unknown) => resolve(read()),
      }
      return query
    },
  }
}

function kernelWithCard(what: string, subjectKey: string, db = fakeDb()) {
  return {
    name: 'kernel',
    supabase: db,
    requireRun: async () => ({
      client_id: CLIENT,
      input: {
        subject_key: subjectKey,
        content_fingerprint: FINGERPRINT,
        what,
        account_label: '演示账户',
        amount_label: '金额读不到',
        date_label: '开始日读不到',
        scope_label: '只开这一条',
        issued_at: '2026-11-10T00:00:00.000Z',
        hard_checks: '[]',
      },
    }),
  }
}

function post(url: string, body: unknown, headers: Record<string, string> = {}) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('confirmation card routes', () => {
  it('does not let client staff or an agent click', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('client-viewer', CLIENT))
    const staff = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'confirm',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(staff.status).toBe(403)
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()

    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    const agent = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'confirm',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }, { 'x-me-actor': 'agent' }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(agent.status).toBe(403)
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()
  })

  it('lets this client\'s FDE confirm, and not as an agent', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue({
      ok: true as const,
      user: { email: 'fde@example.com' },
      role: 'admin' as const,
      tier: 'admin' as const,
      allowedClientId: CLIENT,
    })
    mocks.decideConfirmationCard.mockResolvedValue({ status: 'confirmed' })
    mocks.createKernel.mockReturnValueOnce(kernelWithCard('记下要不要调每周预算', 'weekly-budget'))
    const res = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'decline',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(res.status).toBe(200)
    expect(mocks.decideConfirmationCard).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'kernel' }),
      expect.objectContaining({
        clicker: { kind: 'fde', email: 'fde@example.com', clientId: CLIENT },
      }),
    )
  })

  it('lets OPC confirm through the decision record only', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    mocks.decideConfirmationCard.mockResolvedValue({ status: 'confirmed', what: '记下' })
    mocks.createKernel.mockReturnValueOnce(kernelWithCard('记下要不要调每周预算', 'weekly-budget'))
    const res = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'confirm',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(res.status).toBe(200)
    expect(mocks.decideConfirmationCard).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'kernel' }),
      expect.objectContaining({
        resolution: 'confirm',
        clicker: { kind: 'opc', email: 'opc@example.com' },
      }),
    )
  })

  it('refuses extra fields and chat words before any write', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    const extra = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'confirm',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
        launch: true,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(extra.status).toBe(400)
    const chat = await POST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards`, { resolution: '可以' }),
      { params: { id: CLIENT } },
    )
    expect(chat.status).toBe(400)
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()
    expect(mocks.issueConfirmationCard).not.toHaveBeenCalled()
  })

  it('refuses to authorize a go-live card on the generic decision route', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    const kernel = kernelWithCard(GO_LIVE_WHAT, 'go-live:draft-1')
    mocks.createKernel.mockReturnValueOnce(kernel)
    mocks.createKernel.mockReturnValueOnce(kernel)
    const res = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'confirm',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: GO_LIVE_GENERIC_REFUSAL })
    const decline = await decidePOST(
      post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
        resolution: 'decline',
        expectedDecisionId: DECISION,
        fingerprint: FINGERPRINT,
      }),
      { params: { id: CLIENT, runId: RUN } },
    )
    expect(decline.status).toBe(409)
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()
  })

  it('refuses to confirm or decline a money card here, so its own route can still write', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    const hold = { payload: { kind: 'money_card', lane: 'budget', cardRunId: RUN, status: 'holding' } }
    const kernel = kernelWithCard('记下要不要调每周预算', 'budget:set-1', fakeDb([hold]))
    for (const resolution of ['confirm', 'decline'] as const) {
      mocks.createKernel.mockReturnValueOnce(kernel)
      const res = await decidePOST(
        post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
          resolution,
          expectedDecisionId: DECISION,
          fingerprint: FINGERPRINT,
        }),
        { params: { id: CLIENT, runId: RUN } },
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: MONEY_GENERIC_REFUSAL_BUDGET })
    }
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()
  })

  it('refuses budget and pause-ad-set cards by their wording, and when the ledger cannot be read', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('admin', null))
    const cases = [
      { kernel: kernelWithCard('把广告组 组 的日预算从 10.00 调到 8.00（-20%）', 'budget:set-1'), error: MONEY_GENERIC_REFUSAL_BUDGET },
      { kernel: kernelWithCard(PAUSE_AD_SET_WHAT, 'pause-set:abc'), error: MONEY_GENERIC_REFUSAL_PAUSE },
      { kernel: kernelWithCard('记下要不要调每周预算', 'weekly-budget', fakeDb([], true)), error: MONEY_GENERIC_UNREAD },
    ]
    for (const item of cases) {
      mocks.createKernel.mockReturnValueOnce(item.kernel)
      const res = await decidePOST(
        post(`http://localhost/api/clients/${CLIENT}/confirmation-cards/${RUN}/decision`, {
          resolution: 'confirm',
          expectedDecisionId: DECISION,
          fingerprint: FINGERPRINT,
        }),
        { params: { id: CLIENT, runId: RUN } },
      )
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: item.error })
    }
    expect(mocks.decideConfirmationCard).not.toHaveBeenCalled()
  })

  it('lets staff see the list, with their clicker marked as staff', async () => {
    mocks.requirePaidClientAccess.mockResolvedValue(access('client-viewer', CLIENT))
    mocks.listConfirmationCards.mockResolvedValue([])
    const res = await GET(
      new Request(`http://localhost/api/clients/${CLIENT}/confirmation-cards`),
      { params: { id: CLIENT } },
    )
    expect(res.status).toBe(200)
    expect(mocks.listConfirmationCards).toHaveBeenCalledWith(
      { name: 'kernel' },
      CLIENT,
      { kind: 'client_staff', email: 'staff@example.com' },
    )
  })
})
