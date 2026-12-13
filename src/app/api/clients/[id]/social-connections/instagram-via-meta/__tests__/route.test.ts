import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { META_PAGE_SCOPES } from '@/lib/meta-oauth/client'

const mocks = vi.hoisted(() => ({ access: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), maybeSingle: vi.fn(),
  facts: vi.fn(), token: vi.fn(), read: vi.fn() }))
vi.mock('@/lib/auth/client-access', () => ({ requireOnboardingClientAccess: mocks.access }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: mocks.from } }))
vi.mock('@/lib/platform-oauth/connection-store', () => ({ listSocialConnectionFacts: mocks.facts }))
vi.mock('@/lib/meta/token-manager', () => ({ getStoredPageToken: mocks.token }))
vi.mock('@/lib/meta/instagram-link', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/meta/instagram-link')>(),
  readPageInstagramAccount: mocks.read,
}))
import { GET } from '../route'

const PAGE = '12345'
const TOKEN = 'test-page-token-do-not-leak'
const FULL = [...META_PAGE_SCOPES, 'instagram_basic', 'instagram_content_publish']
const request = () => new NextRequest('http://localhost/api/clients/client-a/social-connections/instagram-via-meta')
const context = { params: { id: 'client-a' } }
const row = (over: Record<string, unknown> = {}) => ({ id: 'grant-a', provider: 'meta', purpose: 'legacy', account_id: PAGE,
  display_name: 'Example Page', status: 'active', scopes: FULL, token_expiry: null, last_synced_at: null, ...over })
const body = async (response: Response) => await response.json() as Record<string, unknown>

beforeEach(() => {
  vi.clearAllMocks()
  mocks.access.mockResolvedValue({ ok: true })
  mocks.from.mockReturnValue({ select: mocks.select })
  mocks.select.mockReturnValue({ eq: mocks.eq })
  mocks.eq.mockReturnValue({ maybeSingle: mocks.maybeSingle })
  mocks.maybeSingle.mockResolvedValue({ data: { factory_config: { publish_target: { platform: 'facebook', page_id: PAGE } } }, error: null })
  mocks.facts.mockResolvedValue([row()])
  mocks.token.mockResolvedValue(TOKEN)
  mocks.read.mockResolvedValue({ kind: 'linked', igUserId: '17841400000000001', username: 'example_ig' })
})

describe('GET instagram-via-meta（只读，实时问一次 Meta）', () => {
  it.each([401, 403, 500])('access failure %s stops before any read', async status => {
    mocks.access.mockResolvedValue({ ok: false, status, error: 'Access denied' })
    expect((await GET(request(), context)).status).toBe(status)
    expect(mocks.from).not.toHaveBeenCalled()
    expect(mocks.token).not.toHaveBeenCalled()
    expect(mocks.read).not.toHaveBeenCalled()
  })

  it('ready: reads the configured page with its stored token, returns no credential, no-store', async () => {
    const response = await GET(request(), context)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.eq).toHaveBeenCalledWith('id', 'client-a')
    expect(mocks.token).toHaveBeenCalledWith('client-a', PAGE)
    expect(mocks.read).toHaveBeenCalledWith({ pageId: PAGE, accessToken: TOKEN })
    const json = await body(response)
    expect(json).toMatchObject({ state: 'ready', igUserId: '17841400000000001', username: 'example_ig' })
    expect(JSON.stringify(json)).not.toContain(TOKEN)
  })

  it('missing Instagram scopes: says which, without touching the token or Meta', async () => {
    mocks.facts.mockResolvedValue([row({ scopes: [...META_PAGE_SCOPES] })])
    expect(await body(await GET(request(), context))).toMatchObject({ state: 'missing_scopes', missing: ['instagram_basic', 'instagram_content_publish'] })
    expect(mocks.token).not.toHaveBeenCalled()
    expect(mocks.read).not.toHaveBeenCalled()
  })

  it('page not linked to a professional account → not_linked', async () => {
    mocks.read.mockResolvedValue({ kind: 'not_linked' })
    expect(await body(await GET(request(), context))).toMatchObject({ state: 'not_linked' })
  })

  it.each([
    ['no stored page token', () => mocks.token.mockResolvedValue(null)],
    ['Meta read failed', () => mocks.read.mockResolvedValue({ kind: 'unreadable', reason: 'http_400_graph_190' })],
    ['malformed scopes', () => mocks.facts.mockResolvedValue([row({ scopes: 'all' })])],
  ])('%s → unreadable, never ready', async (_name, arrange) => {
    arrange()
    const json = await body(await GET(request(), context))
    expect(json.state).toBe('unreadable')
  })

  it.each([
    ['no publish target', () => mocks.maybeSingle.mockResolvedValue({ data: { factory_config: {} }, error: null })],
    ['no grant for that page', () => mocks.facts.mockResolvedValue([row({ account_id: '67890' })])],
    ['revoked grant', () => mocks.facts.mockResolvedValue([row({ status: 'revoked' })])],
  ])('%s → not_connected, no Meta call', async (_name, arrange) => {
    arrange()
    expect(await body(await GET(request(), context))).toMatchObject({ state: 'not_connected' })
    expect(mocks.read).not.toHaveBeenCalled()
  })

  it('unknown client → 404; read failure → 503 with no internals', async () => {
    mocks.maybeSingle.mockResolvedValueOnce({ data: null, error: null })
    expect((await GET(request(), context)).status).toBe(404)
    mocks.facts.mockRejectedValueOnce(new Error('Social connection facts unavailable'))
    const failed = await GET(request(), context)
    expect(failed.status).toBe(503)
    expect(JSON.stringify(await body(failed))).not.toContain('unavailable')
  })
})
