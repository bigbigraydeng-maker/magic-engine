import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isGoogleGotoUrl, resolveGotoUrls } from '../goto-urls'

vi.mock('@/lib/validation-utils', () => ({ validateEnvVar: () => 'test' }))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

const goto = (id: number | string) => `https://google.co.nz/goto?url=CAES${id}`
const reply = (result: unknown, status_code = 20000) => ({
  ok: true,
  json: async () => ({ tasks: [{ status_code, status_message: 'msg', result }] }),
})
const sentUrls = (call: number) =>
  JSON.parse(mockFetch.mock.calls[call][1].body as string)[0].goto_urls as string[]

beforeEach(() => mockFetch.mockReset())

describe('isGoogleGotoUrl', () => {
  it('only matches Google /goto redirects', () => {
    expect(isGoogleGotoUrl(goto(1))).toBe(true)
    expect(isGoogleGotoUrl('https://www.google.com/goto?url=x')).toBe(true)
    expect(isGoogleGotoUrl('https://support.google.com/goto?url=x')).toBe(false)
    expect(isGoogleGotoUrl('https://google.com.evil.com/goto?url=x')).toBe(false)
    expect(isGoogleGotoUrl('https://www.google.com/maps')).toBe(false)
    expect(isGoogleGotoUrl('not a url')).toBe(false)
  })
})

describe('resolveGotoUrls', () => {
  it('makes no paid call when nothing is hidden', async () => {
    const out = await resolveGotoUrls(['https://a.com'])
    expect(mockFetch).not.toHaveBeenCalled()
    expect(out.tasksSent).toBe(0)
  })

  it('leaves expired links (url null) and links still pointing at goto unresolved', async () => {
    mockFetch.mockResolvedValue(reply([
      { goto: goto(1), url: 'https://www.ctstours.co.nz/x' },
      { goto: goto(2), url: null },
      { goto: goto(3), url: goto(3) },
    ]))
    const out = await resolveGotoUrls([goto(1), goto(2), goto(3), goto(1)])
    expect(sentUrls(0)).toHaveLength(3)
    expect(Array.from(out.resolved)).toEqual([[goto(1), 'https://www.ctstours.co.nz/x']])
    expect(out.errors).toEqual([])
  })

  it('splits at 100 links and keeps good batches when another fails', async () => {
    const urls = Array.from({ length: 101 }, (_, i) => goto(i))
    mockFetch
      .mockResolvedValueOnce(reply([{ goto: goto(0), url: 'https://a.com/' }]))
      .mockResolvedValueOnce(reply(null, 40501))
    const out = await resolveGotoUrls(urls)
    expect([sentUrls(0).length, sentUrls(1).length]).toEqual([100, 1])
    expect(out.resolved.size).toBe(1)
    expect(out.errors).toHaveLength(1)
    expect(out.errors[0]).toContain('40501')
  })
})
