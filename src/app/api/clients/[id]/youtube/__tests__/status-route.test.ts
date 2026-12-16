import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ requireGlobalAdmin: vi.fn(), latestYouTubeResults: vi.fn(), recentYouTubeResults: vi.fn() }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/youtube-publish/store', () => ({ latestYouTubeResults: mocks.latestYouTubeResults, recentYouTubeResults: mocks.recentYouTubeResults }))

import { GET } from '../status/route'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const W1 = '11111111-1111-4111-8111-111111111111'
const W2 = '22222222-2222-4222-8222-222222222222'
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
    expect((await get('recent=1')).status).toBe(403)
    expect(mocks.recentYouTubeResults).not.toHaveBeenCalled()
  })

  it.each(['', 'recent=0', 'workOrderIds=', 'recent=1&workOrderIds=nope', 'workOrderIds=nope', `workOrderIds=${Array(51).fill(W1).map((_, i) => W1.slice(0, -2) + String(i).padStart(2, '0')).join(',')}`])(
    '400 on bad ids (%s)', async (q) => {
      expect((await get(q)).status).toBe(400)
    })

  it('returns the newest result per film in plain words, including which gate blocked', async () => {
    mocks.latestYouTubeResults.mockResolvedValue([{
      workOrderId: W1, stage: 'public_step', status: 'blocked', reason: 'gates_not_passed', videoId: 'yt1',
      detail: { blockingGates: [{ id: 'linked_long_video_saved', reason: 'unknown' }] }, createdAt: '2026-12-06T00:00:00Z',
    }])
    const body = await (await get(`workOrderIds=${W1}`)).json()
    expect(body.results[W1]).toEqual({ status: 'blocked', published: false, text: '七项检查有 1 项没过：「已挂关联长视频」，没发', videoId: 'yt1', at: '2026-12-06T00:00:00Z' })
    expect(mocks.latestYouTubeResults).toHaveBeenCalledWith(CLIENT, [W1])
    expect(mocks.recentYouTubeResults).not.toHaveBeenCalled()
  })

  it('recent=1: every film with a YouTube result in the last 7 days, with its title, even if it left the week card', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-06T00:00:00Z') })
    try {
      mocks.recentYouTubeResults.mockResolvedValue([{
        workOrderId: W2, stage: 'public_step', status: 'blocked', reason: 'gates_not_passed', videoId: null,
        detail: { preflight: true, blockingGates: [{ id: 'linked_long_video_saved', reason: 'unknown' }] }, createdAt: '2026-12-05T21:00:00Z', title: 'Harbour At Dusk',
      }])
      const body = await (await get('recent=1')).json()
      expect(mocks.recentYouTubeResults).toHaveBeenCalledWith(CLIENT, '2026-11-29T00:00:00.000Z')
      expect(mocks.latestYouTubeResults).not.toHaveBeenCalled()
      expect(body.results[W2]).toMatchObject({ status: 'blocked', published: false, title: 'Harbour At Dusk', at: '2026-12-05T21:00:00Z' })
      expect(body.results[W2].text).toContain('上传前检查有 1 项没过：「已挂关联长视频」')
    } finally {
      vi.useRealTimers()
    }
  })

  it('recent=1 with ids: the listed films show their newest result even when older than 7 days', async () => {
    mocks.recentYouTubeResults.mockResolvedValue([])
    mocks.latestYouTubeResults.mockResolvedValue([{
      workOrderId: W1, stage: 'staging', status: 'staged', reason: null, videoId: 'yt1', detail: null, createdAt: '2026-11-01T00:00:00Z',
    }])
    const body = await (await get(`recent=1&workOrderIds=${W1}`)).json()
    expect(body.results[W1]).toEqual({ status: 'staged', published: false, text: '已私享上传，还没公开', videoId: 'yt1', at: '2026-11-01T00:00:00Z' })
  })

  it('a database error is a 502, not an empty success', async () => {
    mocks.latestYouTubeResults.mockRejectedValue(new Error('db down'))
    expect((await get(`workOrderIds=${W1}`)).status).toBe(502)
    mocks.recentYouTubeResults.mockRejectedValue(new Error('db down'))
    expect((await get('recent=1')).status).toBe(502)
  })
})
