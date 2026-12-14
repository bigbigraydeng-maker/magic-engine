import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  requireGlobalAdmin: vi.fn(),
  recordYouTubeTitle: vi.fn(),
}))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/auth/require-admin', () => ({ requireGlobalAdmin: mocks.requireGlobalAdmin }))
vi.mock('@/lib/youtube-publish/youtube-title', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/youtube-publish/youtube-title')>()
  return { ...real, recordYouTubeTitle: mocks.recordYouTubeTitle }
})

import { POST } from '../title/route'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const WO = '11111111-1111-4111-8111-111111111111'
const BODY = { workOrderId: WO, title: 'This Ferry Goes Under the Bridge: Harbour Pier', note: 'PM said 做' }
const CHECKS = { gates: [], documentary: { kind: 'none', reason: 'no_place_in_title', places: [] } }

const post = (body: unknown, id = CLIENT) =>
  POST(new NextRequest('http://localhost/x', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: { id } })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.requireGlobalAdmin.mockResolvedValue({ ok: true, user: { id: 'u1', email: 'staff@example.test' } })
})

describe('POST youtube/title', () => {
  it('non-admins are refused and nothing is checked or written', async () => {
    mocks.requireGlobalAdmin.mockResolvedValue({ ok: false, status: 403, error: 'Forbidden' })
    expect((await post(BODY)).status).toBe(403)
    expect(mocks.recordYouTubeTitle).not.toHaveBeenCalled()
  })

  it('a bad client id or body is a 400', async () => {
    expect((await post(BODY, 'nope')).status).toBe(400)
    expect((await post('not json')).status).toBe(400)
    expect((await post({ ...BODY, title: 'From NZ$4,999' })).status).toBe(400)
    expect(mocks.recordYouTubeTitle).not.toHaveBeenCalled()
  })

  it('stores through the lib with the session admin as the setter', async () => {
    mocks.recordYouTubeTitle.mockResolvedValue({ ok: true, saved: true, title: BODY.title, replaced: 'old', checks: CHECKS })
    const res = await post(BODY)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ saved: true, title: BODY.title, replaced: 'old', noPublish: true })
    expect(mocks.recordYouTubeTitle).toHaveBeenCalledWith(CLIENT, { workOrderId: WO, title: BODY.title, note: BODY.note, dryRun: false }, 'staff@example.test')
  })

  it('a title that fails the checks comes back with the checks and its status', async () => {
    mocks.recordYouTubeTitle.mockResolvedValue({ ok: false, status: 422, error: 'nothing saved', checks: CHECKS })
    const res = await post({ ...BODY, dryRun: true })
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ error: 'nothing saved', checks: CHECKS, noPublish: true })
  })

  it('a database error is a 502', async () => {
    mocks.recordYouTubeTitle.mockRejectedValue(new Error('db down'))
    expect((await post(BODY)).status).toBe(502)
  })
})
