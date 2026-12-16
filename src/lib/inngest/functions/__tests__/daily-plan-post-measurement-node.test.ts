/**
 * 读数任务整条跑一遍：工厂片按视频那层问、图文按帖子那层问，读不到时报错原文落库且没有钥匙。
 *
 * 12-11 起工厂片 5 次读数全失败、原因没留下：问视频要了 shares，Graph 回 #100，
 * 重试用完后 onFailure 只写了 retries_exhausted。这里用照真 Graph 规矩办事的假网络
 * 把整条链（核身份 → 定编号 → 读 Graph → 写回执 / 重试用完写回执）跑一遍。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  verifyActionIdentity: vi.fn(async () => ({ ok: true as const })),
  recordSnapshot: vi.fn(async (_db: unknown, _input: unknown) => 'written' as const),
}))

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn(), rpc: vi.fn() } }))
vi.mock('@/lib/meta/token-manager', () => ({ getStoredPageToken: vi.fn(async () => SECRET) }))
vi.mock('@/lib/social/post-measurement-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/social/post-measurement-store')>()
  return { ...actual, verifyActionIdentity: store.verifyActionIdentity, recordSnapshot: store.recordSnapshot }
})

import { createMeasureFunction, errorNote } from '../daily-plan-post-measurement'

const SECRET = 'EAAfaketoken1234567890abcdefXYZ'
const PAGE = '900000000000001'
const VIDEO = '900000000000002'
const POST = `${PAGE}_${VIDEO}`

/** Inngest 函数对象上的处理函数和失败钩子（其他函数测试用的同一座桥）。 */
interface FnInternals {
  fn: (args: unknown) => Promise<unknown>
  opts: { onFailure: (args: { event: unknown; error: Error }) => Promise<unknown> }
}
function internals(fn: object): FnInternals {
  return fn as FnInternals
}

const measureDue = {
  client_id: 'client-1',
  action_id: 'action-1',
  idempotency_key: 'factory-reel:wo-1:video-1',
  post_id: POST,
  page_id: PAGE,
  window_hours: 72,
  target_at: '2026-12-14T05:19:49.026Z',
}

function supabaseWithPayload(payload: Record<string, unknown>) {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { payload }, error: null }) }) }),
    }),
  }
}

const REEL_PAYLOAD = { source: 'factory_reel', video_id: VIDEO, post_id: POST, page_id: PAGE }
const IMAGE_PAYLOAD = { source: 'daily_plan', post_id: POST, page_id: PAGE }

/** 照真 Graph 规矩：视频编号被问 shares → #100；其余照常给数。 */
function strictGraph(alwaysFail = false) {
  return vi.fn(async (url: string) => {
    const u = new URL(url)
    const id = decodeURIComponent(u.pathname.split('/').pop() ?? '')
    const fields = (u.searchParams.get('fields') ?? '').split(',')
    if (alwaysFail || (id === VIDEO && fields.includes('shares'))) {
      return {
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            message: `(#100) Tried accessing nonexisting field (shares) on node type (Video) token=${SECRET}`,
            type: 'OAuthException',
            code: 100,
            fbtrace_id: 'AbCdEf',
          },
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        reactions: { summary: { total_count: 4 } },
        comments: { summary: { total_count: 2 } },
        ...(id === POST ? { shares: { count: 1 } } : {}),
      }),
    }
  })
}

const step = {
  run: vi.fn(async (_id: string, fn: () => unknown) => fn()),
  sleepUntil: vi.fn(async () => undefined),
}

function run(payload: Record<string, unknown>, fetcher: ReturnType<typeof strictGraph>) {
  const fn = createMeasureFunction({ supabase: supabaseWithPayload(payload) as never, fetcher: fetcher as never })
  return internals(fn).fn({ event: { data: measureDue }, step })
}

function fieldsAsked(fetcher: ReturnType<typeof strictGraph>): string[] {
  return (new URL(String(fetcher.mock.calls[0][0])).searchParams.get('fields') ?? '').split(',')
}

function snapshotInput(): { status: string; reason?: string; missing: Record<string, string> } {
  return store.recordSnapshot.mock.calls[0][1] as { status: string; reason?: string; missing: Record<string, string> }
}

beforeEach(() => {
  store.recordSnapshot.mockClear()
  store.verifyActionIdentity.mockClear()
})

describe('整条读数链：片子 / 图文分开问', () => {
  it('🔴 工厂片：问视频编号、不要 shares，读到赞和评论，回执是 partial（shares 没核实）', async () => {
    const graph = strictGraph()
    const out = await run(REEL_PAYLOAD, graph)
    expect(String(graph.mock.calls[0][0])).toContain(`/${VIDEO}?`)
    expect(fieldsAsked(graph)).not.toContain('shares')
    expect(out).toMatchObject({ ok: true, status: 'partial', values: { likes: 4, comments: 2 } })
    expect(store.recordSnapshot).toHaveBeenCalledTimes(1)
    expect(snapshotInput()).toMatchObject({ status: 'partial', missing: { shares: 'omitted_unverified' } })
  })

  it('🔴 图文：照旧问帖子编号、要 shares，三个数都读到', async () => {
    const graph = strictGraph()
    const out = await run(IMAGE_PAYLOAD, graph)
    expect(String(graph.mock.calls[0][0])).toContain(`/${POST}?`)
    expect(fieldsAsked(graph)).toContain('shares')
    expect(out).toMatchObject({ ok: true, status: 'ok', values: { likes: 4, comments: 2, shares: 1 } })
  })
})

describe('读不到时：报错原文进日志和回执，钥匙两处都抹掉', () => {
  it('🔴 临时错误抛给重试：错误信息带 Graph 原文，没有钥匙', async () => {
    const error = await run(REEL_PAYLOAD, strictGraph(true)).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    const message = error instanceof Error ? error.message : ''
    expect(message).toContain('transient:graph_bad_request')
    expect(message).toContain('nonexisting field (shares)')
    expect(message).not.toContain(SECRET)
    expect(store.recordSnapshot).not.toHaveBeenCalled()
  })

  it('🔴 重试用完：回执记 retries_exhausted，原文放在 missing.__error，没有钥匙', async () => {
    const fn = createMeasureFunction({ supabase: supabaseWithPayload(REEL_PAYLOAD) as never })
    await internals(fn).opts.onFailure({
      event: { data: { event: { data: measureDue } } },
      error: new Error(`transient:graph_bad_request {"message":"(#100) x","url":"/v21.0/1?access_token=${SECRET}"}`),
    })
    expect(store.recordSnapshot).toHaveBeenCalledTimes(1)
    const input = snapshotInput()
    expect(input.status).toBe('unmeasurable')
    expect(input.reason).toBe('retries_exhausted')
    expect(input.missing.__error).toContain('transient:graph_bad_request')
    expect(input.missing.__error).not.toContain(SECRET)
  })

  it('永久错误（钥匙失效）：原文也进回执，reason 仍是固定词', async () => {
    const graph = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: { code: 190, message: `Session expired ${SECRET}` } }),
    }))
    await run(REEL_PAYLOAD, graph as never)
    const input = snapshotInput()
    expect(input.reason).toBe('token_invalid')
    expect(input.missing.__error).toContain('Session expired')
    expect(input.missing.__error).not.toContain(SECRET)
  })

  it('没有原文就不写 __error', () => {
    expect(errorNote(undefined)).toEqual({})
    expect(errorNote('  ')).toEqual({})
  })
})
