/** 对话里的大模型不能直接把帖子发到 Google：哪怕环境里有老令牌，也只出草稿。 */

import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
import { buildLubanTools } from '../tools'

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

it('publish_to_gbp 只写草稿，不联网', async () => {
  vi.stubEnv('GOOGLE_GBP_ACCESS_TOKEN', 'live-token')
  const fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  const insert = vi.fn(async () => ({ error: null }))
  const { handlers } = buildLubanTools({ supabase: { from: () => ({ insert }) }, itemId: 'i', clientId: 'c', item: {} } as never)
  const out = await handlers.publish_to_gbp({ post_text: 'Hello', location_name: 'accounts/1/locations/2' })
  expect(fetchMock).not.toHaveBeenCalled()
  expect(insert).toHaveBeenCalledOnce()
  expect(out).toContain('还没发到 Google')
})
