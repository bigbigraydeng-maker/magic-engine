import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireGlobalAdmin: vi.fn(),
  listStagedForLink: vi.fn(),
  getDocumentaryEpisodes: vi.fn(),
  recordLongVideoLink: vi.fn(),
}))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/youtube-publish/long-video-link', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/youtube-publish/long-video-link')>()
  return {
    ...real,
    listStagedForLink: mocks.listStagedForLink,
    getDocumentaryEpisodes: mocks.getDocumentaryEpisodes,
    recordLongVideoLink: mocks.recordLongVideoLink,
  }
})

import { documentaryEpisodesFrom } from '@/lib/youtube-publish/documentary'
import { GET, POST } from '../long-video-link/route'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const WO = '11111111-1111-4111-8111-111111111111'
const VIDEO = 'yt_private1'
const BODY = {
  videoId: VIDEO,
  episodeKey: 'harbour-after-dark',
  linkedBy: 'window-164 in PM Chrome',
  linkedAt: '2026-12-06T09:00:00.000Z',
  readback: { method: 'studio_reload', observedText: 'Related video: Harbour After Dark', observedAt: '2026-12-06T09:01:00.000Z' },
}

const get = (id = CLIENT) => GET(new NextRequest('http://localhost/x'), { params: { id } })
const post = (body: unknown, id = CLIENT) =>
  POST(new NextRequest('http://localhost/x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: { id } })

beforeEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
  mocks.requireGlobalAdmin.mockResolvedValue({ ok: true, user: { id: 'u1', email: 'staff@example.test' } })
})

describe('GET youtube/long-video-link', () => {
  it('non-admins get nothing and nothing is read', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await get()).status).toBe(403)
    expect(mocks.listStagedForLink).not.toHaveBeenCalled()
  })

  it('a bad client id is a 400', async () => {
    expect((await get('nope')).status).toBe(400)
  })

  it('lists the private uploads as manual tasks with a direct Studio link', async () => {
    mocks.listStagedForLink.mockResolvedValue([{
      requestId: 'r1', videoId: VIDEO, workOrderId: WO, title: 'Harbour lights at night', stagedAt: '2026-12-06T08:00:00.000Z', detail: {}, link: null,
    }])
    mocks.getDocumentaryEpisodes.mockResolvedValue(documentaryEpisodesFrom({ 'harbour-after-dark': { youtube: 'https://youtu.be/AAAAAAAAAAA' } }))
    const body = await (await get()).json()
    expect(body.tasks).toHaveLength(1)
    expect(body.tasks[0]).toMatchObject({ workOrderId: WO, state: 'needs_link', href: `https://studio.youtube.com/video/${VIDEO}/edit` })
    expect(body.tasks[0].what).toBeTruthy()
    expect(body.tasks[0].how).toBeTruthy()
    expect(mocks.listStagedForLink).toHaveBeenCalledWith(CLIENT)
  })

  it('a database error is a 502, not an empty list', async () => {
    mocks.listStagedForLink.mockRejectedValue(new Error('db down'))
    mocks.getDocumentaryEpisodes.mockResolvedValue([])
    expect((await get()).status).toBe(502)
  })
})

describe('POST youtube/long-video-link', () => {
  it('non-admins cannot record, and nothing is parsed or written', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await post(BODY)).status).toBe(403)
    expect(mocks.recordLongVideoLink).not.toHaveBeenCalled()
  })

  it.each([['not json', 'x{'], ['missing read-back', { ...BODY, readback: undefined }], ['bad video id', { ...BODY, videoId: 'x' }]])(
    '%s -> 400, nothing written', async (_name, body) => {
      expect((await post(body)).status).toBe(400)
      expect(mocks.recordLongVideoLink).not.toHaveBeenCalled()
    })

  it('records with the session admin as recorder; says nothing was published', async () => {
    const link = { ...BODY, url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', recordedBy: 'staff@example.test', recordedAt: '2026-12-06T09:02:00.000Z' }
    mocks.recordLongVideoLink.mockResolvedValue({ ok: true, link })
    const res = await post(BODY)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ recorded: true, link, noPublish: true })
    expect(mocks.recordLongVideoLink).toHaveBeenCalledWith(CLIENT, expect.objectContaining({ videoId: VIDEO, episodeKey: 'harbour-after-dark' }), 'staff@example.test')
  })

  it.each([404, 409, 422] as const)('a refused record keeps its status (%s)', async (status) => {
    mocks.recordLongVideoLink.mockResolvedValue({ ok: false, status, error: 'no' })
    const res = await post(BODY)
    expect(res.status).toBe(status)
    expect(await res.json()).toEqual({ error: 'no' })
  })

  it('a database error is a 502', async () => {
    mocks.recordLongVideoLink.mockRejectedValue(new Error('db down'))
    expect((await post(BODY)).status).toBe(502)
  })
})
