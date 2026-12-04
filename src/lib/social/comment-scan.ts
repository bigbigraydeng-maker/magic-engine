/**
 * Comment auto-reply — which posts to read, and reading their comments.
 *
 * The first half of one client's run (see comment-autoreply-engine.ts): gather
 * the post ids worth scanning, then read each post's comments while remembering
 * the posts that cannot be read, so they are not asked for again every run.
 * Nothing here replies, hides or messages.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { fetchPagePosts, fetchPageReels, type HalvingStats } from '@/lib/meta/page-posts'
import { fetchAdStoryIds } from '@/lib/meta/ads-posts'
import { fetchPostCommentsResult, type PageComment } from '@/lib/meta/comments'
import {
  isPersistableFailure,
  isStillSkipped,
  loadPostSkips,
  mergeSkip,
  savePostSkips,
  type PostSkip,
} from './comment-post-skips'

/**
 * Is this post id one of OUR Page's objects?
 *
 * Page feed posts and ad story ids look like `<page_id>_<post_id>`; Reels and
 * videos are a bare numeric id and only ever reach us from this Page's own
 * endpoints, so they count as ours.
 */
export function belongsToPage(postId: string, pageId: string): boolean {
  return !postId.includes('_') || postId.startsWith(`${pageId}_`)
}

export interface PostIdScan {
  postIds: Set<string>
  postStats: HalvingStats
  reelStats: HalvingStats
}

/** What the scan needs to know about the client: its id, its Page and (for boosted posts) its ad account. */
export interface ScanTarget {
  clientId: string
  pageId: string
  pinnedPostIds: readonly string[]
  adAccountId: string | null
  /** Also ask Meta which comments are replies under another comment (the auto-answer modes need it). */
  withParent: boolean
}

/**
 * The posts to read comments from: recent feed posts + Reels (whose comments
 * live on the video object, not the /published_posts representation) + any
 * pinned evergreen posts + this Page's boosted-post stories.
 */
export async function collectPostIds(target: ScanTarget, pageToken: string): Promise<PostIdScan> {
  const postStats: HalvingStats = { halvings: 0, finalLimit: 100 }
  const reelStats: HalvingStats = { halvings: 0, finalLimit: 100 }
  const [recent, reels] = await Promise.all([
    fetchPagePosts(target.pageId, pageToken, 100, { stats: postStats }),
    fetchPageReels(target.pageId, pageToken, 100, { stats: reelStats }),
  ])
  // 🔴 用 fullId（`<page_id>_<post_id>`），不是拆过的 postId。
  //    /comments 边上给裸 id，Graph 会把它当成老式 singular status 对象，
  //    直接回 #12「该端点自 v2.4 起已下线」—— 2026-08-15 生产日志里那批
  //    每半小时重复一次的 400 就是这么来的。Reels 的 fullId 就是视频 id，
  //    两边可以一视同仁。
  const postIds = new Set([...recent.map(p => p.fullId), ...reels.map(r => r.fullId)])
  for (const pid of target.pinnedPostIds) if (pid) postIds.add(pid)
  // Boosted posts/Reels carry paid-delivery comments on the ad's story object,
  // which the organic endpoints undercount. Pull those story ids via the Ads API.
  // The ads API needs the user token, not the Page token; without one (a
  // client connected only through OAuth) boosted-post comments are skipped.
  const userToken = target.adAccountId ? await getMetaTokenForClient(target.clientId) : null
  if (target.adAccountId && userToken) {
    const storyIds = await fetchAdStoryIds(target.adAccountId, userToken).catch(() => [])
    // 广告账户里会混进**别人主页**的素材（老广告、合作方主页）。用本主页的
    // token 去读它们，Meta 一律回 #10 —— 那不是我们缺权限，是根本不该问。
    for (const sid of storyIds) if (belongsToPage(sid, target.pageId)) postIds.add(sid)
  }
  return { postIds, postStats, reelStats }
}

export interface CommentScan {
  /** Comments not written by the Page and not older than the cutoff. */
  comments: PageComment[]
  skipped: number
  unreadable: number
  permissionDenied: string[]
  /** Set when the token itself was rejected: the scan stopped there. */
  tokenInvalid?: string
}

/**
 * Read each post's comments. `cutoff` (epoch ms) bounds COMMENT freshness, not
 * post age — an evergreen post from months ago that still gets fresh comments
 * must be handled.
 */
export async function scanComments(
  target: Pick<ScanTarget, 'clientId' | 'pageId' | 'withParent'>,
  pageToken: string,
  postIds: ReadonlySet<string>,
  cutoff: number,
): Promise<CommentScan> {
  const now = new Date()
  const skips = new Map<string, PostSkip>()
  for (const s of await loadPostSkips(supabaseAdmin, target.clientId)) skips.set(s.post_id, s)
  const scan: CommentScan = { comments: [], skipped: 0, unreadable: 0, permissionDenied: [] }
  // 名单没变就不写库 —— 每 30 分钟一次无意义的 UPDATE 没有任何收益
  let skipsChanged = false

  for (const postId of Array.from(postIds)) {
    if (isStillSkipped(skips.get(postId), now)) {
      scan.skipped++
      continue
    }
    const r = await fetchPostCommentsResult(postId, target.pageId, pageToken, 100, { withParent: target.withParent })
    if (r.ok) {
      // 读通了就把旧标记撤掉 —— 权限补上 / 帖子恢复后不该还挂着
      if (skips.delete(postId)) skipsChanged = true
      scan.comments.push(...r.comments.filter(c => !c.isFromPage && new Date(c.createdAt).getTime() >= cutoff))
      continue
    }
    if (r.failure.reason === 'token_invalid') {
      // 令牌本身被拒 —— 剩下的帖子问一遍也是同一个答案，这一轮到此为止
      scan.tokenInvalid = r.failure.message
      break
    }
    if (!isPersistableFailure(r.failure)) continue
    scan.unreadable++
    if (r.failure.reason === 'permission_denied' && belongsToPage(postId, target.pageId)) {
      scan.permissionDenied.push(postId)
    }
    skips.set(postId, mergeSkip(skips.get(postId), postId, r.failure, now))
    skipsChanged = true
  }
  if (skipsChanged) await savePostSkips(supabaseAdmin, target.clientId, Array.from(skips.values()))
  return scan
}
