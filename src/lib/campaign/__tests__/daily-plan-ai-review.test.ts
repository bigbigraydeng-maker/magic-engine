/**
 * An agent's approval of a daily-plan Post: recorded as an agent's, only where the client switched it on, only for
 * this version of the plan, never over a person's decision. Every gate reads it through `postReviewPasses`.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { CampaignDailyPostReviewMetaSchema, type CampaignDailyPostDraft, type CampaignDailyPostReviewDecision } from '../daily-plan'
import { aiPostReviewDecision, aiPostReviewRefusal, humanRejectedPosts, postFingerprint, postReviewPasses as passes, readAiPostReview, type AiPostReview } from '../daily-plan-ai-review'
import { POST_AUTO_CHECK_KEYS, POST_HUMAN_CHECK_KEYS, type ContentCheckItemResult } from '@/lib/social/content-review'

const PLAN_REV = '2026-12-08T12:26:39.177Z'
const NOW = new Date('2026-12-15T03:00:00.000Z') // 12-15 16:00 in New Zealand
const item = (key: string, judge: string, over: Record<string, unknown> = {}) =>
  ({ key, judge, outcome: 'PASS', detail: null, source_ref: key.startsWith('factual_') && judge !== 'AUTO' ? 'https://example.test/tour' : null, ...over })
const answered = (judge: 'AI' | 'HUMAN') => POST_HUMAN_CHECK_KEYS.map(key => item(key, judge)) as ContentCheckItemResult[]
const AUTO = POST_AUTO_CHECK_KEYS.map(key => item(key, 'AUTO')) as ContentCheckItemResult[]

const POST: CampaignDailyPostDraft = {
  hook: 'From Suzhou to Wuxi', body: 'Day 3 of our tour.', cta: 'Ask our team', cta_url: 'https://example.test/tour',
  image_asset_id: 'e0000000-0000-0000-0000-000000000001', publish_time: '08:00',
}
const postReviewPasses = (review: CampaignDailyPostReviewDecision | null | undefined, post: CampaignDailyPostDraft | null = POST) => passes(review, post)

const BODY = {
  action: 'approve_ai',
  campaign_id: 'a0000000-0000-0000-0000-000000000001',
  plan_id: 'b0000000-0000-0000-0000-000000000001',
  expected_plan_revision: PLAN_REV,
  expected_review_revision: null,
  date: '2026-12-26',
  expected_post_fingerprint: postFingerprint(POST),
  reviewer_agent: 'review-window',
  producer_agent: 'copy-window',
  reviewed_at: '2026-12-15T01:00:00.000Z',
  summary: 'Checked against the tour page and the picture at full size.',
  checklist_ai: answered('AI'),
}

function dbWith(result: { data: unknown; error: unknown }) {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => result }
  return { from: () => query } as unknown as SupabaseClient
}
const ON = dbWith({ data: { factory_config: { ai_review: { enabled: true } } }, error: null })
const read = (over: Record<string, unknown> = {}, db = ON) => readAiPostReview(db, 'client-a', { ...BODY, ...over })

async function accepted(): Promise<AiPostReview> {
  const review = await read()
  if (!review.ok) throw new Error(review.error)
  return review
}

async function aiDecision(over: Partial<CampaignDailyPostReviewDecision> = {}): Promise<CampaignDailyPostReviewDecision> {
  const submittedBy = { id: 'f0000000-0000-0000-0000-000000000001', email: 'staff@example.test' }
  return { ...aiPostReviewDecision({ review: await accepted(), autoChecks: AUTO, submittedBy, now: NOW.toISOString() }), ...over }
}

const humanDecision = (over: Partial<CampaignDailyPostReviewDecision> = {}): CampaignDailyPostReviewDecision => ({
  verdict: 'PASS', reason: null, reviewed_at: NOW.toISOString(), reviewed_by_user_id: 'f0000000-0000-0000-0000-000000000001',
  reviewer_role: 'admin', checklist: [...answered('HUMAN'), ...AUTO], ...over,
})

describe('readAiPostReview — the request', () => {
  it('accepts two different agents, five passed checks and a client that switched it on', async () => {
    expect(await read()).toMatchObject({ ok: true, command: { verdict: 'PASS', reason: null, date: '2026-12-26' }, input: { reviewerAgent: 'review-window', producerAgent: 'copy-window' } })
  })

  it.each([
    ['the switch is missing', { data: { factory_config: {} }, error: null }, 403, 'AI_REVIEW_NOT_ENABLED'],
    ['the switch is false', { data: { factory_config: { ai_review: { enabled: false } } }, error: null }, 403, 'AI_REVIEW_NOT_ENABLED'],
    ['the switch is the text "true"', { data: { factory_config: { ai_review: { enabled: 'true' } } }, error: null }, 403, 'AI_REVIEW_NOT_ENABLED'],
    ['the client is gone', { data: null, error: null }, 403, 'AI_REVIEW_NOT_ENABLED'],
    ['the switch cannot be read', { data: null, error: { message: 'boom' } }, 500, 'AI_REVIEW_SWITCH_UNREADABLE'],
  ])('refuses when %s', async (_why, result, status, error) => {
    expect(await read({}, dbWith(result))).toMatchObject({ ok: false, status, error })
  })

  it.each([
    ['the same agent made and reviewed it', { producer_agent: 'review-window' }, 'INVALID_AI_REVIEW'],
    ['the same agent in other letter case', { producer_agent: 'Review-Window' }, 'INVALID_AI_REVIEW'],
    ['no reviewer', { reviewer_agent: '' }, 'INVALID_AI_REVIEW'],
    ['no producer', { producer_agent: undefined }, 'INVALID_REVIEW_COMMAND'],
    ['no summary', { summary: '  ' }, 'INVALID_AI_REVIEW'],
    ['no readable review time', { reviewed_at: 'this morning' }, 'INVALID_AI_REVIEW'],
    ['a missing check', { checklist_ai: answered('AI').slice(1) }, 'INVALID_CHECKLIST'],
    ['checks signed as a person', { checklist_ai: answered('HUMAN') }, 'INVALID_CHECKLIST'],
    ['a fact without its source', { checklist_ai: answered('AI').map(i => ({ ...i, source_ref: null })) }, 'INVALID_CHECKLIST'],
    ['a verdict of its own', { verdict: 'PASS' }, 'INVALID_REVIEW_COMMAND'],
    ['a role of its own', { reviewer_role: 'admin' }, 'INVALID_REVIEW_COMMAND'],
    ['no fingerprint of what was read', { expected_post_fingerprint: undefined }, 'INVALID_REVIEW_COMMAND'],
    ['a human checklist next to it', { checklist_human: answered('HUMAN') }, 'INVALID_REVIEW_COMMAND'],
  ])('refuses %s', async (_why, over, error) => {
    expect(await read(over)).toMatchObject({ ok: false, status: 400, error })
  })

  it.each(['FAIL', 'NOT_MEASURED'])('refuses a check that is %s', async (outcome) => {
    const checklist_ai = answered('AI').map(i => i.key === 'logo_watermark_present' ? { ...i, outcome, detail: 'no logo' } : i)
    expect(await read({ checklist_ai })).toMatchObject({ ok: false, status: 422, error: 'AI_CHECKLIST_INCOMPLETE' })
  })
})

describe('aiPostReviewRefusal — against the stored plan', () => {
  const refusal = async (over: { previous?: CampaignDailyPostReviewDecision; reviewedAt?: string; scheduledFor?: string; planRevision?: string; post?: CampaignDailyPostDraft; rejectedPosts?: string[] } = {}) => {
    const { input, postFingerprint: read } = await accepted()
    return aiPostReviewRefusal({
      previous: over.previous,
      rejectedPosts: over.rejectedPosts,
      planRevision: over.planRevision ?? PLAN_REV,
      post: over.post ?? POST,
      review: { input: { ...input, reviewedAt: over.reviewedAt ?? input.reviewedAt, scheduledFor: over.scheduledFor ?? input.scheduledFor }, postFingerprint: read },
      now: NOW,
    })
  }

  it('lets a fresh review of an undecided Post through, and an agent may renew its own', async () => {
    expect(await refusal()).toBeNull()
    expect(await refusal({ previous: await aiDecision() })).toBeNull()
  })

  it.each([
    ['sent it back', humanDecision({ verdict: 'NEEDS_REVISION', reason: 'wrong city' })],
    ['passed it', humanDecision()],
    ['sent it back as the client', humanDecision({ verdict: 'NEEDS_REVISION', reason: 'wrong city', reviewer_role: 'client-viewer' })],
  ])('never replaces the decision of a person who %s', async (_why, previous) => {
    expect(await refusal({ previous })).toMatchObject({ status: 409, error: 'HUMAN_REVIEW_EXISTS' })
  })

  it('a Post a person sent back stays closed after the plan is saved again, until its content changes', async () => {
    const rejectedPosts = [postFingerprint({ ...POST, body: 'another' }), postFingerprint(POST)]
    expect(await refusal({ rejectedPosts })).toMatchObject({ status: 409, error: 'HUMAN_REVIEW_EXISTS' })
    expect(await refusal({ rejectedPosts: rejectedPosts.slice(0, 1) })).toBeNull()
  })

  it.each([
    ['of an older version of the plan', { reviewedAt: '2026-12-08T12:26:39.176Z' }],
    ['older than 7 days', { reviewedAt: '2026-12-08T02:59:00.000Z', planRevision: '2026-12-01T00:00:00.000Z' }],
    ['from the future', { reviewedAt: '2026-12-15T04:00:00.000Z' }],
    ['of a plan whose version time cannot be read', { planRevision: 'unknown' }],
  ])('refuses a review %s', async (_why, over) => {
    expect(await refusal(over)).toMatchObject({ status: 422, error: 'AI_REVIEW_OUTDATED' })
  })

  it('refuses when the Post was edited in place after the agent read it, even though the plan version is the same', async () => {
    expect(await refusal({ post: { ...POST, body: 'Day 4 of our tour.' } })).toMatchObject({ status: 409, error: 'POST_CHANGED' })
  })

  it('refuses a Post whose New Zealand day has passed; today still counts', async () => {
    expect(await refusal({ scheduledFor: '2026-12-14' })).toMatchObject({ status: 422, error: 'POST_DATE_PASSED' })
    expect(await refusal({ scheduledFor: '2026-12-15' })).toBeNull()
  })
})

describe('humanRejectedPosts — what a re-saved plan must remember', () => {
  const plan = (decision: CampaignDailyPostReviewDecision | null, carried?: string[]) => ({
    bundles: [{ date: '2026-12-26', post: POST, story: null, reel: null }],
    ...(decision ? { review_meta: { schema_version: 1 as const, plan_revision: PLAN_REV, revision: 'r', updated_at: PLAN_REV, posts: { '2026-12-26': decision } } } : {}),
    ...(carried ? { human_rejected_posts: carried } : {}),
  })

  it('keeps what a person sent back (staff or client) and what was already carried over, once each', () => {
    const back = humanDecision({ verdict: 'NEEDS_REVISION', reason: 'x' })
    expect(humanRejectedPosts(plan(back))).toEqual([postFingerprint(POST)])
    expect(humanRejectedPosts(plan({ ...back, reviewer_role: 'client-viewer' }))).toEqual([postFingerprint(POST)])
    expect(humanRejectedPosts(plan(back, ['older', postFingerprint(POST)]))).toEqual(['older', postFingerprint(POST)])
    expect(humanRejectedPosts(plan(null, ['older']))).toEqual(['older'])
  })

  it('remembers nothing when nobody sent anything back', async () => {
    expect(humanRejectedPosts(null)).toBeUndefined()
    expect(humanRejectedPosts(plan(null))).toBeUndefined()
    expect(humanRejectedPosts(plan(humanDecision()))).toBeUndefined()
    expect(humanRejectedPosts(plan(await aiDecision()))).toBeUndefined()
    expect(humanRejectedPosts(plan(await aiDecision({ verdict: 'NEEDS_REVISION', reason: 'x' })))).toBeUndefined()
  })

  it('a damaged row does not stop a plan from being saved', () => {
    const damaged = { bundles: {}, human_rejected_posts: {} } as unknown as Parameters<typeof humanRejectedPosts>[0]
    expect(humanRejectedPosts(damaged)).toBeUndefined()
  })
})

describe('the stored record', () => {
  it('says an agent did it, and the account that sent it is not presented as the reviewer', async () => {
    const decision = await aiDecision()
    expect(decision.reviewer_role).toBe('ai-agent')
    expect(decision.checklist.some(i => i.judge === 'HUMAN')).toBe(false)
    expect(decision.ai_review).toEqual({
      reviewer_agent: 'review-window', producer_agent: 'copy-window', reviewed_at: '2026-12-15T01:00:00.000Z',
      summary: BODY.summary, submitted_by: 'staff@example.test', post_fingerprint: postFingerprint(POST),
    })
  })

  it('reads back through the stored schema unchanged', async () => {
    const decision = await aiDecision()
    const meta = { schema_version: 1, plan_revision: PLAN_REV, revision: '10000000-0000-0000-0000-000000000001', updated_at: NOW.toISOString(), posts: { '2026-12-26': decision } }
    expect(CampaignDailyPostReviewMetaSchema.parse(meta).posts['2026-12-26']).toEqual(decision)
  })
})

describe('postReviewPasses — the one gate', () => {
  it("passes a person's full checklist and an agent's full receipt", async () => {
    expect(postReviewPasses(humanDecision())).toBe(true)
    expect(postReviewPasses(await aiDecision())).toBe(true)
  })

  it('stops counting the moment the words, the link or the picture change; moving the time does not matter', async () => {
    const ai = await aiDecision()
    for (const key of ['hook', 'body', 'cta', 'cta_url', 'image_asset_id'] as const) {
      expect(postReviewPasses(ai, { ...POST, [key]: `${POST[key]}x` }), key).toBe(false)
    }
    expect(postReviewPasses(ai, { ...POST, publish_time: '19:30' })).toBe(true)
    expect(postReviewPasses(ai, null)).toBe(false)
  })

  it('refuses everything in between', async () => {
    const ai = await aiDecision()
    const receipt = ai.ai_review!
    const cases: Array<[string, CampaignDailyPostReviewDecision | null | undefined]> = [
      ['nothing', undefined],
      ['an agent verdict that is not PASS', { ...ai, verdict: 'NEEDS_REVISION', reason: 'x' }],
      ['a person verdict that is not PASS', humanDecision({ verdict: 'NEEDS_REVISION', reason: 'x' })],
      ['an agent record without its receipt', { ...ai, ai_review: undefined }],
      ['the same agent twice', { ...ai, ai_review: { ...receipt, producer_agent: ' Review-Window ' } }],
      ['an empty reviewer', { ...ai, ai_review: { ...receipt, reviewer_agent: ' ' } }],
      ['an empty producer', { ...ai, ai_review: { ...receipt, producer_agent: '' } }],
      ['AI checks filed under a person', { ...ai, reviewer_role: 'admin' }],
      ['AI checks filed under a client account', { ...ai, reviewer_role: 'client-viewer' }],
      ['AI checks filed under a person, receipt dropped', { ...ai, reviewer_role: 'admin', ai_review: undefined }],
      ["a person's record that carries an AI receipt", humanDecision({ ai_review: receipt })],
      ["a person's checks filed under an agent", { ...ai, checklist: humanDecision().checklist }],
      ['both kinds of checks together', { ...ai, checklist: [...ai.checklist, ...answered('HUMAN')] }],
      ['a missing AI check', { ...ai, checklist: ai.checklist.slice(1) }],
      ['a failed AI check', { ...ai, checklist: ai.checklist.map((i, n) => n === 2 ? { ...i, outcome: 'FAIL' as const, detail: 'x' } : i) }],
      ['a failed server check', { ...ai, checklist: [...answered('AI'), ...AUTO.map(i => ({ ...i, outcome: 'FAIL' as const, detail: 'x' }))] }],
      ['no server checks', { ...ai, checklist: answered('AI') }],
      ['a client account', humanDecision({ reviewer_role: 'client-viewer' })],
    ]
    for (const [why, decision] of cases) expect(postReviewPasses(decision), why).toBe(false)
  })
})
