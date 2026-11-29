/**
 * Auto-reply must ask routeComment before any Meta write.
 * Price, complaint, refund, praise that is not a greeting or FAQ, an unknown
 * route, and a routing throw record the existing human handoff and do not
 * reply or DM. Confident spam is still hidden. A classifier throw does not
 * hide and is queued. A greeting and an FAQ still use the previous send path.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const routingHold = vi.hoisted(() => ({
  actual: null as null | typeof import('../comment-routing').routeComment,
}))

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/meta/page-sync-authorization', () => ({ authorizeConfiguredPage: vi.fn() }))
vi.mock('@/lib/meta/token-manager', () => ({ getMetaTokenForClient: vi.fn() }))
vi.mock('@/lib/meta/page-posts', () => ({ fetchPagePosts: vi.fn(), fetchPageReels: vi.fn(), fetchPostText: vi.fn() }))
vi.mock('../comment-tour-draft', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../comment-tour-draft')>()
  return { ...actual, draftTourAnswer: vi.fn() }
})
vi.mock('../weekly-loop/fact-aliases', () => ({ loadSocialFactSource: vi.fn() }))
vi.mock('@/lib/meta/ads-posts', () => ({ fetchAdStoryIds: vi.fn() }))
vi.mock('@/lib/meta/comments', () => ({
  fetchPostCommentsResult: vi.fn(),
  replyToComment: vi.fn(),
  sendPrivateReply: vi.fn(),
  hideComment: vi.fn(),
  pageHasReplied: vi.fn(),
}))
vi.mock('../comment-classifier', () => ({ classifyComment: vi.fn() }))
vi.mock('../comment-routing', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../comment-routing')>()
  routingHold.actual = actual.routeComment
  return { ...actual, routeComment: vi.fn(actual.routeComment) }
})

import { supabaseAdmin } from '@/lib/supabase'
import { authorizeConfiguredPage } from '@/lib/meta/page-sync-authorization'
import { fetchPagePosts, fetchPageReels, fetchPostText } from '@/lib/meta/page-posts'
import { draftTourAnswer } from '../comment-tour-draft'
import { loadSocialFactSource } from '../weekly-loop/fact-aliases'
import { fetchPostCommentsResult, hideComment, replyToComment, sendPrivateReply } from '@/lib/meta/comments'
import { classifyComment, type CommentDecision } from '../comment-classifier'
import { routeComment, type CommentRoutingInput } from '../comment-routing'
import { processClientComments, type CommentConfig } from '../comment-autoreply-engine'

const PAGE = 'page-test'
const POST = 'page-test_post-1'

const config: CommentConfig = {
  client_id: 'client-test',
  fb_page_id: PAGE,
  auto_reply_praise: true,
  auto_reply_question: true,
  auto_reply_complaint: true,
  auto_hide_spam: true,
  private_reply_enabled: true,
  lookback_days: 3,
  max_replies_per_run: 10,
}

interface DbResult {
  data: unknown
  error: { message: string } | null
  /** Rows counted by a head/count read (the 24-hour private-message count). */
  count?: number
}

interface Query {
  select: (...args: unknown[]) => Query
  eq: (...args: unknown[]) => Query
  in: (...args: unknown[]) => Query
  gte: (...args: unknown[]) => Query
  insert: (row: unknown) => Query
  update: (row: unknown) => Query
  maybeSingle: () => Promise<DbResult>
  single: () => Promise<DbResult>
  then: (
    onFulfilled: (value: DbResult) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => Promise<unknown>
}

const engagementUpdates: unknown[] = []
const flywheelInserts: unknown[] = []

function query(resolve: () => DbResult, onUpdate?: (row: unknown) => void, onInsert?: (row: unknown) => void): Query {
  let mode: 'read' | 'insert' | 'update' = 'read'
  const q: Query = {
    select: () => q,
    eq: () => q,
    in: () => q,
    gte: () => q,
    insert: (row) => {
      mode = 'insert'
      onInsert?.(row)
      return q
    },
    update: (row) => {
      mode = 'update'
      onUpdate?.(row)
      return q
    },
    maybeSingle: () => Promise.resolve(resolve()),
    single: () => Promise.resolve(mode === 'insert' ? { data: { id: 'row-1', attempts: 1 }, error: null } : resolve()),
    then: (onFulfilled, onRejected) => Promise.resolve(resolve()).then(onFulfilled, onRejected),
  }
  return q
}

function rowQuery(data: unknown): Query {
  return query(() => ({ data, error: null }))
}

function installDb(): void {
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === 'clients') {
      return rowQuery({ name: 'Example Travel', domain: 'example.test', meta_ad_account_id: null }) as never
    }
    if (table === 'social_comment_config') return rowQuery({ unreadable_post_ids: [] }) as never
    if (table === 'social_comment_engagements') return query(() => ({ data: [], error: null, count: 0 }), (row) => engagementUpdates.push(row)) as never
    if (table === 'flywheel_actions') return query(() => ({ data: null, error: null }), undefined, (row) => flywheelInserts.push(row)) as never
    throw new Error(`unexpected table ${table}`)
  })
}

function wouldSend(over: Partial<CommentDecision> = {}): CommentDecision {
  return {
    category: 'question',
    confidence: 0.9,
    publicReply: 'public-template',
    publicReplyAfterDm: 'public-after-dm',
    privateReply: 'private-template',
    shouldHide: false,
    needsHuman: true,
    guardrailFlags: [],
    replySource: 'fallback',
    ...over,
  }
}

async function run(message: string, decision: CommentDecision | Error, over: Partial<CommentConfig> = {}) {
  if (decision instanceof Error) vi.mocked(classifyComment).mockRejectedValue(decision)
  else vi.mocked(classifyComment).mockResolvedValue(decision)
  vi.mocked(fetchPagePosts).mockResolvedValue([{
    postId: 'post-1',
    fullId: POST,
    createdAt: new Date().toISOString(),
    message: 'a post',
    mediaType: 'photo',
    reactions: 0,
    comments: 1,
    shares: 0,
    score: 0,
  }])
  vi.mocked(fetchPageReels).mockResolvedValue([])
  vi.mocked(fetchPostCommentsResult).mockResolvedValue({
    ok: true,
    comments: [{
      commentId: 'comment-1',
      postId: POST,
      message,
      fromId: 'person-1',
      fromName: 'Sam',
      createdAt: new Date().toISOString(),
      isFromPage: false,
    }],
  })
  return processClientComments({ ...config, ...over })
}

function expectNoMetaWrite(): void {
  expect(replyToComment).not.toHaveBeenCalled()
  expect(sendPrivateReply).not.toHaveBeenCalled()
  expect(hideComment).not.toHaveBeenCalled()
  expect(flywheelInserts).toEqual([])
  expect(engagementUpdates).toEqual([
    expect.objectContaining({
      needs_human: true,
      reply_status: 'pending',
      public_reply_id: null,
      public_reply_text: null,
      private_reply_sent: false,
      hidden: false,
    }),
  ])
}

beforeEach(() => {
  vi.clearAllMocks()
  engagementUpdates.length = 0
  flywheelInserts.length = 0
  delete process.env.SOCIAL_COMMENT_AUTOREPLY_KILL
  delete process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL
  delete process.env.SOCIAL_COMMENT_TOUR_DRAFT_KILL
  // Default: the client has no published catalog, so nothing is ever drafted.
  vi.mocked(loadSocialFactSource).mockResolvedValue({ ok: false, reason: 'catalog_not_published' })
  vi.mocked(authorizeConfiguredPage).mockResolvedValue({ ok: true, pageToken: 'page-token', via: 'staff_verified' })
  vi.mocked(replyToComment).mockResolvedValue('reply-1')
  vi.mocked(sendPrivateReply).mockResolvedValue({ ok: true })
  vi.mocked(hideComment).mockResolvedValue(true)
  const actual = routingHold.actual
  if (!actual) throw new Error('routeComment actual missing')
  vi.mocked(routeComment).mockImplementation((input: CommentRoutingInput) => actual(input))
  installDb()
})

describe('comment auto-reply route gate', () => {
  it('a price question produces no Meta write', async () => {
    const res = await run('How much is this tour?', wouldSend())
    expectNoMetaWrite()
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, hidden: 0, needs_human: 1, failed: 0 })
    expect(engagementUpdates[0]).toMatchObject({ guardrail_flags: ['not_greeting_or_faq'] })
  })

  it('a complaint produces no Meta write', async () => {
    const res = await run('Terrible service', wouldSend({ category: 'complaint' }))
    expectNoMetaWrite()
    expect(res.needs_human).toBe(1)
  })

  it('a refund request produces no Meta write', async () => {
    const res = await run('I need a refund please', wouldSend({ category: 'complaint' }))
    expectNoMetaWrite()
    expect(res.needs_human).toBe(1)
  })

  it('a routing error produces no Meta write', async () => {
    vi.mocked(routeComment).mockImplementation(() => {
      throw new Error('routing blew up')
    })
    const res = await run('Hello, thank you', wouldSend({
      category: 'praise',
      publicReply: 'thanks-template',
      publicReplyAfterDm: null,
      privateReply: null,
      needsHuman: false,
      replySource: 'fallback',
    }))
    expectNoMetaWrite()
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, hidden: 0, needs_human: 1 })
    expect(engagementUpdates[0]).toMatchObject({ guardrail_flags: ['routing_error'] })
  })

  it('an unknown route produces no Meta write, even if marked auto_ok', async () => {
    vi.mocked(routeComment).mockReturnValue({ route: 'auto_ok', intent: 'unknown', guide_to_dm: false })
    const res = await run('Where did I leave my hat?', wouldSend())
    expectNoMetaWrite()
    expect(res.needs_human).toBe(1)
  })

  it('a non-praise comment that is not greeting or FAQ goes to a human with no thank-you', async () => {
    const res = await run('Where did I leave my hat?', wouldSend({
      category: 'other',
      publicReply: 'thanks-template',
      publicReplyAfterDm: null,
      privateReply: null,
      needsHuman: false,
      replySource: 'llm',
    }))
    expectNoMetaWrite()
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, hidden: 0, needs_human: 1 })
    expect(engagementUpdates[0]).toMatchObject({ guardrail_flags: ['not_greeting_or_faq'], needs_human: true })
  })

  it('confident spam is hidden and not replied to', async () => {
    const res = await run('Follow this page for daily photos', wouldSend({
      category: 'spam',
      confidence: 0.95,
      publicReply: null,
      publicReplyAfterDm: null,
      privateReply: null,
      shouldHide: true,
      needsHuman: false,
      replySource: 'none',
    }))
    expect(replyToComment).not.toHaveBeenCalled()
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(hideComment).toHaveBeenCalledTimes(1)
    expect(hideComment).toHaveBeenCalledWith('comment-1', 'page-token')
    expect(flywheelInserts).toEqual([])
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, hidden: 1, needs_human: 0, failed: 0 })
    expect(engagementUpdates[0]).toMatchObject({
      reply_status: 'hidden',
      hidden: true,
      needs_human: false,
      public_reply_id: null,
      private_reply_sent: false,
    })
  })

  it('a classifier error does not hide and is queued', async () => {
    const res = await run('Follow this page for daily photos', new Error('classifier blew up'))
    expectNoMetaWrite()
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, hidden: 0, needs_human: 1 })
    expect(engagementUpdates[0]).toMatchObject({
      category: 'other',
      needs_human: true,
      reply_status: 'pending',
      hidden: false,
      guardrail_flags: ['classifier_error'],
    })
  })

  it('a greeting still gets the public reply', async () => {
    const res = await run('Hello, thank you', wouldSend({
      category: 'praise',
      publicReply: 'thanks-template',
      publicReplyAfterDm: null,
      privateReply: null,
      needsHuman: false,
      replySource: 'fallback',
    }))
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(hideComment).not.toHaveBeenCalled()
    expect(replyToComment).toHaveBeenCalledTimes(1)
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'thanks-template', 'page-token')
    expect(res).toMatchObject({ public_replies: 1, private_replies: 0, hidden: 0, needs_human: 0, failed: 0 })
    expect(flywheelInserts).toHaveLength(1)
  })

  it('praise routed as auto_ok praise gets the public thank-you', async () => {
    const res = await run('What a wonderful day out', wouldSend({
      category: 'praise',
      publicReply: 'thanks-template',
      publicReplyAfterDm: null,
      privateReply: null,
      needsHuman: false,
      replySource: 'fallback',
    }))
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'thanks-template', 'page-token')
    expect(res).toMatchObject({ public_replies: 1, needs_human: 0, failed: 0 })
  })

  // The private-reply call never delivered a message before the transport was
  // fixed, so with auto-answer off a customer has only ever seen the "no DM"
  // public wording. Off must keep exactly that: no private message is attempted.
  it('an FAQ with auto-answer off gets the "no DM" public reply and no private message', async () => {
    const res = await run('Do I need a visa?', wouldSend())
    expect(hideComment).not.toHaveBeenCalled()
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(replyToComment).toHaveBeenCalledTimes(1)
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'public-template', 'page-token')
    expect(res).toMatchObject({ public_replies: 1, private_replies: 0, hidden: 0, failed: 0 })
    expect(engagementUpdates[0]).toMatchObject({
      reply_status: 'replied', public_reply_text: 'public-template', private_reply_sent: false, private_reply_text: null,
    })
  })

  it.each([undefined, 'off', 'anything else'])('auto_answer_mode %j is off: still no private message', async (mode) => {
    await run('Do I need a visa?', wouldSend(), mode === undefined ? {} : { auto_answer_mode: mode })
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'public-template', 'page-token')
  })

  it('the same FAQ with auto-answer live gets one private message first, then the public reply', async () => {
    // Live only answers when the classifier says this is not the writer's own booking problem.
    const res = await run('Do I need a visa?', wouldSend({ ownBookingIssue: false }), { auto_answer_mode: 'live' })
    expect(hideComment).not.toHaveBeenCalled()
    expect(sendPrivateReply).toHaveBeenCalledTimes(1)
    expect(sendPrivateReply).toHaveBeenCalledWith(
      'comment-1',
      'Hi Sam, thanks for your comment on our page. If you would like more details or prices, just reply here and tell us what you are interested in.',
      PAGE,
      'page-token',
    )
    expect(replyToComment).toHaveBeenCalledTimes(1)
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'Thanks for asking, Sam — we have sent you a private message.', 'page-token')
    expect(vi.mocked(sendPrivateReply).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(replyToComment).mock.invocationCallOrder[0])
    // Neither of the old templates is used once auto-answer is on.
    expect(sendPrivateReply).not.toHaveBeenCalledWith('comment-1', 'private-template', PAGE, 'page-token')
    expect(res).toMatchObject({ public_replies: 1, private_replies: 1, hidden: 0, failed: 0 })
  })

  it('the same FAQ in a dry run is handled exactly as with auto-answer off', async () => {
    const res = await run('Do I need a visa?', wouldSend({ ownBookingIssue: false }), { auto_answer_mode: 'dry_run' })
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(replyToComment).toHaveBeenCalledTimes(1)
    expect(replyToComment).toHaveBeenCalledWith('comment-1', 'public-template', 'page-token')
    expect(res).toMatchObject({ public_replies: 1, private_replies: 0, hidden: 0, failed: 0 })
    expect(engagementUpdates[0]).toMatchObject({ reply_status: 'replied', guardrail_flags: [] })
  })
})

describe('catalog-grounded draft for a question left to a person', () => {
  const POST_TEXT = { text: 'Harbour Loop. 10 days with a guide.', title: 'Harbour Loop' }

  function withCatalog(): void {
    vi.mocked(loadSocialFactSource).mockResolvedValue({ ok: true, catalogVersion: 3, tours: [], aliasesByTourId: {} })
    vi.mocked(fetchPostText).mockResolvedValue(POST_TEXT)
  }

  it('stores the draft on the pending row and writes nothing to Meta', async () => {
    withCatalog()
    vi.mocked(draftTourAnswer).mockResolvedValue({
      ok: true, reply: 'Hi Sam, yes, a guide is included.', tourId: 't1', tourName: 'Harbour Loop', evidence: ['Included: guide'],
    })
    const res = await run('Are they guided?', wouldSend())
    expect(replyToComment).not.toHaveBeenCalled()
    expect(sendPrivateReply).not.toHaveBeenCalled()
    expect(hideComment).not.toHaveBeenCalled()
    expect(flywheelInserts).toEqual([])
    expect(fetchPostText).toHaveBeenCalledWith(POST, 'page-token')
    expect(draftTourAnswer).toHaveBeenCalledWith(expect.objectContaining({
      commentText: 'Are they guided?', authorFirstName: 'Sam', post: POST_TEXT,
    }))
    expect(engagementUpdates).toEqual([
      expect.objectContaining({
        needs_human: true,
        reply_status: 'pending',
        public_reply_id: null,
        public_reply_text: 'Hi Sam, yes, a guide is included.',
        reply_source: 'catalog_draft',
        guardrail_flags: ['not_greeting_or_faq', 'tour_draft', 'tour:Harbour Loop'],
        private_reply_sent: false,
      }),
    ])
    expect(res).toMatchObject({ public_replies: 0, private_replies: 0, needs_human: 1, drafts: 1 })
  })

  it('a price question is never drafted', async () => {
    withCatalog()
    const res = await run('What does it cost?', wouldSend())
    expect(draftTourAnswer).not.toHaveBeenCalled()
    expectNoMetaWrite()
    expect(res).toMatchObject({ needs_human: 1, drafts: 0 })
  })

  it('no draft when the drafter declines', async () => {
    withCatalog()
    vi.mocked(draftTourAnswer).mockResolvedValue({ ok: false, skip: 'not_answerable' })
    const res = await run('Is it suitable for slow walkers?', wouldSend())
    expectNoMetaWrite()
    expect(res).toMatchObject({ needs_human: 1, drafts: 0 })
  })

  it('no draft when the post text cannot be read', async () => {
    withCatalog()
    vi.mocked(fetchPostText).mockResolvedValue(null)
    await run('Are they guided?', wouldSend())
    expect(draftTourAnswer).not.toHaveBeenCalled()
    expectNoMetaWrite()
  })

  it('a drafter throw leaves the comment to a person', async () => {
    withCatalog()
    vi.mocked(draftTourAnswer).mockRejectedValue(new Error('boom'))
    const res = await run('Are they guided?', wouldSend())
    expectNoMetaWrite()
    expect(res).toMatchObject({ needs_human: 1, drafts: 0 })
  })

  it('the kill switch stops drafting without touching the catalog', async () => {
    withCatalog()
    process.env.SOCIAL_COMMENT_TOUR_DRAFT_KILL = '1'
    await run('Are they guided?', wouldSend())
    expect(loadSocialFactSource).not.toHaveBeenCalled()
    expect(draftTourAnswer).not.toHaveBeenCalled()
    expectNoMetaWrite()
  })

  it('only questions are drafted', async () => {
    withCatalog()
    await run('Where did I leave my hat?', wouldSend({ category: 'other' }))
    expect(draftTourAnswer).not.toHaveBeenCalled()
    expectNoMetaWrite()
  })
})
