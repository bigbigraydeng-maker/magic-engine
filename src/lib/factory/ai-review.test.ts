import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const clearance = vi.hoisted(() => vi.fn())
vi.mock('./remotion-music-options.mjs', () => ({ remotionMusicClearance: clearance }))

import { aiCheckKeys, applyAiApprove, parseAiReviewBody, reviewReceiptPasses, type AiReviewInput } from './ai-review'
import { REEL_AUTO_CHECK_KEYS, REEL_HUMAN_CHECK_KEYS_V3 } from '@/lib/social/content-review'

const NOW = new Date('2026-12-12T00:00:00.000Z')
const aiChecks = () => aiCheckKeys().map(key => ({
  key, judge: 'AI', outcome: 'PASS', detail: null,
  source_ref: key.startsWith('factual_') ? 'https://example.com/tour' : null,
}))
const input = (over: Partial<AiReviewInput> = {}): AiReviewInput => ({
  reviewerAgent: 'reviewer-agent', producerAgent: 'window-198', reviewedAt: '2026-12-11T23:00:00.000Z',
  scheduledFor: '2026-12-18', summary: 'checked frames and copy', checklist: aiChecks(), ...over,
})
const order = (over: Record<string, unknown> = {}) => ({
  id: 'wo1', client_id: 'c1', status: 'in_review', updated_at: '2026-12-11T20:00:00.000Z', brief: { remotion: {} },
  output: { quality_checklist_auto: REEL_AUTO_CHECK_KEYS.map(key => ({ key, judge: 'AUTO', outcome: 'PASS', detail: null, source_ref: null })) },
  review_ref: {}, ...over,
})

function db(wo: Record<string, unknown>, enabled = true) {
  const writes: Record<string, unknown>[] = []
  const from = (table: string) => {
    const chain: Record<string, unknown> = {}
    let written = false
    Object.assign(chain, {
      select: () => (written ? Promise.resolve({ data: [{ id: 'wo1' }], error: null }) : chain),
      eq: () => chain,
      update: (row: Record<string, unknown>) => { written = true; writes.push(row); return chain },
      maybeSingle: () => Promise.resolve(table === 'clients'
        ? { data: { factory_config: enabled ? { ai_review: { enabled: true } } : {} }, error: null }
        : { data: wo, error: null }),
    })
    return chain
  }
  return { client: { from } as unknown as SupabaseClient, writes }
}

const run = (wo = order(), over: Partial<AiReviewInput> = {}, enabled = true) => {
  const d = db(wo, enabled)
  return applyAiApprove(d.client, 'wo1', input(over), 'staff@example.com', NOW).then(result => ({ result, writes: d.writes }))
}

describe('AI review approval', () => {
  clearance.mockReturnValue({ verdict: 'pass', reason: 'ok', track_id: 't1', clean_until_sec: null })

  it('records an agent review as AI and never as a human check', async () => {
    const { result, writes } = await run(order({ review_ref: { checklist_human: [{ key: 'stale' }] } }))
    expect(result.ok).toBe(true)
    const ref = writes[0].review_ref as Record<string, unknown>
    expect(ref.approval_source).toBe('ai_review')
    expect(ref.approved_by).toBe('ai:reviewer-agent')
    expect(ref).not.toHaveProperty('checklist_human')
    expect(ref.ai_review).toMatchObject({ reviewer_agent: 'reviewer-agent', producer_agent: 'window-198', submitted_by: 'staff@example.com' })
    expect(reviewReceiptPasses(ref)).toBe(true)
  })

  it('refuses a client that has not opted in', async () => {
    const { result, writes } = await run(order(), {}, false)
    expect(result).toMatchObject({ ok: false, status: 403 })
    expect(writes).toHaveLength(0)
  })

  it('refuses a producer reviewing its own film', () => {
    const body = { reviewer_agent: 'Window-198', producer_agent: 'window-198', reviewed_at: NOW.toISOString(), scheduled_for: '2026-12-18', summary: 's' }
    expect(parseAiReviewBody(body)).toMatchObject({ ok: false })
  })

  it.each([
    ['a past publish day', { scheduledFor: '2026-12-01' }],
    ['a review made before the film last changed', { reviewedAt: '2026-12-11T10:00:00.000Z' }],
    ['a review from the future', { reviewedAt: '2026-12-13T00:00:00.000Z' }],
    ['a failed item', { checklist: aiChecks().map((c, i) => (i === 0 ? { ...c, outcome: 'FAIL', detail: 'no' } : c)) }],
    ['a human judge', { checklist: aiChecks().map(c => ({ ...c, judge: 'HUMAN' })) }],
  ])('refuses %s', async (_name, over) => {
    const { result, writes } = await run(order(), over as Partial<AiReviewInput>)
    expect(result.ok).toBe(false)
    expect(writes).toHaveLength(0)
  })

  it('refuses music that no person has cleared', async () => {
    clearance.mockReturnValueOnce({ verdict: 'fail', reason: 'not cleared', track_id: null, clean_until_sec: null })
    const { result, writes } = await run()
    expect(result).toMatchObject({ ok: false, status: 422 })
    expect(writes).toHaveLength(0)
  })

  it('publish gate: AI items count only under the ai_review marker, and human receipts still work', () => {
    const human = REEL_HUMAN_CHECK_KEYS_V3.map(key => ({ key, judge: 'HUMAN', outcome: 'PASS', detail: null, source_ref: key.startsWith('factual_') ? 'https://example.com/t' : null }))
    expect(reviewReceiptPasses({ checklist_human: human, checklist_version: 'v3' })).toBe(true)
    expect(reviewReceiptPasses({ checklist_ai: aiChecks(), checklist_version: 'v3' })).toBe(false)
    expect(reviewReceiptPasses({ approval_source: 'ai_review', checklist_human: human })).toBe(false)
  })
})
