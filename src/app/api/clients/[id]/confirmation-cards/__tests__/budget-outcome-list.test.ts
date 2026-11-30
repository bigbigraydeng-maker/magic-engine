/** 刷新后读到的那份列表：改好了的预算卡不能还写「这件事还没有开始做」。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ list: vi.fn(), outcomes: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/auth/client-access', () => ({
  requirePaidClientAccess: vi.fn(async () => ({
    ok: true, user: { email: 'opc@example.com' }, role: 'admin', tier: 'admin', allowedClientId: null,
  })),
}))
vi.mock('@/lib/kernel', () => ({ createKernel: vi.fn(() => ({ supabase: {} })) }))
vi.mock('@/lib/confirmation-card', async (original) => ({
  ...await original<typeof import('@/lib/confirmation-card')>(),
  listConfirmationCards: mocks.list,
}))
vi.mock('@/lib/action-submission/budget-outcome', () => ({ budgetOutcomes: mocks.outcomes }))
vi.mock('@/lib/ads-strategy/paused-draft-submit', () => ({ pausedDraftResultLines: vi.fn(async () => new Map()) }))
vi.mock('@/lib/ads-creative-card/hold-display', () => ({ addCreativeListExtrasByRunId: vi.fn(async () => new Map()) }))
vi.mock('@/lib/ads-strategy/video-upload-card', () => ({ videoUploadDetailsByRunId: vi.fn(async () => new Map()) }))

import { GET } from '../route'

const CLIENT = 'c11e0000-0000-4000-8000-00000000000a'
const CARD = { runId: 'run-1', status: 'confirmed', statusLine: 'opc@example.com 点了确认。这件事还没有开始做。' }

async function cards() {
  const res = await GET(new Request('https://x.test'), { params: { id: CLIENT } })
  return ((await res.json()) as { cards: Array<Record<string, unknown>> }).cards
}

beforeEach(() => { mocks.list.mockResolvedValue([CARD]) })

describe('confirmation card list', () => {
  it('replaces the not-started line with the recorded result', async () => {
    const outcome = { state: 'done', line: '已改好：每天从 200.00 改到 160.00，Meta 读回 160.00。' }
    mocks.outcomes.mockResolvedValue(new Map([['run-1', outcome]]))
    const [card] = await cards()
    expect(card.statusLine).toBe(outcome.line)
    expect(card.budgetOutcome).toEqual(outcome)
    expect(mocks.outcomes).toHaveBeenCalledWith({}, CLIENT, [CARD])
  })

  it('leaves other cards as they were', async () => {
    mocks.outcomes.mockResolvedValue(new Map())
    const [card] = await cards()
    expect(card.statusLine).toBe(CARD.statusLine)
    expect(card).not.toHaveProperty('budgetOutcome')
  })
})
