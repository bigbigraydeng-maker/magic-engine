import { describe, expect, it, vi } from 'vitest'
import { instagramViaMetaState, readPageInstagramAccount } from '../instagram-link'
import { META_PAGE_SCOPES } from '@/lib/meta-oauth/client'

const PAGE = '1234567890'
const TOKEN = 'test-page-token-do-not-leak'
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

describe('readPageInstagramAccount（只读：主页绑的 IG 专业号）', () => {
  it('asks only for the linked business account, with no-store and no redirects', async () => {
    const fetcher = reply(200, { id: PAGE, instagram_business_account: { id: '17841400000000001', username: 'example_ig' } })
    const read = await readPageInstagramAccount({ pageId: PAGE, accessToken: TOKEN, fetcher })
    expect(read).toEqual({ kind: 'linked', igUserId: '17841400000000001', username: 'example_ig' })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    const parsed = new URL(url)
    expect(parsed.pathname.endsWith(`/${PAGE}`)).toBe(true)
    expect(parsed.searchParams.get('fields')).toBe('instagram_business_account{id,username}')
    expect(init).toMatchObject({ method: 'GET', cache: 'no-store', redirect: 'error' })
  })

  it('a page without a linked professional account reads as not_linked (never as linked)', async () => {
    expect(await readPageInstagramAccount({ pageId: PAGE, accessToken: TOKEN, fetcher: reply(200, { id: PAGE }) }))
      .toEqual({ kind: 'not_linked' })
  })

  it('keeps a linked account even when Meta omits the username', async () => {
    const read = await readPageInstagramAccount({ pageId: PAGE, accessToken: TOKEN,
      fetcher: reply(200, { instagram_business_account: { id: '17841400000000001' } }) })
    expect(read).toEqual({ kind: 'linked', igUserId: '17841400000000001', username: null })
  })

  it.each([
    ['Meta error', reply(400, { error: { code: 190, message: `bad token ${TOKEN}` } }), 'http_400_graph_190'],
    ['non-JSON reply', vi.fn(async () => new Response('<html>', { status: 502 })), 'http_502_unparseable'],
    ['network failure', vi.fn(async () => { throw new Error(`socket closed ${TOKEN}`) }), 'network'],
    ['malformed account id', reply(200, { instagram_business_account: { id: 'abc' } }), 'bad_account_id'],
  ])('%s → unreadable, and the reason never carries the credential', async (_name, fetcher, reason) => {
    const read = await readPageInstagramAccount({ pageId: PAGE, accessToken: TOKEN, fetcher: fetcher as unknown as typeof fetch })
    expect(read).toEqual({ kind: 'unreadable', reason })
    expect(JSON.stringify(read)).not.toContain(TOKEN)
  })

  it('refuses a page id that is not a Graph id without calling Meta', async () => {
    const fetcher = reply(200, {})
    expect(await readPageInstagramAccount({ pageId: '../me', accessToken: TOKEN, fetcher })).toEqual({ kind: 'unreadable', reason: 'bad_page_id' })
    expect(fetcher).not.toHaveBeenCalled()
  })
})

describe('instagramViaMetaState（设置页那一行的结论）', () => {
  const full = [...META_PAGE_SCOPES, 'instagram_basic', 'instagram_content_publish']
  const linked = { kind: 'linked' as const, igUserId: '17841400000000001', username: 'example_ig' }

  it('no Facebook publishing grant → not_connected', () => {
    expect(instagramViaMetaState({ scopes: undefined, read: null })).toEqual({ state: 'not_connected' })
  })
  it('names exactly which Instagram scopes are missing', () => {
    expect(instagramViaMetaState({ scopes: [...META_PAGE_SCOPES], read: null }))
      .toEqual({ state: 'missing_scopes', missing: ['instagram_basic', 'instagram_content_publish'] })
    expect(instagramViaMetaState({ scopes: [...META_PAGE_SCOPES, 'instagram_basic'], read: linked }))
      .toEqual({ state: 'missing_scopes', missing: ['instagram_content_publish'] })
  })
  it('both scopes + linked → ready', () => {
    expect(instagramViaMetaState({ scopes: full, read: linked })).toEqual({ state: 'ready', igUserId: '17841400000000001', username: 'example_ig' })
  })
  it('both scopes + page not linked → not_linked', () => {
    expect(instagramViaMetaState({ scopes: full, read: { kind: 'not_linked' } })).toEqual({ state: 'not_linked' })
  })
  it.each([
    ['malformed scopes', { scopes: 'instagram_basic', read: linked }],
    ['malformed scope entry', { scopes: ['instagram_basic', 7], read: linked }],
    ['not read', { scopes: full, read: null }],
    ['read failed', { scopes: full, read: { kind: 'unreadable' as const, reason: 'network' } }],
  ])('%s → unreadable, never ready', (_name, input) => {
    expect(instagramViaMetaState(input).state).toBe('unreadable')
  })
})
