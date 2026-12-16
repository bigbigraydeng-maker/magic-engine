/**
 * 读数任务整条跑一遍：工厂片按视频那层问、图文按帖子那层问，读不到时报错原文落库且没有钥匙。
 *
 * 12-11 至 12-16 工厂片读数全失败：问了视频那层没有的项（shares、reactions），Graph 回 #100。
 * 第一次修只去掉 shares，测试里的假网络也只拦 shares，所以测试绿、线上照败。
 * 这里改用照 Meta 文档字段表收请求的假网络（../../../meta/__tests__/support/documented-graph），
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
import {
  FAKE_COUNTS,
  documentedGraph,
  fieldNames,
  metaNonexistingFieldError,
} from '@/lib/meta/__tests__/support/documented-graph'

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

type Fetcher = ReturnType<typeof vi.fn>

/** 照 Meta 文档字段表收请求的假 Graph：视频编号只认文档里视频有的项。 */
const graphForReel = () => documentedGraph([VIDEO])

/** 每次都回同一个 Graph 错误（测试报错原文和抹钥匙用）。 */
function failingGraph(error: Record<string, unknown>) {
  return vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error }) }))
}

const step = {
  run: vi.fn(async (_id: string, fn: () => unknown) => fn()),
  sleepUntil: vi.fn(async () => undefined),
}

function run(payload: Record<string, unknown>, fetcher: Fetcher) {
  const fn = createMeasureFunction({ supabase: supabaseWithPayload(payload) as never, fetcher: fetcher as never })
  return internals(fn).fn({ event: { data: measureDue }, step })
}

function fieldsAsked(fetcher: Fetcher): string[] {
  return fieldNames(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('fields') ?? '')
}

interface SnapshotInput {
  status: string
  reason?: string
  missing: Record<string, string>
  graphCode?: number | null
}
function snapshotInput(): SnapshotInput {
  return store.recordSnapshot.mock.calls[0][1] as SnapshotInput
}

beforeEach(() => {
  store.recordSnapshot.mockClear()
  store.verifyActionIdentity.mockClear()
})

describe('整条读数链：片子 / 图文分开问', () => {
  it('🔴 工厂片：问视频编号、只问 likes 和 comments，读到赞和评论，回执是 partial（shares 没核实）', async () => {
    const graph = graphForReel()
    const out = await run(REEL_PAYLOAD, graph)
    expect(String(graph.mock.calls[0][0])).toContain(`/${VIDEO}?`)
    expect(fieldsAsked(graph)).toEqual(['likes', 'comments'])
    expect(out).toMatchObject({ ok: true, status: 'partial', values: { likes: FAKE_COUNTS.likes, comments: 2 } })
    expect(store.recordSnapshot).toHaveBeenCalledTimes(1)
    expect(snapshotInput()).toMatchObject({ status: 'partial', missing: { shares: 'omitted_unverified' } })
  })

  it('🔴 图文：照旧问帖子编号、要 reactions 和 shares，三个数都读到', async () => {
    const graph = graphForReel()
    const out = await run(IMAGE_PAYLOAD, graph)
    expect(String(graph.mock.calls[0][0])).toContain(`/${POST}?`)
    expect(fieldsAsked(graph)).toEqual(['reactions', 'comments', 'shares'])
    expect(out).toMatchObject({ ok: true, status: 'ok', values: { likes: 4, comments: 2, shares: 1 } })
  })
})

describe('🔴 碰到 Meta 12-16 22:05 真回的那句「字段不认」', () => {
  it('工厂片：不再抛给重试、不再落成「重试用完」，当场写回执：原因 graph_field_unsupported + 报错原文', async () => {
    const out = await run(REEL_PAYLOAD, failingGraph(metaNonexistingFieldError('reactions')))
    expect(out).toMatchObject({ ok: false })
    expect(store.recordSnapshot).toHaveBeenCalledTimes(1)
    const input = snapshotInput()
    expect(input.status).toBe('unmeasurable')
    expect(input.reason).toBe('graph_field_unsupported')
    expect(input.reason).not.toBe('retries_exhausted')
    expect(input.graphCode).toBe(100)
    expect(input.missing.__error).toContain('(#100) Tried accessing nonexisting field (reactions)')
  })

  it('图文碰到同一句：照旧抛给重试（图文那条路不改）', async () => {
    const error = await run(IMAGE_PAYLOAD, failingGraph(metaNonexistingFieldError('reactions'))).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    expect(error instanceof Error ? error.message : '').toContain('transient:graph_bad_request')
    expect(store.recordSnapshot).not.toHaveBeenCalled()
  })
})

describe('读不到时：报错原文进日志和回执，钥匙两处都抹掉', () => {
  it('🔴 临时错误抛给重试：错误信息带 Graph 原文，没有钥匙', async () => {
    const graph = failingGraph({ code: 4, message: `Application request limit reached token=${SECRET}` })
    const error = await run(REEL_PAYLOAD, graph).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(Error)
    const message = error instanceof Error ? error.message : ''
    expect(message).toContain('transient:rate_limited')
    expect(message).toContain('Application request limit reached')
    expect(message).not.toContain(SECRET)
    expect(store.recordSnapshot).not.toHaveBeenCalled()
  })

  it('🔴 字段不认的原文里带着钥匙 → 回执里抹掉', async () => {
    await run(REEL_PAYLOAD, failingGraph(metaNonexistingFieldError('reactions', ` token=${SECRET}`)))
    const input = snapshotInput()
    expect(input.missing.__error).toContain('nonexisting field (reactions)')
    expect(input.missing.__error).not.toContain(SECRET)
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
