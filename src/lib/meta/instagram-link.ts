/**
 * 主页上绑的 Instagram 专业号：经主页授权给它发内容之前，先确认三件事（2026-12-11 PM「接 IG」）。
 *
 *   ① 主页这一行的授权里有没有 Instagram 那两条（META_INSTAGRAM_SCOPES）——看存下来的 scopes，不用问 Meta；
 *   ② 主页上到底绑没绑 Instagram 专业号——只有问 Meta 才知道（`/{page}?fields=instagram_business_account`，
 *      这个字段只对企业号 / 创作者号返回，个人号读出来就是没有）；
 *   ③ 读不到就说读不到：网络错、Meta 报错、凭据缺 → 'unreadable'，绝不显示成「可以发布」。
 *
 * 这一刀只读，不往 Instagram 发任何东西。账号编号不落库：以后跟发时每次从主页现读，换客户、换账号都不用改代码。
 */

import { GRAPH_BASE } from './graph-base'
import { META_INSTAGRAM_SCOPES } from '@/lib/meta-oauth/client'
import { missingScopes } from '@/lib/platform-oauth/scope-drop'

export type PageInstagramRead =
  | { kind: 'linked'; igUserId: string; username: string | null }
  | { kind: 'not_linked' }
  | { kind: 'unreadable'; reason: string }

export type InstagramViaMetaState =
  /** 权限齐、主页绑着专业号 */
  | { state: 'ready'; igUserId: string; username: string | null }
  /** 主页这一行没有 Instagram 那两条（缺哪项） */
  | { state: 'missing_scopes'; missing: string[] }
  /** 主页上没绑 Instagram 专业号 */
  | { state: 'not_linked' }
  /** 读不到，不能确认 */
  | { state: 'unreadable' }
  /** 这个客户还没有 Facebook 发布主页的授权，谈不上 IG */
  | { state: 'not_connected' }

const READ_TIMEOUT_MS = 8_000
const GRAPH_ID = /^\d{5,32}$/

/** 问 Meta：这个主页绑的 Instagram 专业号是哪个。错误原因只带状态码 / Meta 错误码，不带凭据。 */
export async function readPageInstagramAccount(input: {
  pageId: string
  accessToken: string
  fetcher?: typeof fetch
  timeoutMs?: number
}): Promise<PageInstagramRead> {
  if (!GRAPH_ID.test(input.pageId)) return { kind: 'unreadable', reason: 'bad_page_id' }
  const query = new URLSearchParams({ fields: 'instagram_business_account{id,username}', access_token: input.accessToken })
  const fetcher = input.fetcher ?? fetch
  let res: Response
  try {
    res = await fetcher(`${GRAPH_BASE}/${input.pageId}?${query.toString()}`, {
      method: 'GET', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(input.timeoutMs ?? READ_TIMEOUT_MS),
    })
  } catch {
    return { kind: 'unreadable', reason: 'network' }
  }
  let body: { instagram_business_account?: { id?: unknown; username?: unknown }; error?: { code?: unknown } }
  try {
    body = await res.json() as typeof body
  } catch {
    return { kind: 'unreadable', reason: `http_${res.status}_unparseable` }
  }
  if (!res.ok || body.error) {
    const code = typeof body.error?.code === 'number' ? `_graph_${body.error.code}` : ''
    return { kind: 'unreadable', reason: `http_${res.status}${code}` }
  }
  const account = body.instagram_business_account
  if (account === undefined || account === null) return { kind: 'not_linked' }
  if (typeof account.id !== 'string' || !GRAPH_ID.test(account.id)) return { kind: 'unreadable', reason: 'bad_account_id' }
  const username = typeof account.username === 'string' && account.username.trim() ? account.username.trim() : null
  return { kind: 'linked', igUserId: account.id, username }
}

/**
 * 设置页那一行的结论。`scopes` 为 undefined = 这个客户没有 Facebook 发布主页的授权行；
 * `read` 为 null = 没去问 Meta（缺权限时不用问，拿不到凭据时问不了）。
 */
export function instagramViaMetaState(input: { scopes: unknown | undefined; read: PageInstagramRead | null }): InstagramViaMetaState {
  if (input.scopes === undefined) return { state: 'not_connected' }
  const missing = missingScopes(input.scopes, META_INSTAGRAM_SCOPES)
  if (missing === null) return { state: 'unreadable' }
  if (missing.length > 0) return { state: 'missing_scopes', missing }
  if (!input.read || input.read.kind === 'unreadable') return { state: 'unreadable' }
  if (input.read.kind === 'not_linked') return { state: 'not_linked' }
  return { state: 'ready', igUserId: input.read.igUserId, username: input.read.username }
}
