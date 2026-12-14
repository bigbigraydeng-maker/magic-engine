/**
 * The ready receipt writer (daily-plan-publish-queue.ts): the one exception to "never overwritten" — the system
 * replacing its own stale receipt. The person's path is covered by the publish-queue route tests.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { postFingerprint } from '../daily-plan-ai-review'
import { writePublishQueueReceipt } from '../daily-plan-publish-queue'

const mockFrom = vi.mocked(supabaseAdmin.from)
const mockSend = vi.mocked(sendInngestEvent)

const CLIENT = 'c0000000-0000-0000-0000-000000000000'
const CAMPAIGN = 'a0000000-0000-0000-0000-000000000001'
const PLAN = 'b0000000-0000-0000-0000-000000000001'
const SYSTEM = '00000000-0000-4000-8000-00000000a0b0'
const PERSON = 'f0000000-0000-0000-0000-000000000001'
const PLAN_REV = '2026-09-01T15:00:04.513Z'
const REVIEW_REV = '10000000-0000-0000-0000-000000000002'
const OLD_REVIEW_REV = '10000000-0000-0000-0000-000000000001'
const OLD_REQUEST = '90000000-0000-0000-0000-000000000001'
const DATE = '2026-09-03'
const ASSET = 'e0000000-0000-0000-0000-000000000001'
const CHECKLIST = [
  ...['factual_claims_have_source', 'factual_claims_source_verified', 'logo_watermark_present', 'asset_provenance_labeled', 'asset_provenance_matches_claim_context']
    .map(key => ({ key, judge: 'HUMAN', outcome: 'PASS', detail: null, source_ref: key.startsWith('factual_') ? 'https://example.test/s' : null })),
  ...['cta_in_first_comment_not_body', 'first_comment_link_has_tracking_params']
    .map(key => ({ key, judge: 'AUTO', outcome: 'PASS', detail: 'measured', source_ref: null })),
]

function staleReceipt(createdBy: string) {
  return {
    schema_version: 1, event_name: 'daily_plan.publish_queue.ready', event_id: 'evt_old', request_id: OLD_REQUEST,
    plan_revision: PLAN_REV, review_revision: OLD_REVIEW_REV, status: 'READY_NO_PUBLISH', no_publish: true,
    publishing_authorization: 'NOT_AUTHORIZED', provider_impact: 'NONE', cost_usd: 0, created_at: '2026-09-01T16:00:00.000Z',
    created_by_user_id: createdBy, posts: [{ date: DATE, image_asset_id: ASSET, cta_url: 'https://example.test/t', review_verdict: 'PASS' }],
  }
}

function planData(extra: Record<string, unknown>) {
  return {
    plan_kind: 'campaign_daily_v1', campaign_id: CAMPAIGN, master_brief_ref: null,
    days: [{ date: DATE, slots: { post: 'PLANNED', story: 'PLANNED', reel: 'PLANNED' } }],
    bundles: [{ date: DATE, post: { hook: 'H', body: 'B', cta: 'Go', cta_url: 'https://example.test/t', image_asset_id: ASSET }, story: null, reel: null }],
    command_meta: { source: 'conversation_command', received_at: PLAN_REV, raw_summary: null },
    review_meta: {
      schema_version: 1, plan_revision: PLAN_REV, revision: REVIEW_REV, updated_at: '2026-09-02T00:00:00.000Z',
      posts: { [DATE]: { verdict: 'PASS', reason: null, reviewed_at: '2026-09-02T00:00:00.000Z', reviewed_by_user_id: PERSON, reviewer_role: 'admin', checklist: CHECKLIST } },
    },
    ...extra,
  }
}

function chain(resolveAt: string, result: unknown) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const method of ['select', 'eq', 'contains', 'order', 'limit', 'update', 'is', 'in', 'maybeSingle']) query[method] = vi.fn().mockReturnValue(query)
  query[resolveAt].mockResolvedValue(result)
  return query
}

/** Plan read, then (when the write is reached) asset read and the guarded update. */
function stub(data: Record<string, unknown>) {
  mockFrom.mockReturnValueOnce(chain('limit', { data: [{ id: PLAN, plan_data: data, created_at: PLAN_REV }], error: null }) as never)
  const assets = chain('in', { data: [{ id: ASSET, storage_url: 'https://assets.test/a.jpg', mime_type: 'image/jpeg', status: 'analyzed', archived_at: null }], error: null })
  const update = chain('maybeSingle', { data: { id: PLAN }, error: null })
  mockFrom.mockReturnValueOnce(assets as never).mockReturnValueOnce(update as never)
  mockSend.mockResolvedValue({ event_ids: ['evt_new'] })
  return update
}

const command = { campaign_id: CAMPAIGN, plan_id: PLAN, expected_plan_revision: PLAN_REV, expected_review_revision: REVIEW_REV, no_publish: true as const }

afterEach(() => vi.resetAllMocks())

describe('writePublishQueueReceipt — the system replacing its own stale receipt', () => {
  it('replaces it compare-and-set on the old request id (never on an empty slot)', async () => {
    const update = stub(planData({ publish_queue_meta: staleReceipt(SYSTEM) }))
    const out = await writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM, replaceRequestId: OLD_REQUEST })
    expect(out).toMatchObject({ ok: true, changed: true, receipt: { review_revision: REVIEW_REV, created_by_user_id: SYSTEM } })
    expect(update.contains.mock.calls[0][1]).toMatchObject({ publish_queue_meta: { request_id: OLD_REQUEST } })
    expect(update.is).not.toHaveBeenCalled()
  })

  it("🔴 a person's stale receipt is never replaced, even when the system asks", async () => {
    stub(planData({ publish_queue_meta: staleReceipt(PERSON) }))
    const out = await writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM, replaceRequestId: OLD_REQUEST })
    expect(out).toEqual({ ok: false, status: 409, error: 'PUBLISH_QUEUE_CONFLICT' })
    expect(mockSend).not.toHaveBeenCalled()
  })

  it('🔴 not once anything of the plan was published, failed or recalled', async () => {
    const publishMeta = {
      schema_version: 1, event_name: 'daily_plan.post.published', status: 'PUBLISHED', request_id: OLD_REQUEST, client_id: CLIENT,
      campaign_id: CAMPAIGN, plan_id: PLAN, plan_revision: PLAN_REV, review_revision: OLD_REVIEW_REV, page_id: '1234567890',
      publishing_authorization: 'AUTHORIZED', approved_by_user_id: PERSON, created_at: '2026-09-03T00:00:00.000Z',
      published: [], failed: [{ date: DATE, idempotency_key: 'k', error: 'timeout', failed_at: '2026-09-03T00:00:00.000Z', certainty: 'unknown' }],
      event_ids: [],
    }
    stub(planData({ publish_queue_meta: staleReceipt(SYSTEM), publish_meta: publishMeta }))
    const out = await writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM, replaceRequestId: OLD_REQUEST })
    expect(out).toEqual({ ok: false, status: 409, error: 'PUBLISH_QUEUE_CONFLICT' })
  })

  it('🔴 not when the named request id is not the stored one, and never without being asked', async () => {
    stub(planData({ publish_queue_meta: staleReceipt(SYSTEM) }))
    expect(await writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM, replaceRequestId: '90000000-0000-0000-0000-000000000009' }))
      .toEqual({ ok: false, status: 409, error: 'PUBLISH_QUEUE_CONFLICT' })
    vi.resetAllMocks()
    stub(planData({ publish_queue_meta: staleReceipt(SYSTEM) }))
    expect(await writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM }))
      .toEqual({ ok: false, status: 409, error: 'PUBLISH_QUEUE_CONFLICT' })
  })
})

describe('writePublishQueueReceipt — a Post an agent reviewed', () => {
  const AI_REVIEW = { reviewer_agent: 'review-window', producer_agent: 'copy-window', reviewed_at: '2026-09-02T00:00:00.000Z', summary: 'checked', submitted_by: 'staff@example.test', post_fingerprint: postFingerprint(planData({}).bundles[0].post) }
  const withDecision = (over: Record<string, unknown>) => {
    const data = planData({})
    Object.assign(data.review_meta.posts[DATE], {
      reviewer_role: 'ai-agent', ai_review: AI_REVIEW, checklist: CHECKLIST.map(item => item.judge === 'HUMAN' ? { ...item, judge: 'AI' } : item), ...over,
    })
    return data
  }
  const write = () => writePublishQueueReceipt({ clientId: CLIENT, command, createdByUserId: SYSTEM })

  it('is ready, like one a person passed', async () => {
    stub(withDecision({}))
    expect(await write()).toMatchObject({ ok: true, changed: true })
  })

  it.each([
    ['its receipt is missing', { ai_review: undefined }],
    ['the producer reviewed itself', { ai_review: { ...AI_REVIEW, producer_agent: 'review-window' } }],
    ['it is filed as a person\'s', { reviewer_role: 'admin' }],
    ['the Post was edited after the review', { ai_review: { ...AI_REVIEW, post_fingerprint: postFingerprint({ ...planData({}).bundles[0].post, body: 'before' }) } }],
    ['a check is missing', { checklist: CHECKLIST.slice(1).map(item => item.judge === 'HUMAN' ? { ...item, judge: 'AI' } : item) }],
  ])('🔴 is not ready when %s', async (_why, over) => {
    stub(withDecision(over))
    expect(await write()).toMatchObject({ ok: false, status: 422, error: 'POSTS_NOT_READY_FOR_PUBLISH_QUEUE' })
    expect(mockSend).not.toHaveBeenCalled()
  })
})
