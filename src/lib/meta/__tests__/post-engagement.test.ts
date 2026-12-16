/**
 * Meta 读取的三条纪律。
 *
 * 这个文件只守能造成真实错报的事：把「问不到」说成 0、把通用参数错说成「帖子被删」、
 * 把 shares 缺席当成零次分享。每一条错了，效果报告都会对客户说谎。
 */

import { describe, it, expect, vi } from 'vitest'
import {
  classifyGraphError,
  engagementFieldsFor,
  engagementNodeFor,
  fetchPostEngagement,
  isUnsupportedFieldError,
  reelBareVideoId,
  resolveEngagementGraphObjectId,
  readShareCount,
  readSummaryCount,
  scrubGraphText,
} from '../post-engagement'
import {
  DOCUMENTED_FIELDS,
  FAKE_COUNTS,
  documentedGraph,
  fieldNames,
  metaNonexistingFieldError,
} from './support/documented-graph'

const POST = '1616575215312482_1750182150247306'
const PAGE = '1616575215312482'
const VIDEO = '1750182150247306'
const TOKEN = 'page-token'

describe('resolveEngagementGraphObjectId', () => {
  it('factory_reel uses explicit video_id when present', () => {
    expect(
      resolveEngagementGraphObjectId({
        postId: POST,
        pageId: PAGE,
        publishSource: 'factory_reel',
        payloadVideoId: '999',
      }),
    ).toBe('999')
  })

  it('factory_reel splits composite post_id when video_id missing', () => {
    expect(
      resolveEngagementGraphObjectId({
        postId: POST,
        pageId: PAGE,
        publishSource: 'factory_reel',
      }),
    ).toBe(VIDEO)
  })

  it('factory_reel falls back to composite post_id when video cannot be parsed', () => {
    expect(
      resolveEngagementGraphObjectId({
        postId: 'not-a-composite',
        pageId: PAGE,
        publishSource: 'factory_reel',
      }),
    ).toBe('not-a-composite')
  })

  it('daily_plan always uses post id', () => {
    expect(
      resolveEngagementGraphObjectId({
        postId: POST,
        pageId: PAGE,
        publishSource: 'daily_plan',
        payloadVideoId: VIDEO,
      }),
    ).toBe(POST)
  })
})

describe('reelBareVideoId', () => {
  it('extracts bare id after page prefix', () => {
    expect(reelBareVideoId(POST, PAGE)).toBe(VIDEO)
    expect(reelBareVideoId('wrong', PAGE)).toBeNull()
  })
})

describe('classifyGraphError', () => {
  it('令牌坏 / 权限不足 是永久的 —— 重试没有意义', () => {
    expect(classifyGraphError({ code: 190, message: 'expired' })).toMatchObject({
      kind: 'permanent',
      reason: 'token_invalid',
    })
    expect(classifyGraphError({ code: 200, message: 'no perm' })).toMatchObject({
      kind: 'permanent',
      reason: 'permission_denied',
    })
  })

  it('🔴 code=100 只有 subcode 33 / message 明说才算帖子没了', () => {
    expect(classifyGraphError({ code: 100, error_subcode: 33, message: 'x' })).toMatchObject({
      kind: 'permanent',
      reason: 'object_gone',
    })
    expect(classifyGraphError({ code: 100, message: 'Object does not exist' })).toMatchObject({
      kind: 'permanent',
      reason: 'object_gone',
    })
  })

  it('🔴 光有 code=100 不许谎称帖子被删 —— 归临时，别下永久结论', () => {
    const r = classifyGraphError({ code: 100, message: 'Tried accessing nonexisting field' })
    expect(r.kind).toBe('transient')
    expect(r.reason).not.toBe('object_gone')
  })

  it('未知错误码归临时 —— 多重试几次便宜，永久跳过一条本可测的帖子贵', () => {
    const r = classifyGraphError({ code: 99999, message: '???' })
    expect(r.kind).toBe('transient')
    expect(r.reason).toBe('graph_unknown')
  })
})

describe('字段读取：数字 / 读不到 / 缺席 三者严格分开', () => {
  it('summary.total_count 是数字才算数字', () => {
    expect(readSummaryCount({ summary: { total_count: 12 } })).toEqual({ kind: 'value', value: 12 })
    expect(readSummaryCount({ summary: { total_count: 0 } })).toEqual({ kind: 'value', value: 0 })
  })

  it('🔴 有对象但读不出 total_count → absent，绝不当 0', () => {
    expect(readSummaryCount({ summary: {} }).kind).toBe('absent')
    expect(readSummaryCount({}).kind).toBe('absent')
    expect(readSummaryCount(undefined).kind).toBe('absent')
  })

  it('🔴 shares 整个字段缺席 → omitted_unverified，不是 0 也不是 absent', () => {
    // Meta 似乎对没被分享的帖子省略这个字段，但我们没有实测证据。
    // 在拿到证据前，宁可少一个数字，也不要编一个 0。
    expect(readShareCount(undefined)).toEqual({ kind: 'omitted_unverified' })
    expect(readShareCount(null)).toEqual({ kind: 'omitted_unverified' })
  })

  it('shares 有 count 才算数字；有对象没 count 是 absent', () => {
    expect(readShareCount({ count: 3 })).toEqual({ kind: 'value', value: 3 })
    expect(readShareCount({}).kind).toBe('absent')
  })
})

function res(body: unknown, status = 200): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as never
}

describe('fetchPostEngagement', () => {
  it('video node id uses same read path (comments.summary on Reel video object)', async () => {
    const r = await fetchPostEngagement(
      VIDEO,
      TOKEN,
      res({
        reactions: { summary: { total_count: 1 } },
        comments: { summary: { total_count: 7 } },
        shares: { count: 0 },
      }),
    )
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.read.comments).toEqual({ kind: 'value', value: 7 })
  })

  it('完整成功 → 三个字段都是数字', async () => {
    const r = await fetchPostEngagement(
      POST,
      TOKEN,
      res({
        reactions: { summary: { total_count: 10 } },
        comments: { summary: { total_count: 2 } },
        shares: { count: 1 },
      }),
    )
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.read.reactions).toEqual({ kind: 'value', value: 10 })
      expect(r.read.shares).toEqual({ kind: 'value', value: 1 })
    }
  })

  it('🔴 只读，不写 —— 请求必须是 GET（不带 method/body）', async () => {
    const f = res({ reactions: { summary: { total_count: 1 } } })
    await fetchPostEngagement(POST, TOKEN, f)
    const call = (f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]
    expect(call[1]).toBeUndefined() // 没有 init → 没有 method、没有 body
    expect(String(call[0])).toContain('graph.facebook.com')
  })

  it('Graph 顶层错误按分类返回，不当成读到了', async () => {
    const r = await fetchPostEngagement(POST, TOKEN, res({ error: { code: 190, message: 'bad' } }))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.failure).toMatchObject({ kind: 'permanent', reason: 'token_invalid' })
  })

  it('🔴 HTTP 200 但不是 JSON（代理错误页）→ 临时，不猜', async () => {
    const f = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('not json')
      },
    }) as never
    const r = await fetchPostEngagement(POST, TOKEN, f)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.failure.kind).toBe('transient')
  })

  it('网络整个抛异常 → 临时', async () => {
    const f = vi.fn().mockRejectedValue(new Error('ECONNRESET')) as never
    const r = await fetchPostEngagement(POST, TOKEN, f)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.failure.kind).toBe('transient')
  })
})

// ─── 工厂片读的是视频那层：只问文档里视频真有的项 ──────────────────────────
//
// 12-11 至 12-16 工厂片的读数次次失败：问了视频那层没有的项（shares、reactions），
// Graph 整条回 #100。假 Graph 照 Meta 文档的字段表收请求（见 support/documented-graph.ts），
// 哪天又往视频那层加了文档里没有的项，这里就会红。

const FAKE_PAGE = '900000000000001'
const FAKE_VIDEO = '900000000000002'
const FAKE_POST = `${FAKE_PAGE}_${FAKE_VIDEO}`
const SECRET = 'EAAfaketoken1234567890abcdefXYZ'

const graph = () => documentedGraph([FAKE_VIDEO])

describe('字段 → 文档里有没有', () => {
  it('🔴 视频那层问的每一项都在 Meta 文档的 Video 字段表里（不问 reactions、shares）', () => {
    const asked = fieldNames(engagementFieldsFor('video'))
    expect(asked).toEqual(['likes', 'comments'])
    for (const name of asked) expect(DOCUMENTED_FIELDS.video).toContain(name)
  })

  it('帖子那层问的每一项都在 Post 字段表里', () => {
    for (const name of fieldNames(engagementFieldsFor('post'))) expect(DOCUMENTED_FIELDS.post).toContain(name)
  })

  it('🔴 假 Graph 真会拦：12-16 线上那版视频请求（reactions + comments）被拒，原文跟线上一字不差', async () => {
    const f = graph()
    const res = await f(
      `https://graph.facebook.com/v21.0/${FAKE_VIDEO}?fields=reactions.summary(true).limit(0),comments.summary(true).limit(0)`,
    )
    expect(res.ok).toBe(false)
    expect(await res.json()).toEqual({
      error: {
        message: '(#100) Tried accessing nonexisting field (reactions)',
        type: 'OAuthException',
        code: 100,
        fbtrace_id: 'FAKE_TRACE_ID',
      },
    })
  })
})

describe('帖子那层 / 视频那层分开问', () => {
  it('问 Graph 的编号就是帖子编号 → 帖子那层；换成视频编号 → 视频那层', () => {
    expect(engagementNodeFor(FAKE_POST, FAKE_POST)).toBe('post')
    expect(engagementNodeFor(FAKE_VIDEO, FAKE_POST)).toBe('video')
  })

  it('🔴 图文帖子的请求一个字都不变（还是问 reactions、comments、shares）', async () => {
    const f = graph()
    const r = await fetchPostEngagement(FAKE_POST, SECRET, f as never)
    expect(String(f.mock.calls[0][0])).toBe(
      `https://graph.facebook.com/v21.0/${FAKE_POST}` +
        '?fields=reactions.summary(true).limit(0),comments.summary(true).limit(0),shares' +
        `&access_token=${SECRET}`,
    )
    expect(r).toEqual({
      ok: true,
      read: {
        reactions: { kind: 'value', value: 4 },
        comments: { kind: 'value', value: 2 },
        shares: { kind: 'value', value: 1 },
      },
    })
  })

  it('不指明是哪一层时按帖子那层问（旧调用方不受影响）', async () => {
    const f = graph()
    await fetchPostEngagement(FAKE_POST, SECRET, f as never)
    const fields = new URL(String(f.mock.calls[0][0])).searchParams.get('fields') ?? ''
    expect(fields.split(',')).toContain('shares')
  })

  it('🔴 工厂片按视频那层问：问 likes 不问 reactions，赞数来自 likes，shares 记「没核实」不记 0', async () => {
    const f = graph()
    const r = await fetchPostEngagement(FAKE_VIDEO, SECRET, f as never, 'video')
    expect(String(f.mock.calls[0][0])).toBe(
      `https://graph.facebook.com/v21.0/${FAKE_VIDEO}` +
        '?fields=likes.summary(total_count).limit(0),comments.summary(true).limit(0)' +
        `&access_token=${SECRET}`,
    )
    expect(r).toEqual({
      ok: true,
      read: {
        reactions: { kind: 'value', value: FAKE_COUNTS.likes },
        comments: { kind: 'value', value: 2 },
        shares: { kind: 'omitted_unverified' },
      },
    })
  })

  it('🔴 视频那层回了对象但没有 likes 总数 → 读不到，绝不当 0', async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ id: FAKE_VIDEO }) }))
    const r = await fetchPostEngagement(FAKE_VIDEO, SECRET, f as never, 'video')
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.read.reactions).toEqual({ kind: 'absent' })
  })

  it('🔴 回归：视频编号按帖子那层问（旧做法）会被假 Graph 拒，图文的分类照旧是临时', async () => {
    const r = await fetchPostEngagement(FAKE_VIDEO, SECRET, graph() as never)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.failure).toMatchObject({ kind: 'transient', reason: 'graph_bad_request', code: 100 })
  })
})

describe('Graph 说「字段不认」：视频那层直接记下原因和原文，不再空转重试', () => {
  /** 12-16 22:05 线上真回的那句，原样当样本。 */
  const realError = () =>
    vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ error: metaNonexistingFieldError('reactions') }) }))

  it('🔴 视频那层碰到这句 → 永久，原因 graph_field_unsupported，detail 里是原文', async () => {
    const r = await fetchPostEngagement(FAKE_VIDEO, SECRET, realError() as never, 'video')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.failure).toMatchObject({ kind: 'permanent', reason: 'graph_field_unsupported', code: 100 })
      expect(r.failure.detail).toContain('(#100) Tried accessing nonexisting field (reactions)')
    }
  })

  it('🔴 帖子那层（图文）碰到同一句，分类照旧是临时 graph_bad_request', async () => {
    const r = await fetchPostEngagement(FAKE_POST, SECRET, realError() as never)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.failure).toMatchObject({ kind: 'transient', reason: 'graph_bad_request' })
  })

  it('🔴 字段不认的原文里带着钥匙（钥匙不像 EAA 开头）→ detail 里抹掉，原样和编码后都抹', async () => {
    const plain = 'plain-secret+value/xyz'
    const f = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({ error: metaNonexistingFieldError('reactions', ` ${plain} ${encodeURIComponent(plain)}`) }),
    }))
    const r = await fetchPostEngagement(FAKE_VIDEO, plain, f as never, 'video')
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.failure.reason).toBe('graph_field_unsupported')
      expect(r.failure.detail).toContain('nonexisting field (reactions) *** ***')
      expect(r.failure.detail).not.toContain(plain)
      expect(r.failure.detail).not.toContain(encodeURIComponent(plain))
    }
  })

  it('字段不认的判据：只认 #100 + nonexisting field；subcode 33（对象没了）不算', () => {
    expect(isUnsupportedFieldError(metaNonexistingFieldError('reactions'))).toBe(true)
    expect(isUnsupportedFieldError({ ...metaNonexistingFieldError('reactions'), error_subcode: 33 })).toBe(false)
    expect(isUnsupportedFieldError({ code: 100, message: 'Unsupported get request.' })).toBe(false)
    expect(isUnsupportedFieldError({ code: 190, message: 'Tried accessing nonexisting field (x)' })).toBe(false)
  })
})

describe('读不到时留下报错原文，钥匙一律抹掉', () => {
  it('Graph 报错：原文完整留在 detail 里', async () => {
    const r = await fetchPostEngagement(FAKE_VIDEO, SECRET, graph() as never)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.failure.detail).toContain('nonexisting field (reactions)')
      expect(r.failure.detail).toContain('fbtrace_id')
    }
  })

  it('🔴 Graph 报错原文里带着钥匙 → 抹掉（原样和编码后两种都抹，钥匙不像 EAA 开头也抹）', async () => {
    const plain = 'plain-secret+value/xyz'
    const f = vi.fn(async () => ({
      ok: false,
      status: 400,
      json: async () => ({
        error: { code: 1, message: `bad token ${plain} / ${encodeURIComponent(plain)}` },
      }),
    }))
    const r = await fetchPostEngagement(FAKE_POST, plain, f as never)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.failure.detail).not.toContain(plain)
      expect(r.failure.detail).not.toContain(encodeURIComponent(plain))
      expect(r.failure.detail).toContain('bad token *** / ***')
    }
  })

  it('🔴 网络错误原文带着完整网址 → reason 和 detail 里都没有钥匙', async () => {
    const f = vi.fn().mockRejectedValue(
      new TypeError(`fetch failed for https://graph.facebook.com/v21.0/1?access_token=${SECRET}&x=1`),
    )
    const r = await fetchPostEngagement(FAKE_POST, SECRET, f as never)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.failure.reason).not.toContain(SECRET)
      expect(r.failure.detail).not.toContain(SECRET)
      expect(r.failure.detail).toContain('access_token=***')
    }
  })

  it('不知道钥匙时也兜底：access_token 参数、EAA 长串都抹', () => {
    const out = scrubGraphText(`x?access_token=abc123&y=1 and ${SECRET} and appsecret_proof=deadbeef`)
    expect(out).not.toContain('abc123')
    expect(out).not.toContain(SECRET)
    expect(out).not.toContain('deadbeef')
    expect(out).toContain('y=1')
  })

  it('原文太长只留前 1000 个字', () => {
    expect(scrubGraphText('a'.repeat(5000))).toHaveLength(1000)
  })
})
