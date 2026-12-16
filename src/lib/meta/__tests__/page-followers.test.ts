/**
 * 主页粉丝数只读：只问 followers_count 一项；读出整数才算数，读不到绝不当 0；报错原文抹掉钥匙。
 */
import { describe, expect, it, vi } from 'vitest'
import { fetchPageFollowers } from '../page-followers'

const PAGE = '900000000000001'
const SECRET = 'plain-secret+value/xyz'

function reply(body: unknown, ok = true, status = 200) {
  return vi.fn(async () => ({ ok, status, json: async () => body }))
}

describe('fetchPageFollowers', () => {
  it('🔴 只读：GET 一次，只问 followers_count（不问 fan_count）', async () => {
    const f = reply({ id: PAGE, followers_count: 5321 })
    const r = await fetchPageFollowers(PAGE, SECRET, f as never)
    expect(r).toEqual({ ok: true, followers: 5321 })
    expect(f).toHaveBeenCalledTimes(1)
    const call = f.mock.calls[0] as unknown[]
    expect(call[1]).toBeUndefined()
    const url = new URL(String(call[0]))
    expect(url.pathname.endsWith(`/${PAGE}`)).toBe(true)
    expect(url.searchParams.get('fields')).toBe('followers_count')
  })

  it('0 个粉丝是真 0，照记', async () => {
    expect(await fetchPageFollowers(PAGE, SECRET, reply({ followers_count: 0 }) as never)).toEqual({ ok: true, followers: 0 })
  })

  it('🔴 没返回这一项、不是整数、负数 → 读不到，绝不当 0', async () => {
    for (const body of [{ id: PAGE }, { followers_count: '12' }, { followers_count: 1.5 }, { followers_count: -1 }, { followers_count: null }]) {
      expect(await fetchPageFollowers(PAGE, SECRET, reply(body) as never)).toEqual({ ok: false, reason: 'followers_count_absent' })
    }
  })

  it('🔴 Graph 报错 → 读不到，原文留下，钥匙原样和编码后都抹掉', async () => {
    const f = reply({ error: { code: 100, message: `bad ${SECRET} / ${encodeURIComponent(SECRET)}` } }, false, 400)
    const r = await fetchPageFollowers(PAGE, SECRET, f as never)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toContain('graph_error:')
      expect(r.reason).toContain('bad *** / ***')
      expect(r.reason).not.toContain(SECRET)
      expect(r.reason).not.toContain(encodeURIComponent(SECRET))
    }
  })

  it('🔴 网络错误带着完整网址 → 读不到，钥匙抹掉', async () => {
    const f = vi.fn().mockRejectedValue(new TypeError(`fetch failed for https://x/?access_token=${encodeURIComponent(SECRET)}`))
    const r = await fetchPageFollowers(PAGE, SECRET, f as never)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toContain('network:')
      expect(r.reason).not.toContain(encodeURIComponent(SECRET))
    }
  })

  it('不是 JSON → 读不到', async () => {
    const f = vi.fn(async () => ({ ok: false, status: 502, json: async () => { throw new Error('html') } }))
    expect(await fetchPageFollowers(PAGE, SECRET, f as never)).toEqual({ ok: false, reason: 'http_502_no_json' })
  })
})
