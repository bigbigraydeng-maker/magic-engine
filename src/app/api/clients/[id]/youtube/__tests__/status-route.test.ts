import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ requireGlobalAdmin: vi.fn(), latestYouTubeResults: vi.fn() }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/youtube-publish/store', () => ({ latestYouTubeResults: mocks.latestYouTubeResults }))

import { GET } from '../status/route'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const W1 = '11111111-1111-4111-8111-111111111111'
const get = (q: string) => GET(new NextRequest(`http://localhost/x?${q}`), { params: { id: CLIENT } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireGlobalAdmin.mockResolvedValue({ ok: true, user: { id: 'u1', email: 'ray@example.com' } })
})

describe('GET youtube/status', () => {
  it('non-admins get nothing and nothing is read', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await get(`workOrderIds=${W1}`)).status).toBe(403)
    expect(mocks.latestYouTubeResults).not.toHaveBeenCalled()
  })

  it.each(['', 'workOrderIds=', 'workOrderIds=nope', `workOrderIds=${Array(51).fill(W1).map((_, i) => W1.slice(0, -2) + String(i).padStart(2, '0')).join(',')}`])(
    '400 on bad ids (%s)', async (q) => {
      expect((await get(q)).status).toBe(400)
    })

  it('returns the newest result per film in plain words, including which gate blocked', async () => {
    mocks.latestYouTubeResults.mockResolvedValue([{
      workOrderId: W1, stage: 'public_step', status: 'blocked', reason: 'gates_not_passed', videoId: 'yt1',
      detail: { blockingGates: [{ id: 'linked_long_video_saved', reason: 'unknown' }] }, createdAt: '2026-12-06T00:00:00Z',
    }])
    const body = await (await get(`workOrderIds=${W1}`)).json()
    expect(body.results[W1]).toEqual({ status: 'blocked', published: false, text: '七项检查没全过：已挂关联长视频，没发', videoId: 'yt1', at: '2026-12-06T00:00:00Z' })
    expect(mocks.latestYouTubeResults).toHaveBeenCalledWith(CLIENT, [W1])
  })

  it('a database error is a 502, not an empty success', async () => {
    mocks.latestYouTubeResults.mockRejectedValue(new Error('db down'))
    expect((await get(`workOrderIds=${W1}`)).status).toBe(502)
  })
})
