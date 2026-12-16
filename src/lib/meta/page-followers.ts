/**
 * 读一个 Facebook 主页现在的粉丝数（只读）。
 *
 * 只问 `followers_count` 一项：Meta 官方 Page 节点文档（Graph API v27.0）列了这个字段，
 * 「Number of page followers」。不问 `fan_count`：新版主页上它返回的也是 followers_count，
 * 两个都问只是多一项可能被拒的字段（视频那层多问一项不存在的字段，整条读数就全失败过）。
 *
 * 跟读数纪律一样：读出明确的数字才算数字，读不到绝不当 0。
 */

import { GRAPH_BASE } from './graph-base'
import { scrubGraphText } from './post-engagement'

export type PageFollowersRead =
  | { ok: true; followers: number }
  | { ok: false; reason: string }

export async function fetchPageFollowers(
  pageId: string,
  pageAccessToken: string,
  fetcher: typeof fetch = fetch,
): Promise<PageFollowersRead> {
  const url =
    `${GRAPH_BASE}/${encodeURIComponent(pageId)}` +
    `?fields=followers_count&access_token=${encodeURIComponent(pageAccessToken)}`
  const scrub = (text: string) => scrubGraphText(text, [pageAccessToken]).slice(0, 300)

  let res: Response
  try {
    res = await fetcher(url)
  } catch (e) {
    return { ok: false, reason: scrub(`network:${e instanceof Error ? e.message : String(e)}`) }
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return { ok: false, reason: `http_${res.status}_no_json` }
  if (body.error && typeof body.error === 'object') {
    return { ok: false, reason: scrub(`graph_error:${JSON.stringify(body.error)}`) }
  }
  if (!res.ok) return { ok: false, reason: `http_${res.status}` }

  const count = body.followers_count
  return typeof count === 'number' && Number.isInteger(count) && count >= 0
    ? { ok: true, followers: count }
    : { ok: false, reason: 'followers_count_absent' }
}
