/**
 * 照 Meta 官方文档办事的假 Graph，给读数测试用。
 *
 * 12-11 至 12-16 工厂片读数全败：问了视频那层没有的项（先是 shares，修完还有 reactions）。
 * 第一次修的时候假 Graph 只拦 shares —— 它只照着「我猜的原因」拦，所以测试全绿、线上照败。
 * 这里改成照文档的字段表拦：节点没列出的项一律按真 Graph 回 #100，
 * 报错原文用 12-16 22:05 线上真回的那句（只把 fbtrace_id 换成假的）。
 *
 * 字段表来源：developers.facebook.com/docs/graph-api/reference/video/ 与
 * /reference/object/reactions/（Graph API v27.0，2026-12-16 读）。
 * reactions 文档只挂在 Comment / PagePost / Post 上；Video 的计数边只有 likes、comments。
 */

import { vi } from 'vitest'

export const DOCUMENTED_FIELDS = {
  video: ['id', 'likes', 'comments', 'sharedposts', 'captions', 'description', 'permalink_url', 'length', 'created_time', 'updated_time'],
  post: ['id', 'reactions', 'comments', 'shares', 'message', 'permalink_url', 'created_time'],
} as const

export type DocumentedNode = keyof typeof DOCUMENTED_FIELDS

/** 12-16 22:05 线上真回的报错（fbtrace_id 换成假的）。 */
export function metaNonexistingFieldError(field: string, extra = ''): Record<string, unknown> {
  return {
    message: `(#100) Tried accessing nonexisting field (${field})${extra}`,
    type: 'OAuthException',
    code: 100,
    fbtrace_id: 'FAKE_TRACE_ID',
  }
}

/** `likes.summary(total_count).limit(0),comments...` → ['likes', 'comments']。 */
export function fieldNames(fields: string): string[] {
  return fields
    .split(',')
    .map((part) => part.trim().split(/[.{]/)[0])
    .filter((name) => name.length > 0)
}

export const FAKE_COUNTS = { reactions: 4, likes: 3, comments: 2, shares: 1 } as const

function countFor(name: string): unknown {
  if (name === 'shares') return { count: FAKE_COUNTS.shares }
  if (name === 'likes' || name === 'reactions' || name === 'comments') {
    return { data: [], summary: { total_count: FAKE_COUNTS[name] } }
  }
  return undefined
}

/**
 * `videoIds` 里的编号按视频节点收，其余按帖子节点收。
 * 只回问到的项；问了节点没有的项 → 400 + 真 Graph 的报错原文（`errorExtra` 可附带测试用的尾巴）。
 */
export function documentedGraph(videoIds: readonly string[], errorExtra = '') {
  return vi.fn(async (url: string) => {
    const u = new URL(url)
    const id = decodeURIComponent(u.pathname.split('/').pop() ?? '')
    const node: DocumentedNode = videoIds.includes(id) ? 'video' : 'post'
    const allowed: readonly string[] = DOCUMENTED_FIELDS[node]
    const names = fieldNames(u.searchParams.get('fields') ?? '')
    const unknown = names.find((name) => !allowed.includes(name))
    if (unknown !== undefined) {
      return { ok: false, status: 400, json: async () => ({ error: metaNonexistingFieldError(unknown, errorExtra) }) }
    }
    const body: Record<string, unknown> = { id }
    for (const name of names) {
      const value = countFor(name)
      if (value !== undefined) body[name] = value
    }
    return { ok: true, status: 200, json: async () => body }
  })
}
