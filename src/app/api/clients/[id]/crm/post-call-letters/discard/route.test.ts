// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { marker: 'db' } }))
vi.mock('@/lib/crm/post-call/board', () => ({ discardPostCallLetter: vi.fn() }))

import { NextRequest } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { discardPostCallLetter } from '@/lib/crm/post-call/board'
import { POST } from './route'

const access = requirePaidClientAccess as ReturnType<typeof vi.fn>
const discard = discardPostCallLetter as ReturnType<typeof vi.fn>
const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const LETTER = 'b0000000-0000-4000-8000-000000000003'

function post(body: unknown) {
  return POST(new NextRequest('https://x.test/api', { method: 'POST', body: JSON.stringify(body) }), { params: { id: CLIENT } })
}

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: 'Staff@Example.com' } })
  discard.mockResolvedValue(true)
})

describe('POST post-call-letters/discard', () => {
  it('records who discarded which letter of this client', async () => {
    expect((await post({ letterId: LETTER })).status).toBe(200)
    expect(discard.mock.calls[0][1]).toMatchObject({ clientId: CLIENT, letterId: LETTER, actorEmail: 'staff@example.com' })
  })
  it('409 when the letter is not free, 503 when the write breaks, 400 / 401 before any write', async () => {
    discard.mockResolvedValueOnce(false)
    expect((await post({ letterId: LETTER })).status).toBe(409)
    discard.mockRejectedValueOnce(new Error('db'))
    expect((await post({ letterId: LETTER })).status).toBe(503)
    discard.mockClear()
    expect((await post({ letterId: 'x' })).status).toBe(400)
    access.mockResolvedValueOnce({ ok: false, status: 401, error: 'no' })
    expect((await post({ letterId: LETTER })).status).toBe(401)
    expect(discard).not.toHaveBeenCalled()
  })
})
