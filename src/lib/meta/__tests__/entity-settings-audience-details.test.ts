import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAudienceDetailsByIds } from '../entity-settings'

const jsonResponse = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response

afterEach(() => {
  vi.unstubAllGlobals()
})

function urlOf(call: unknown[]): URL {
  return new URL(String(call[0]))
}

describe('fetchAudienceDetailsByIds', () => {
  it('reads one batch by id, GET only, asking for the ledger fields', async () => {
    const mock = vi.fn(async () =>
      jsonResponse({ '1': { id: '1', subtype: 'LOOKALIKE' }, '2': { id: '2' } }),
    )
    vi.stubGlobal('fetch', mock)

    const out = await fetchAudienceDetailsByIds(['1', '2'], 'tok')

    expect(out.rows.map((r) => r.id)).toEqual(['1', '2'])
    expect(out.complete).toBe(true)
    expect(out.error).toBeNull()
    expect(mock).toHaveBeenCalledTimes(1)
    const url = urlOf(mock.mock.calls[0])
    expect(url.searchParams.get('ids')).toBe('1,2')
    const fields = url.searchParams.get('fields') ?? ''
    expect(fields).toContain('lookalike_spec')
    expect(fields).toContain('delivery_status')
    expect(fields).toContain('time_updated')
    expect(url.href).not.toContain('/act_')
  })

  it('chunks 120 ids into 50 + 50 + 20 requests', async () => {
    const mock = vi.fn(async () => jsonResponse({}))
    vi.stubGlobal('fetch', mock)

    const ids = Array.from({ length: 120 }, (_, i) => String(i + 1))
    const out = await fetchAudienceDetailsByIds(ids, 'tok')

    expect(mock).toHaveBeenCalledTimes(3)
    const sizes = mock.mock.calls.map((c) => (urlOf(c).searchParams.get('ids') ?? '').split(',').length)
    expect(sizes).toEqual([50, 50, 20])
    expect(out.rows).toEqual([])
    expect(out.complete).toBe(false)
  })

  it('a rejected batch falls back to per-id reads and reports the unreadable ones', async () => {
    const mock = vi.fn(async (target: string) => {
      const url = new URL(target)
      if (url.searchParams.has('ids')) {
        return jsonResponse({ error: { message: 'bad id', code: 100 } }, 400)
      }
      const id = url.pathname.split('/').pop()
      if (id === '1') return jsonResponse({ id: '1' })
      return jsonResponse({ error: { message: 'gone', code: 100 } }, 400)
    })
    vi.stubGlobal('fetch', mock)

    const out = await fetchAudienceDetailsByIds(['1', '2'], 'tok')

    expect(out.rows.map((r) => r.id)).toEqual(['1'])
    expect(out.complete).toBe(false)
    expect(out.error).not.toBeNull()
  })

  it('drops duplicate and empty ids before asking', async () => {
    const mock = vi.fn(async () => jsonResponse({ '1': { id: '1' } }))
    vi.stubGlobal('fetch', mock)

    await fetchAudienceDetailsByIds(['1', '', '1'], 'tok')

    expect(mock).toHaveBeenCalledTimes(1)
    expect(urlOf(mock.mock.calls[0]).searchParams.get('ids')).toBe('1')
  })

  it('every request is a plain GET (no method override)', async () => {
    const mock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ '1': { id: '1' } }))
    vi.stubGlobal('fetch', mock)

    await fetchAudienceDetailsByIds(['1'], 'tok')

    expect(mock).toHaveBeenCalled()
    for (const call of mock.mock.calls) {
      expect(call[1]?.method).toBeUndefined()
    }
  })
})

describe('fetchAudienceDetailsByIds when Facebook throttles or the token is dead', () => {
  it.each([
    ['rate limited (code 17)', 400, 17],
    ['ads rate limited (code 80004)', 400, 80004],
    ['token expired (code 190)', 400, 190],
    ['HTTP 429', 429, null],
  ])('%s: no per-id fallback and no further batches', async (_label, status, code) => {
    const mock = vi.fn(async () => jsonResponse({ error: { message: 'stop', code } }, status))
    vi.stubGlobal('fetch', mock)

    const ids = Array.from({ length: 120 }, (_, i) => String(i + 1))
    const out = await fetchAudienceDetailsByIds(ids, 'tok')

    expect(mock).toHaveBeenCalledTimes(1)
    expect(out.rows).toEqual([])
    expect(out.complete).toBe(false)
  })

  it('per-id fallback stops once its 30-second budget is spent', async () => {
    const mock = vi.fn(async (target: string) => {
      const url = new URL(target)
      if (url.searchParams.has('ids')) return jsonResponse({ error: { message: 'bad id', code: 100 } }, 400)
      return jsonResponse({ id: url.pathname.split('/').pop() })
    })
    vi.stubGlobal('fetch', mock)
    let t = 0
    // 每读一次时钟走 11 秒：开头 1 次 + 第 1、2、3 个之前各看一次 → 第 3 个之前已超 30 秒
    const now = () => {
      const v = t
      t += 11_000
      return v
    }

    const out = await fetchAudienceDetailsByIds(['1', '2', '3', '4', '5'], 'tok', now)

    expect(out.rows.map((r) => r.id)).toEqual(['1', '2'])
    expect(out.complete).toBe(false)
  })
})

