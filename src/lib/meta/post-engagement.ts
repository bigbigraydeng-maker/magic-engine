/**
 * 读一条已发布 Facebook 帖子的 reactions / comments / shares 总数。
 *
 * 只用 `pages_read_engagement` 拿得到的普通边，不碰 `read_insights` —— 不需要
 * 任何客户重新授权。
 *
 * 三条纪律：
 *  1. 明确的数字才是数字。字段缺席或读不出 total_count 一律记「没读到」，绝不塌成 0；
 *     0 是「实测零次互动」，跟「问不到」混在一起会让效果报告说谎。
 *  2. `shares` 缺席暂不当 0 —— 没有实测证据前记 `omitted_unverified`，宁可少一个
 *     数字也不编一个 0。
 *  3. `code=100` 不等于帖子被删。只有 subcode 33 或 message 明说才是对象没了；
 *     判据对齐 `comments.ts:reasonFor`。
 */

import { GRAPH_BASE } from './graph-base'
import { redactSecrets } from './story-graph'

export type FieldRead =
  | { kind: 'value'; value: number }
  /** 返回了但读不出数字 —— 权限降级或形状意外。 */
  | { kind: 'absent' }
  /** shares 专用：字段整个缺席。没有实证前不当 0。 */
  | { kind: 'omitted_unverified' }

export type GraphFailure = {
  /** permanent：重试无意义，写 unmeasurable 回执。transient：让 Inngest 有界重试。 */
  kind: 'permanent' | 'transient'
  reason: string
  code: number | null
  subcode: number | null
  /** Graph 原样报错（或网络错误原文），钥匙已抹掉。查原因用，不参与判定。 */
  detail?: string
}

export interface EngagementRead {
  reactions: FieldRead
  comments: FieldRead
  shares: FieldRead
}

/**
 * Graph 顶层错误 → 永久 / 临时。
 *
 * 未知错误码归**临时**：多重试几次便宜，把一条本可测的帖子永久跳过很贵；
 * `retries` 上限兜底。与 `comments.ts` 既有哲学一致。
 */
export function classifyGraphError(err: {
  code?: unknown
  error_subcode?: unknown
  message?: unknown
}): GraphFailure {
  const code = typeof err.code === 'number' ? err.code : null
  const subcode = typeof err.error_subcode === 'number' ? err.error_subcode : null
  const message = typeof err.message === 'string' ? err.message : ''
  const at = (kind: GraphFailure['kind'], reason: string) => ({ kind, reason, code, subcode })

  if (code === 190) return at('permanent', 'token_invalid')
  if (code === 10 || code === 200) return at('permanent', 'permission_denied')
  // 🔴 只有 subcode 33 / message 明说，才敢下「帖子没了」这个永久结论。
  if (code === 100 && (subcode === 33 || /does not exist/i.test(message))) {
    return at('permanent', 'object_gone')
  }
  // 其余的 100 是通用参数错 —— 不知道是什么，按临时办，别谎称帖子被删。
  if (code === 100) return at('transient', 'graph_bad_request')
  if (code === 4 || code === 17 || code === 341 || code === 613) return at('transient', 'rate_limited')
  return at('transient', 'graph_unknown')
}

/** `reactions` / `comments`：`{summary:{total_count:N}}`。读不出数字就是 absent。 */
export function readSummaryCount(raw: unknown): FieldRead {
  const summary = raw && typeof raw === 'object' ? (raw as { summary?: unknown }).summary : null
  const total =
    summary && typeof summary === 'object' ? (summary as { total_count?: unknown }).total_count : null
  return typeof total === 'number' && Number.isFinite(total) && total >= 0
    ? { kind: 'value', value: total }
    : { kind: 'absent' }
}

/** `shares`：`{count:N}`，或整个字段缺席。缺席 ≠ 0（纪律 2）。 */
export function readShareCount(raw: unknown): FieldRead {
  if (raw === undefined || raw === null) return { kind: 'omitted_unverified' }
  const count = typeof raw === 'object' ? (raw as { count?: unknown }).count : null
  return typeof count === 'number' && Number.isFinite(count) && count >= 0
    ? { kind: 'value', value: count }
    : { kind: 'absent' }
}

export type FetchEngagementResult =
  | { ok: true; read: EngagementRead }
  | { ok: false; failure: GraphFailure }

/**
 * Factory Reel 登记的 `post_id` 是 `<pageId>_<videoId>`；Graph 读评论要用 bare video id。
 */
export function reelBareVideoId(postId: string, pageId: string): string | null {
  const prefix = `${pageId}_`
  if (!postId.startsWith(prefix)) return null
  const bare = postId.slice(prefix.length)
  return bare.length > 0 ? bare : null
}

/** 选 Graph 节点 id：factory_reel 优先 payload.video_id，再拆 composite post_id；否则用帖 id。 */
export function resolveEngagementGraphObjectId(input: {
  postId: string
  pageId: string
  publishSource: string | null
  payloadVideoId?: string | null
}): string {
  if (input.publishSource !== 'factory_reel') return input.postId
  const explicit =
    typeof input.payloadVideoId === 'string' && input.payloadVideoId.trim().length > 0
      ? input.payloadVideoId.trim()
      : null
  if (explicit) return explicit
  const parsed = reelBareVideoId(input.postId, input.pageId)
  return parsed ?? input.postId
}

/** 帖子那层的字段。图文帖子一直用这一串，不改。 */
const POST_FIELDS = 'reactions.summary(true).limit(0),comments.summary(true).limit(0),shares'
/**
 * 视频那层的字段。视频没有 `shares`（转发数）这一项：问了它，Graph 整条回 #100，
 * 一个数都拿不到。缺席的 shares 照纪律 2 记 `omitted_unverified`，不当 0。
 */
const VIDEO_FIELDS = 'reactions.summary(true).limit(0),comments.summary(true).limit(0)'

/** 读的是帖子那层还是视频那层。 */
export type EngagementNode = 'post' | 'video'

/** 问 Graph 用的编号就是帖子编号 → 帖子那层；换成了别的编号（工厂片的 video id）→ 视频那层。 */
export function engagementNodeFor(graphObjectId: string, postId: string): EngagementNode {
  return graphObjectId === postId ? 'post' : 'video'
}

const MAX_DETAIL_CHARS = 1000

/**
 * 报错原文落日志、落库之前抹掉钥匙：已知的钥匙原样和 URI 编码两种都抹，
 * 再兜底抹掉任何 `access_token=` 参数和 EAA 开头的长串（不知道钥匙时也要抹）。
 */
export function scrubGraphText(text: string, secrets: string[] = []): string {
  return redactSecrets(text, secrets)
    .replace(/(access_token|appsecret_proof)=[^&\s"']*/gi, '$1=***')
    .replace(/EAA[A-Za-z0-9]{20,}/g, '***')
    .slice(0, MAX_DETAIL_CHARS)
}

/** 读一次。只读，绝不写 Facebook。`fetcher` 可注入以便测试。 */
export async function fetchPostEngagement(
  postId: string,
  pageAccessToken: string,
  fetcher: typeof fetch = fetch,
  node: EngagementNode = 'post',
): Promise<FetchEngagementResult> {
  const fields = node === 'video' ? VIDEO_FIELDS : POST_FIELDS
  const url =
    `${GRAPH_BASE}/${encodeURIComponent(postId)}` +
    `?fields=${fields}` +
    `&access_token=${encodeURIComponent(pageAccessToken)}`
  const scrub = (text: string) => scrubGraphText(text, [pageAccessToken])
  const fail = (reason: string): FetchEngagementResult => ({
    ok: false,
    failure: {
      kind: 'transient', reason: scrub(reason).slice(0, 200), code: null, subcode: null, detail: scrub(reason),
    },
  })

  let res: Response
  try {
    res = await fetcher(url)
  } catch (e) {
    return fail(`network:${e instanceof Error ? e.message : String(e)}`)
  }

  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  // 没有可解析的 JSON（代理错误页 / 网关）—— 永远当临时，别猜。
  if (!body) return fail(`http_${res.status}_no_json`)
  if (body.error && typeof body.error === 'object') {
    const graphError = body.error as Record<string, unknown>
    return {
      ok: false,
      failure: { ...classifyGraphError(graphError), detail: scrub(JSON.stringify(graphError)) },
    }
  }
  if (!res.ok) return fail(`http_${res.status}`)

  return {
    ok: true,
    read: {
      reactions: readSummaryCount(body.reactions),
      comments: readSummaryCount(body.comments),
      shares: readShareCount(body.shares),
    },
  }
}
