import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { InstagramViaMetaLine, instagramViaMetaText } from '../InstagramViaMetaLine'

afterEach(() => vi.unstubAllGlobals())

describe('instagramViaMetaText', () => {
  it('ready names the account and says posting to IG is not on yet', () => {
    const view = instagramViaMetaText({ state: 'ready', igUserId: '17841400000000001', username: 'example_ig' })
    expect(view.tone).toBe('ok')
    expect(view.text).toContain('可以发布：@example_ig')
    expect(view.text).toContain('现在还不会发')
  })
  it('missing scopes lists each missing one', () => {
    const view = instagramViaMetaText({ state: 'missing_scopes', missing: ['instagram_basic', 'instagram_content_publish'] })
    expect(view.tone).toBe('bad')
    expect(view.text).toContain('缺权限（缺 instagram_basic、instagram_content_publish）')
  })
  it('not linked says the page has no IG professional account', () => {
    expect(instagramViaMetaText({ state: 'not_linked' }).text).toContain('主页没绑 IG 专业号')
  })
  it.each([{ state: 'unreadable' as const }, { state: 'error' as const }])('$state is never shown as ready', value => {
    const view = instagramViaMetaText(value)
    expect(view.tone).toBe('unsure')
    expect(view.text).toContain('不算可以发布')
    expect(view.text.startsWith('可以发布')).toBe(false)
  })
})

describe('InstagramViaMetaLine', () => {
  it('reads the live endpoint for this client and shows the verdict', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ state: 'not_linked' }) }))
    vi.stubGlobal('fetch', fetchMock)
    render(<InstagramViaMetaLine clientId="client a" />)
    expect(await screen.findByText(/主页没绑 IG 专业号/)).toBeTruthy()
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('/api/clients/client%20a/social-connections/instagram-via-meta')
  })
  it('an endpoint failure shows "读不到", not ready', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({ state: 'ready', igUserId: '1', username: 'x' }) })))
    render(<InstagramViaMetaLine clientId="client-a" />)
    expect(await screen.findByText(/读不到，暂时不能确认/)).toBeTruthy()
    expect(screen.queryByText(/可以发布：/)).toBeNull()
  })
})
