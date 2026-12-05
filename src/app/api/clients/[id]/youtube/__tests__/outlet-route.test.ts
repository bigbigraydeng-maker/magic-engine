import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ requireGlobalAdmin: vi.fn(), readYouTubeOutlet: vi.fn(), longVideoRecordReady: vi.fn(() => false) }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/youtube-publish/outlet', () => ({ readYouTubeOutlet: mocks.readYouTubeOutlet }))
vi.mock('@/lib/youtube-publish/gates-loader', () => ({ longVideoRecordReady: mocks.longVideoRecordReady }))

import { GET } from '../outlet/route'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const CH = 'UCxxxxxxxxxxxxxxxxxxxxxx'
const get = (id = CLIENT) => GET(new Request('http://localhost/x'), { params: { id } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireGlobalAdmin.mockResolvedValue({ ok: true, user: { id: 'u1', email: 'ray@example.com' } })
})

describe('GET youtube/outlet', () => {
  it('non-admins get nothing and nothing is read', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await get()).status).toBe(403)
    expect(mocks.readYouTubeOutlet).not.toHaveBeenCalled()
  })

  it('400 on a bad client id', async () => {
    expect((await get('nope')).status).toBe(400)
    expect(mocks.readYouTubeOutlet).not.toHaveBeenCalled()
  })

  it.each([true, false])('answers only connected=%s and whether the long video is recorded, never the channel id', async (connected) => {
    mocks.readYouTubeOutlet.mockResolvedValue({ connected, channelId: CH })
    const res = await get()
    const text = await res.text()
    expect(JSON.parse(text)).toEqual({ connected, long_video_record_ready: false })
    expect(text).not.toContain(CH)
    expect(mocks.readYouTubeOutlet).toHaveBeenCalledWith(CLIENT)
  })

  it('passes on whether the long-video link is recorded', async () => {
    mocks.readYouTubeOutlet.mockResolvedValue({ connected: true, channelId: CH })
    mocks.longVideoRecordReady.mockReturnValueOnce(true)
    expect(await (await get()).json()).toEqual({ connected: true, long_video_record_ready: true })
  })

  it('502 when the configuration cannot be read (the card then keeps its old wording)', async () => {
    mocks.readYouTubeOutlet.mockRejectedValue(new Error('db down'))
    expect((await get()).status).toBe(502)
  })
})
