/**
 * Which posts are read, and what happens when a post cannot be read.
 *
 * This code moved out of processClientComments unchanged; these tests pin what
 * it did there: the Page's own comments and old comments are dropped, a post
 * that cannot be read is remembered instead of being asked for every run, and
 * a rejected token stops the scan.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/meta/token-manager', () => ({ getMetaTokenForClient: vi.fn() }))
vi.mock('@/lib/meta/page-posts', () => ({ fetchPagePosts: vi.fn(), fetchPageReels: vi.fn() }))
vi.mock('@/lib/meta/ads-posts', () => ({ fetchAdStoryIds: vi.fn() }))
vi.mock('@/lib/meta/comments', () => ({ fetchPostCommentsResult: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { fetchPagePosts, fetchPageReels } from '@/lib/meta/page-posts'
import { fetchAdStoryIds } from '@/lib/meta/ads-posts'
import { fetchPostCommentsResult, type CommentFetchFailure, type PageComment } from '@/lib/meta/comments'
import type { PostSkip } from '../comment-post-skips'
import { belongsToPage, collectPostIds, scanComments } from '../comment-scan'

const CLIENT = 'client-test'
const PAGE = '1616575215312482'
const TOKEN = 'page-token'
const DAY = 86_400_000

let storedSkips: unknown
const savedSkips: PostSkip[][] = []

function installDb(): void {
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table !== 'social_comment_config') throw new Error(`unexpected table ${table}`)
    const q = {
      select: () => q,
      eq: () => q,
      update: (row: { unreadable_post_ids: PostSkip[] }) => { savedSkips.push(row.unreadable_post_ids); return q },
      maybeSingle: () => Promise.resolve({ data: { unreadable_post_ids: storedSkips }, error: null }),
      then: (ok: (v: { data: null; error: null }) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
    }
    return q as never
  })
}

function post(fullId: string) {
  return {
    postId: fullId.split('_')[1] ?? fullId, fullId, createdAt: new Date().toISOString(), message: 'a post',
    mediaType: 'photo', reactions: 0, comments: 1, shares: 0, score: 0,
  }
}

function comment(id: string, over: Partial<PageComment> = {}): PageComment {
  return {
    commentId: id, postId: 'p', message: 'hello', fromId: null, fromName: null,
    createdAt: new Date().toISOString(), isFromPage: false, ...over,
  }
}

const failure = (reason: CommentFetchFailure['reason'], code: number | null = null): { ok: false; failure: CommentFetchFailure } => ({
  ok: false, failure: { reason, code, subcode: null, message: `${reason} message`, transient: reason === 'transient' },
})

const target = { clientId: CLIENT, pageId: PAGE, pinnedPostIds: [] as string[], adAccountId: null as string | null, withParent: false }

beforeEach(() => {
  vi.clearAllMocks()
  storedSkips = []
  savedSkips.length = 0
  installDb()
  vi.mocked(fetchPagePosts).mockResolvedValue([])
  vi.mocked(fetchPageReels).mockResolvedValue([])
  vi.mocked(fetchAdStoryIds).mockResolvedValue([])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('collectPostIds', () => {
  it('feed posts by their full id, Reels, and pinned posts', async () => {
    vi.mocked(fetchPagePosts).mockResolvedValue([post(`${PAGE}_1`), post(`${PAGE}_2`)])
    vi.mocked(fetchPageReels).mockResolvedValue([post('9001')])
    const scan = await collectPostIds({ ...target, pinnedPostIds: [`${PAGE}_old`, '', `${PAGE}_1`] }, TOKEN)
    expect(Array.from(scan.postIds)).toEqual([`${PAGE}_1`, `${PAGE}_2`, '9001', `${PAGE}_old`])
    expect(fetchPagePosts).toHaveBeenCalledWith(PAGE, TOKEN, 100, { stats: scan.postStats })
    expect(fetchPageReels).toHaveBeenCalledWith(PAGE, TOKEN, 100, { stats: scan.reelStats })
  })

  it('without an ad account the ads API is not asked, and no user token is looked up', async () => {
    await collectPostIds(target, TOKEN)
    expect(getMetaTokenForClient).not.toHaveBeenCalled()
    expect(fetchAdStoryIds).not.toHaveBeenCalled()
  })

  it('with an ad account: this Page\'s boosted-post stories are added, another Page\'s are not', async () => {
    vi.mocked(getMetaTokenForClient).mockResolvedValue('user-token')
    vi.mocked(fetchAdStoryIds).mockResolvedValue([`${PAGE}_ad1`, '999999_ad2', '7007'])
    const scan = await collectPostIds({ ...target, adAccountId: 'act_1' }, TOKEN)
    expect(fetchAdStoryIds).toHaveBeenCalledWith('act_1', 'user-token')
    expect(Array.from(scan.postIds)).toEqual([`${PAGE}_ad1`, '7007'])
  })

  it('an ad account with no user token, or an ads read that throws, just means no boosted posts', async () => {
    vi.mocked(getMetaTokenForClient).mockResolvedValue(null)
    expect((await collectPostIds({ ...target, adAccountId: 'act_1' }, TOKEN)).postIds.size).toBe(0)
    expect(fetchAdStoryIds).not.toHaveBeenCalled()

    vi.mocked(getMetaTokenForClient).mockResolvedValue('user-token')
    vi.mocked(fetchAdStoryIds).mockRejectedValue(new Error('ads down'))
    vi.mocked(fetchPagePosts).mockResolvedValue([post(`${PAGE}_1`)])
    expect(Array.from((await collectPostIds({ ...target, adAccountId: 'act_1' }, TOKEN)).postIds)).toEqual([`${PAGE}_1`])
  })

  it('belongsToPage is still the rule for "ours"', () => {
    expect(belongsToPage(`${PAGE}_1`, PAGE)).toBe(true)
    expect(belongsToPage('999_1', PAGE)).toBe(false)
    expect(belongsToPage('12345', PAGE)).toBe(true)
  })
})

describe('scanComments', () => {
  const cutoff = () => Date.now() - 3 * DAY

  it('keeps customers\' fresh comments; drops the Page\'s own and anything older than the cutoff', async () => {
    vi.mocked(fetchPostCommentsResult).mockResolvedValue({
      ok: true,
      comments: [
        comment('fresh'),
        comment('ours', { isFromPage: true, fromId: PAGE }),
        comment('old', { createdAt: new Date(Date.now() - 5 * DAY).toISOString() }),
      ],
    })
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`]), cutoff())
    expect(scan.comments.map((c) => c.commentId)).toEqual(['fresh'])
    expect(fetchPostCommentsResult).toHaveBeenCalledWith(`${PAGE}_1`, PAGE, TOKEN, 100, { withParent: false })
    expect(scan).toMatchObject({ skipped: 0, unreadable: 0, permissionDenied: [] })
    expect(scan.tokenInvalid).toBeUndefined()
    // Nothing changed in the list of unreadable posts, so nothing is written.
    expect(savedSkips).toEqual([])
  })

  it('a post that cannot be read is remembered, and one on our own Page refused for permission is reported', async () => {
    vi.mocked(fetchPostCommentsResult)
      .mockResolvedValueOnce(failure('permission_denied', 10))
      .mockResolvedValueOnce(failure('object_gone', 100))
      .mockResolvedValueOnce(failure('permission_denied', 10))
      .mockResolvedValueOnce({ ok: true, comments: [comment('fresh')] })
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`, `${PAGE}_2`, '999_3', `${PAGE}_4`]), cutoff())
    expect(scan).toMatchObject({ unreadable: 3, skipped: 0, permissionDenied: [`${PAGE}_1`] })
    expect(scan.comments.map((c) => c.commentId)).toEqual(['fresh'])
    expect(savedSkips).toHaveLength(1)
    expect(savedSkips[0].map((s) => [s.post_id, s.reason])).toEqual([
      [`${PAGE}_1`, 'permission_denied'], [`${PAGE}_2`, 'object_gone'], ['999_3', 'permission_denied'],
    ])
  })

  it('a passing failure is not remembered and not counted', async () => {
    vi.mocked(fetchPostCommentsResult).mockResolvedValue(failure('transient'))
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`]), cutoff())
    expect(scan).toMatchObject({ unreadable: 0, skipped: 0 })
    expect(savedSkips).toEqual([])
  })

  it('a post still on the unreadable list is not asked for again', async () => {
    const until = new Date(Date.now() + DAY).toISOString()
    storedSkips = [{ post_id: `${PAGE}_1`, reason: 'object_gone', code: 100, message: 'gone', first_seen: until, last_seen: until, retry_after: until }]
    vi.mocked(fetchPostCommentsResult).mockResolvedValue({ ok: true, comments: [] })
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`, `${PAGE}_2`]), cutoff())
    expect(scan.skipped).toBe(1)
    expect(fetchPostCommentsResult).toHaveBeenCalledTimes(1)
    expect(fetchPostCommentsResult).toHaveBeenCalledWith(`${PAGE}_2`, PAGE, TOKEN, 100, { withParent: false })
    expect(savedSkips).toEqual([])
  })

  it('asks for each comment\'s parent only when the caller says so', async () => {
    vi.mocked(fetchPostCommentsResult).mockResolvedValue({ ok: true, comments: [] })
    await scanComments({ ...target, withParent: true }, TOKEN, new Set([`${PAGE}_1`]), cutoff())
    expect(fetchPostCommentsResult).toHaveBeenCalledWith(`${PAGE}_1`, PAGE, TOKEN, 100, { withParent: true })
  })

  it('a post whose wait is over is asked again, and comes off the list when it reads', async () => {
    const past = new Date(Date.now() - DAY).toISOString()
    storedSkips = [{ post_id: `${PAGE}_1`, reason: 'permission_denied', code: 10, message: 'no', first_seen: past, last_seen: past, retry_after: past }]
    vi.mocked(fetchPostCommentsResult).mockResolvedValue({ ok: true, comments: [comment('fresh')] })
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`]), cutoff())
    expect(scan.comments).toHaveLength(1)
    expect(savedSkips).toEqual([[]])
  })

  it('a rejected token stops the scan: later posts are not asked, and the reason is carried back', async () => {
    vi.mocked(fetchPostCommentsResult)
      .mockResolvedValueOnce({ ok: true, comments: [comment('fresh')] })
      .mockResolvedValueOnce(failure('token_invalid', 190))
    const scan = await scanComments(target, TOKEN, new Set([`${PAGE}_1`, `${PAGE}_2`, `${PAGE}_3`]), cutoff())
    expect(fetchPostCommentsResult).toHaveBeenCalledTimes(2)
    expect(scan.tokenInvalid).toBe('token_invalid message')
    expect(scan.comments.map((c) => c.commentId)).toEqual(['fresh'])
    // A token problem is about the whole Page, so no single post is put on the list for it.
    expect(savedSkips).toEqual([])
  })
})
