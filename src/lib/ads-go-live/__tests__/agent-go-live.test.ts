// @vitest-environment node
/** PM 2026-12-27: the AI confirms go-live instead of a person. The checks must still be able to stop it. */
import { describe, expect, it, vi } from 'vitest'
import { createCapabilities } from '@/lib/capabilities'
import { CLIENT_A, makeFixture } from '@/lib/kernel/__tests__/fixtures'
import { ACTION_REGISTRY } from '@/lib/kernel/registry'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import type { CardClicker, CardFacts } from '@/lib/confirmation-card'
import { confirmGoLiveByAgent, STANDING_CONFIRMER } from '@/lib/confirmation-card/standing-confirm'
import { CLIENT_FRAME_ACTION_KEY } from '@/lib/ads-strategy/frame/client-frame'
import { FRAME_REVIEW_ACTION_KEY } from '@/lib/ads-strategy/frame-launch/review-profile'
import { decideGoLive, issueGoLive } from '../decide'

const AGENT: CardClicker = { kind: 'agent', email: null }
const NOW = new Date('2026-12-27T09:05:00.000Z')
const PAGE = 'Ten days. NZ$3,480 per person twin share. Departs 18 March 2027.'
const DRAFT = {
  kind: 'lead_form',
  campaignName: 'New customers',
  adSetName: 'New',
  dailyBudget: 35,
  linkUrl: 'https://www.example-tours.co.nz/a?utm_source=facebook&utm_medium=paid&utm_campaign=x',
  creatives: [{ name: 'A', headline: 'NZ$3,480 per person twin share', primaryText: 'Departs 18 March 2027.', videoId: 'v1' }],
}

function facts(draftId: string, state: 'green' | 'red' = 'green'): CardFacts {
  return {
    subjectKey: `go-live:${draftId}`, what: '开投', account: '演示广告账户', amount: '每天 35',
    date: '从今天开始，跑 30 天', scope: '三层', hardChecks: [{ label: '付款', state, reason: '说明' }],
  }
}

interface Setup {
  draft?: Record<string, unknown>
  frameMode?: string
  reviewMode?: string
  launched?: number
  page?: string | null
  check?: 'green' | 'red'
  note?: string
  cardDraft?: string
}

async function run(o: Setup = {}) {
  const f = makeFixture({
    registry: ACTION_REGISTRY,
    startAt: NOW.toISOString(),
    capabilities: (sb) => ({ [CONFIRMATION_ACTION_KEY]: createCapabilities(sb)[CONFIRMATION_ACTION_KEY] }),
  })
  const policy = (id: string, action_key: string, mode: string, metadata: Record<string, unknown>) => ({
    id, client_id: CLIENT_A, action_key, mode, policy_version: 1, spend_cap_per_run_usd: 0, decision_ttl_seconds: 900,
    effective_from: '2026-12-01T00:00:00.000Z', effective_to: null, updated_by: 'pm', metadata,
  })
  f.tables.client_automation_policies.push(
    policy('f1', CLIENT_FRAME_ACTION_KEY, o.frameMode ?? 'auto_approve', {
      currency: 'NZD', monthly_cap: { amount: 5000, channels: ['meta'] }, no_touch: [], trial_budget: 0,
    }),
    policy('r1', FRAME_REVIEW_ACTION_KEY, o.reviewMode ?? 'auto_approve', {
      landing_domains: ['example-tours.co.nz'], utm_required: ['utm_source'], price_wording: ['per person', 'twin share'],
      forbidden_phrases: ['hurry'], banned_products: ['japan'], blocked_asset_ids: ['bad'], logo_description: 'logo',
      visual_rules: [], max_daily_budget: 50, max_launches_per_day: 2, max_line_daily_total: 60,
      monthly_reserve_other_channels: 0, currency: 'NZD',
    }),
  )
  const row = (id: string, payload: Record<string, unknown>) => ({
    id, client_id: CLIENT_A, flywheel: 'ads', action_type: 'ads.create_ad', payload,
  })
  f.tables.flywheel_actions.push(row('draft-1', { status: 'awaiting_approval', draft: { ...DRAFT, ...o.draft } }))
  for (let i = 0; i < (o.launched ?? 0); i += 1) {
    f.tables.flywheel_actions.push(row(`old-${i}`, { status: 'active', goLiveStartedAt: '2026-12-27T01:00:00.000Z' }))
  }
  // Older than 24 hours: must not count towards the limit.
  f.tables.flywheel_actions.push(row('older', { status: 'active', goLiveStartedAt: '2026-12-20T01:00:00.000Z' }))
  const cardFacts = facts(o.cardDraft ?? 'draft-1', o.check)
  const { card } = await issueGoLive({ kernel: f.kernel, clientId: CLIENT_A, clicker: AGENT, facts: cardFacts, now: NOW })
  const settle = vi.fn(async () => ({ settle: { outcome: 'live' as const, attempts: 1 as const, readback: '广告在投' }, note: null }))
  const shared = { clientId: CLIENT_A, runId: card.runId, expectedDecisionId: card.expectedDecisionId, fingerprint: card.fingerprint, now: NOW }
  const page = o.page === undefined ? PAGE : o.page
  const go = () => decideGoLive({
    ...shared, kernel: f.kernel, clicker: AGENT, draftId: 'draft-1', facts: cardFacts, resolution: 'confirm', settle,
    agentConfirm: () => confirmGoLiveByAgent(f.kernel, {
      ...shared, draftActionId: 'draft-1', note: o.note ?? 'PM 看过素材并选了现在开', fetchPage: async () => page,
    }),
  })
  return { f, go, settle }
}

describe('AI confirms go-live', () => {
  it('launches once with nobody clicking, and records the basis under the standing name', async () => {
    const { f, go, settle } = await run()
    const body = await go()
    expect(body.outcome).toBe('live')
    expect(settle).toHaveBeenCalledTimes(1)
    const approvals = JSON.stringify(f.tables.authorization_decisions)
    expect(approvals).toContain(STANDING_CONFIRMER)
    expect(approvals).toContain('PM 看过素材并选了现在开')
    await expect(go()).rejects.toMatchObject({ code: 'not_waiting' })
    expect(settle).toHaveBeenCalledTimes(1)
  })

  const blocked: [string, Setup, RegExp][] = [
    ['a payment or tracking check is not green', { check: 'red' }, /付款/],
    ['the client frame is switched back to a person', { frameMode: 'require_approval' }, /要人点/],
    ['the review rule is switched off', { reviewMode: 'require_approval' }, /没有打开/],
    ['the daily budget is over the per-ad limit', { draft: { dailyBudget: 70 } }, /上限 50/],
    ['it adds into something already spending', { draft: { existingCampaignId: 'c' } }, /全新/],
    ['two ads already went live today', { launched: 2 }, /最多 2 条/],
    ['the price is not on the website', { page: 'NZ$9,999 18 March 2027' }, /官网上没有/],
    ['the website cannot be read', { page: null }, /读不到/],
    ['the copy uses a banned phrase', { draft: { creatives: [{ ...DRAFT.creatives[0], headline: 'Hurry' }] } }, /禁用字/],
    ['the draft has no creative', { draft: { creatives: [] } }, /没有广告内容/],
    ['the card belongs to another draft', { cardDraft: 'draft-2' }, /./],
    ['no basis is written down', { note: ' ' }, /依据/],
  ]
  it.each(blocked)('does not spend when %s', async (_name, setup, reason) => {
    const { go, settle } = await run(setup)
    await expect(go()).rejects.toThrow(reason)
    expect(settle).not.toHaveBeenCalled()
  })
})
