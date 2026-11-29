/**
 * POST comment-autoreply-replay: who may call it, what body it takes, and that
 * a refusal from the replay (auto-answer off, kill switch) reaches the caller
 * with its own status instead of a blanket 200 or 500.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/auth/client-access', () => ({ requireDashboardClientAccess: vi.fn() }))
vi.mock('@/lib/social/comment-auto-answer-replay', () => ({ reprocessHeldComments: vi.fn(), REPLAY_MAX_DAYS: 30 }))

import { requireDashboardClientAccess } from '@/lib/auth/client-access'
import { reprocessHeldComments } from '@/lib/social/comment-auto-answer-replay'
import { POST } from '../route'

const CLIENT = 'client-test'

function post(body?: string) {
  const req = new NextRequest(`http://localhost/api/clients/${CLIENT}/comment-autoreply-replay`, {
    method: 'POST',
    ...(body === undefined ? {} : { body, headers: { 'Content-Type': 'application/json' } }),
  })
  return POST(req, { params: Promise.resolve({ id: CLIENT }) })
}

const PLANNED = {
  ok: true as const, mode: 'dry_run' as const, days: 30, scanned: 1, planned: 1,
  public_replies: 0, private_replies: 0, failed: 0, skipped: 0, rows: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireDashboardClientAccess).mockResolvedValue({
    ok: true, user: { email: 'staff@example.test' }, role: 'admin', tier: 'full', allowedClientId: null,
  } as never)
  vi.mocked(reprocessHeldComments).mockResolvedValue(PLANNED)
})

describe('POST comment-autoreply-replay', () => {
  it('someone without access to the client gets the access error and nothing is replayed', async () => {
    vi.mocked(requireDashboardClientAccess).mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' } as never)
    const res = await post()
    expect(res.status).toBe(403)
    expect(requireDashboardClientAccess).toHaveBeenCalledWith(CLIENT)
    expect(reprocessHeldComments).not.toHaveBeenCalled()
  })

  it('no body means the default window', async () => {
    const res = await post()
    expect(res.status).toBe(200)
    expect(reprocessHeldComments).toHaveBeenCalledWith(CLIENT, { days: undefined })
    expect(await res.json()).toMatchObject({ ok: true, mode: 'dry_run', planned: 1 })
  })

  it('passes the asked number of days', async () => {
    await post(JSON.stringify({ days: 7 }))
    expect(reprocessHeldComments).toHaveBeenCalledWith(CLIENT, { days: 7 })
  })

  it.each(['{"days":0}', '{"days":31}', '{"days":"7"}', '{"days":null}', '{"days":-3}', 'not json'])(
    'rejects %s with a 400 and replays nothing',
    async (body) => {
      const res = await post(body)
      expect(res.status).toBe(400)
      expect(reprocessHeldComments).not.toHaveBeenCalled()
    },
  )

  it('auto-answer off comes back as a 409 with the reason', async () => {
    vi.mocked(reprocessHeldComments).mockResolvedValue({ ok: false, status: 409, error: 'Auto-answer is off for this client.' })
    const res = await post()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'Auto-answer is off for this client.' })
  })
})
