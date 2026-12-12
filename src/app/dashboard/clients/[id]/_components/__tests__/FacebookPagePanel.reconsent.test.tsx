import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FacebookPagePanel } from '../FacebookPagePanel'

// 2026-12-11：重新授权回跳页上的两种新结果——少了权限（红，列出少了哪几项），授权成功后那行 IG 状态。
const PAYLOAD = { page_id: '12345', publish_target_page_id: '12345', pages: [], pages_error: null, reachable: true,
  verification: { verified: true, via: 'client_oauth' }, can_edit: false }

function stubFetch(instagram: unknown) {
  const fetchMock = vi.fn(async (url: string) => ({
    ok: true,
    json: async () => (url.includes('instagram-via-meta') ? instagram : PAYLOAD),
  }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => window.history.replaceState({}, '', '/dashboard/clients/client-a'))
afterEach(() => vi.unstubAllGlobals())

describe('FacebookPagePanel re-consent outcomes', () => {
  it('scopes_dropped: says the old grant is still in use, lists what went missing, and strips both params', async () => {
    window.history.replaceState({}, '', '/dashboard/clients/client-a?settings=platform&meta=scopes_dropped&dropped=leads_retrieval,pages_messaging')
    const fetchMock = stubFetch({ state: 'ready', igUserId: '1', username: 'x' })
    render(<FacebookPagePanel clientId="client-a" />)
    expect(await screen.findByText(/这次授权比原来少了权限，ME 没有换上这次的授权，原来的继续在用/)).toBeTruthy()
    expect(screen.getByText('少了：leads_retrieval、pages_messaging')).toBeTruthy()
    expect(window.location.search).toBe('?settings=platform')
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('instagram-via-meta'))).toBe(false)
  })

  it('publish_ready: also shows the live Instagram line', async () => {
    window.history.replaceState({}, '', '/dashboard/clients/client-a?settings=platform&meta=publish_ready')
    stubFetch({ state: 'missing_scopes', missing: ['instagram_content_publish'] })
    render(<FacebookPagePanel clientId="client-a" />)
    expect(await screen.findByText(/缺权限（缺 instagram_content_publish）/)).toBeTruthy()
  })
})
