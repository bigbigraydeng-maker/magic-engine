// @vitest-environment node
/**
 * The whole frame line against the in-memory kernel: agent draft (PAUSED) → independent review →
 * go-live card confirmed only by a PASS receipt → existing go-live execution (stubbed: no Meta).
 * PM 2026-12-10 23:58 NZDT「直接投」.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createCapabilities } from '@/lib/capabilities'
import { ACTION_REGISTRY } from '@/lib/kernel/registry'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import { CLIENT_A, makeFixture } from '@/lib/kernel/__tests__/fixtures'
import { fakeId } from '@/lib/kernel/__tests__/fake-supabase'
import { issueConfirmationCard, type CardFacts } from '@/lib/confirmation-card'
import { ConfirmationCardError } from '@/lib/confirmation-card/errors'
import { confirmGoLiveByReviewReceipt, STANDING_CONFIRMER } from '@/lib/confirmation-card/standing-confirm'
import type { AdDraft } from '../../ad-draft'
import type { CreateDraftDeps } from '../../draft-and-gate'
import { CLIENT_FRAME_ACTION_KEY } from '../../frame/client-frame'
import { issuePausedDraftCardOrBuild } from '../../paused-draft-submit'
import { FRAME_REVIEW_ACTION_KEY } from '../review-profile'
import { runFrameLaunch, type FrameLaunchDeps } from '../launch'
import { reviewedLaunchBlock } from '../launch-gate'
import type { Notify } from '../notify'
import { nzDate } from '../line-budget'
import { REVIEW_RECEIPT_ACTION } from '../receipts'
import { revokeFrameLaunch } from '../revoke'

const loadGoLiveMock = vi.hoisted(() => ({ impl: null as null | ((draftId: string) => unknown) }))
vi.mock('@/lib/ads-go-live', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/ads-go-live')>()
  return { ...real, loadGoLive: vi.fn(async (_sb: unknown, _c: string, draftId: string) => loadGoLiveMock.impl?.(draftId)) }
})
vi.mock('@/lib/ads-launch/plan-gate', () => ({ assertLaunchAllowed: vi.fn(async () => ({ ok: true, planId: 'plan-1' })) }))

const NOW = new Date('2026-12-11T09:05:00.000Z')
const PAGE = 'Shanghai & Beyond 10 days. From NZ$2,699 per person twin share. Departs 25 Mar 2027.'
const GOOD_FRAMES = JSON.stringify({ frames: [0, 1].map((index) => ({ index, logo_visible: 'yes', rule_breaks: [], other_brands_or_watermarks: [], unsure_about: [] })) })

const REVIEW = {
  adAccountId: 'act_test',
  accounts: [{ ad_account_id: 'act_test', currency: 'NZD', daily_cap_cents: 10000, owned_by_client: true }],
  clientCapCents: 20000,
  liveDeliveringCents: 0,
  campaignShapes: null,
}

function draft(over: Partial<AdDraft> = {}): AdDraft {
  return {
    kind: 'lead_form',
    clientId: CLIENT_A,
    campaignName: 'Warm retargeting Shanghai',
    adSetName: 'Warm viewers',
    dailyBudget: 20,
    durationDays: 7,
    geoCountries: ['NZ'],
    ageMin: 35,
    ageMax: 65,
    pageId: 'page-1',
    leadFormId: 'form-1',
    linkUrl: 'https://www.example-tours.co.nz/tours/shanghai?utm_source=facebook&utm_medium=paid&utm_campaign=warm',
    audienceIds: ['1200000000001'],
    excludedAudienceIds: ['1200000000002'],
    expansion: { advantageAudience: false, customAudienceRelaxed: false, lookalikeRelaxed: false },
    creatives: [{ name: 'A', headline: 'Still thinking about Shanghai & Beyond?', primaryText: '10 days, departing 25 March 2027. NZ$2,699 per person, twin share.', videoId: 'video-1', thumbnailImageHash: 'thumb-1' }],
    ...over,
  }
}

/** Meta daily report rows: NZ$50 a day from the 1st of this NZ month up to yesterday. */
function spendRows(now: Date, perDay = 50) {
  const today = nzDate(now.getTime())
  const rows: Record<string, unknown>[] = []
  for (let d = 1; d < Number(today.slice(8, 10)); d += 1) {
    rows.push({ client_id: CLIENT_A, level: 'campaign', insight_date: `${today.slice(0, 8)}${String(d).padStart(2, '0')}`, spend: perDay })
  }
  return rows
}

function fixture(opts: { profile?: boolean; now?: Date; spendPerDay?: number } = {}) {
  const f = makeFixture({
    registry: ACTION_REGISTRY,
    startAt: '2026-12-11T09:00:00.000Z',
    capabilities: (sb) => ({ [CONFIRMATION_ACTION_KEY]: createCapabilities(sb)[CONFIRMATION_ACTION_KEY] }),
    options: { extraTables: {
      clients: [{ id: CLIENT_A, name: 'Test Tours' }],
      ad_daily_insights: spendRows(opts.now ?? NOW, opts.spendPerDay),
      ad_strategy_configs: [{ client_id: CLIENT_A, creative_pool: [{ kind: 'meta_video', ref: 'video-1', status: 'approved', promo_window: { kind: 'evergreen' } }] }],
    } },
  })
  const policy = (id: string, action_key: string, metadata: Record<string, unknown>) => ({
    id, client_id: CLIENT_A, action_key, mode: 'auto_approve', policy_version: 1, spend_cap_per_run_usd: 0,
    decision_ttl_seconds: 900, effective_from: '2026-12-01T00:00:00.000Z', effective_to: null, updated_by: 'pm', metadata,
  })
  f.tables.client_automation_policies.push(policy('frame-1', CLIENT_FRAME_ACTION_KEY, {
    currency: 'NZD', monthly_cap: { amount: 5000, channels: ['meta'] }, no_touch: [], trial_budget: 0,
  }))
  if (opts.profile !== false) {
    f.tables.client_automation_policies.push(policy('review-1', FRAME_REVIEW_ACTION_KEY, {
      landing_domains: ['example-tours.co.nz'],
      utm_required: ['utm_source', 'utm_medium', 'utm_campaign'],
      price_wording: ['per person', 'twin share'],
      forbidden_phrases: ['last chance', 'hurry'],
      banned_products: ['japan'],
      blocked_asset_ids: ['blocked-hash'],
      logo_description: 'red badge',
      visual_rules: ['the kiwi mascot never has wings'],
      max_daily_budget: 50,
      max_launches_per_day: 2,
      max_line_daily_total: 60,
      monthly_reserve_other_channels: 2500,
      currency: 'NZD',
    }))
  }
  return f
}

type F = ReturnType<typeof fixture>

/** Build a frame-agent PAUSED draft through the real standing rule; Meta is stubbed. */
async function buildDraft(f: F, item: AdDraft, origin = true): Promise<string> {
  const actionId = fakeId('draft')
  const createPaused = vi.fn(async (d: AdDraft, _deps: CreateDraftDeps) => {
    f.tables.flywheel_actions.push({
      id: actionId, client_id: CLIENT_A, flywheel: 'ads', action_type: 'ads.create_ad',
      payload: { status: 'awaiting_approval', draft: d, campaignId: 'camp-1', adSetId: 'set-1', adIds: ['ad-1'], adAccountId: 'act_test', accountLabel: '这位客户的广告账户' },
    })
    return { actionId, status: 'awaiting_approval' as const, summary: 's', findings: [], readback: '暂停' }
  })
  const built = await issuePausedDraftCardOrBuild({
    kernel: f.kernel, clientId: CLIENT_A, clicker: { kind: 'agent', email: null }, draft: item,
    accountLabel: '这位客户的广告账户', review: REVIEW, createPaused, askerIsOperator: !origin,
    resolveDeps: async () => ({ supabase: f.supabase, adAccountId: 'act_test', accessToken: 'tok' }),
    ...(origin ? { origin: { kind: 'frame_agent' as const, producer: 'agent_key:k1' } } : {}),
  })
  if (!built.built) throw new Error(`not built: ${built.waitingReason} / ${built.card.status} / ${built.card.blockedReason}`)
  expect(built.built?.queued).toBe(true)
  expect(built.built?.draftActionId).toBe(actionId)
  return actionId
}

function goLiveFacts(draftId: string, subjectKey = `go-live:${draftId}`): CardFacts {
  return {
    subjectKey,
    what: '开投这条暂停的广告',
    account: '这位客户的广告账户',
    amount: '每天 20',
    date: '从今天开始，跑 7 天',
    scope: '一个新的广告系列',
    hardChecks: [{ label: '开投前十道检查', state: 'green', reason: '十道都是绿灯' }],
  }
}

function deps() {
  const execute = vi.fn<FrameLaunchDeps['execute']>(async () => ({ settle: { outcome: 'live', readback: '广告组 ACTIVE', attempts: 1 }, note: null }))
  const notify = vi.fn<Notify>(async () => true)
  const d: FrameLaunchDeps = {
    review: {
      fetchPage: vi.fn(async () => PAGE),
      vision: {
        frameUrls: vi.fn(async () => [{ creative: 0, label: 'f0', url: 'https://x/0.jpg' }, { creative: 0, label: 'f1', url: 'https://x/1.jpg' }]),
        fetchImage: vi.fn(async () => ({ label: 'x', data: 'AA==', mediaType: 'image/jpeg' as const })),
        ask: vi.fn(async () => GOOD_FRAMES),
      },
    },
    notify,
    execute,
  }
  return { d, execute, notify }
}

const receipts = (f: F, type: string) => f.tables.flywheel_actions.filter((r) => r.action_type === type)
const goLiveRuns = (f: F) => f.tables.action_runs.filter((r) => JSON.stringify(r.input ?? {}).includes('go-live:'))

beforeEach(() => {
  loadGoLiveMock.impl = (draftId) => ({ ok: true, ids: { campaignId: 'camp-1', adSetId: 'set-1', adIds: ['ad-1'] }, reusedSpend: null, facts: goLiveFacts(draftId) })
})

describe('frame auto-launch', () => {
  it('PASS → go-live card confirmed by the standing rule against the receipt → launched, one Telegram line', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const { d, execute, notify } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('live')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(execute.mock.calls[0][0].authority).toMatchObject({ basis: 'frame_review_pass', actorEmail: STANDING_CONFIRMER, reviewReceiptId: r.reviewReceiptId })
    const review = receipts(f, REVIEW_RECEIPT_ACTION)[0].payload as { verdict: string; producer: string; reviewer: string }
    expect(review).toMatchObject({ verdict: 'PASS', producer: 'agent_key:k1', reviewer: 'frame_review_agent' })
    const approvals = f.tables.authorization_decisions.filter((row) => row.verdict === 'allow' && row.decided_by_user === STANDING_CONFIRMER)
    expect(approvals).toHaveLength(2) // paused-draft card + go-live card, no person credited
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls[0][0]).toMatch(/已自动开投.*每天 NZD 20.*回复这条「撤」就停。编号 [0-9a-f-]{36}$/)
  })

  it('FAIL (Japan tour) → no go-live card, no launch, one Telegram line saying why', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft({ campaignName: 'Japan cherry blossom' }))
    const { d, execute, notify } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('blocked_by_review')
    expect(execute).not.toHaveBeenCalled()
    expect(goLiveRuns(f)).toHaveLength(0)
    expect(notify.mock.calls[0][0]).toMatch(/没开投.*japan.*没花钱/)
  })

  it('an unreadable landing page is FAIL, not PASS', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const { d, execute } = deps()
    d.review.fetchPage = vi.fn(async () => null)
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('blocked_by_review')
    expect(execute).not.toHaveBeenCalled()
  })

  it('a video the PM never approved into the pool, or an unreadable pool, never launches', async () => {
    const f = fixture()
    const base = draft()
    const id = await buildDraft(f, { ...base, creatives: [{ ...base.creatives[0], videoId: 'video-not-in-pool' }] })
    const { d, execute, notify } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('blocked_by_review')
    expect(execute).not.toHaveBeenCalled()
    expect(notify.mock.calls[0][0]).toMatch(/不在已批准的素材池里/)

    const f2 = fixture()
    f2.tables.ad_strategy_configs.length = 0
    const id2 = await buildDraft(f2, draft())
    const two = deps()
    const r2 = await runFrameLaunch({ kernel: f2.kernel, clientId: CLIENT_A, draftActionId: id2, dryRun: false, now: NOW, deps: two.d })
    expect(r2.outcome).toBe('blocked_by_review')
    expect(two.execute).not.toHaveBeenCalled()
  })

  it('a draft not built through the frame entry never launches itself', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft(), false)
    const { d, execute } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('blocked_by_review')
    expect(execute).not.toHaveBeenCalled()
  })

  it('dry run: PASS stops before the card (would_launch), nothing on Meta, receipt marked dry run', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const { d, execute, notify } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: true, now: NOW, deps: d })
    expect(r.outcome).toBe('would_launch')
    expect(execute).not.toHaveBeenCalled()
    expect(goLiveRuns(f)).toHaveLength(0)
    expect((receipts(f, REVIEW_RECEIPT_ACTION)[0].payload as { dryRun: boolean }).dryRun).toBe(true)
    expect(notify.mock.calls[0][0]).toContain('【试跑，没花钱】')
  })

  it('a dry-run receipt, a changed draft, a frame switched off, or a stale receipt cannot launch', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const dry = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: true, now: NOW, deps: deps().d })
    expect(await reviewedLaunchBlock(f.supabase, { clientId: CLIENT_A, draftActionId: id, receiptId: dry.reviewReceiptId ?? '', now: NOW })).toMatch(/试跑回执/)

    const f2 = fixture()
    const id2 = await buildDraft(f2, draft())
    const held = deps()
    held.d.execute = vi.fn<FrameLaunchDeps['execute']>(async () => ({ settle: { outcome: 'held', readback: 'x', reason: 'held.', paused: true }, note: null }))
    const done = await runFrameLaunch({ kernel: f2.kernel, clientId: CLIENT_A, draftActionId: id2, dryRun: false, now: NOW, deps: held.d })
    expect(done.outcome).toBe('held')
    const args = { clientId: CLIENT_A, draftActionId: id2, receiptId: done.reviewReceiptId ?? '', now: NOW }
    expect(await reviewedLaunchBlock(f2.supabase, args)).toBeNull()
    const row = f2.tables.flywheel_actions.find((r) => r.id === id2)
    if (!row) throw new Error('draft row missing')
    const original = row.payload as { draft: AdDraft }
    row.payload = { ...original, draft: { ...original.draft, dailyBudget: 45 } }
    expect(await reviewedLaunchBlock(f2.supabase, args)).toMatch(/变过/)
    row.payload = original
    expect(await reviewedLaunchBlock(f2.supabase, { ...args, now: new Date(NOW.getTime() + 25 * 3600_000) })).toMatch(/过期/)
    f2.tables.client_automation_policies[0].mode = 'require_approval'
    expect(await reviewedLaunchBlock(f2.supabase, args)).toMatch(/没有让 AI 自己做/)
  })

  it('the second launch in 24 hours past the per-day limit is stopped before the card', async () => {
    const f = fixture()
    const row = f.tables.client_automation_policies.find((p) => p.action_key === FRAME_REVIEW_ACTION_KEY)
    if (!row) throw new Error('profile missing')
    row.metadata = { ...(row.metadata as Record<string, unknown>), max_launches_per_day: 1 }
    const first = await buildDraft(f, draft())
    expect((await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: first, dryRun: false, now: NOW, deps: deps().d })).outcome).toBe('live')
    const second = await buildDraft(f, draft({ campaignName: 'Warm retargeting Beijing' }))
    const { d, execute } = deps()
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: second, dryRun: false, now: new Date(NOW.getTime() + 60_000), deps: d })
    expect(r.outcome).toBe('blocked_precheck')
    expect(r.reason).toMatch(/24 小时内已经自动开了 1 条/)
    expect(execute).not.toHaveBeenCalled()
  })

  it('an error mid-launch is reported, tells the PM, and still lets 撤 pause it', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const { d, notify } = deps()
    d.execute = vi.fn<FrameLaunchDeps['execute']>(async () => { throw new Error('meta timeout after activation') })
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('error')
    expect(notify.mock.calls[0][0]).toMatch(/开投途中出错，可能已经在投.*回复这条「撤」就停.*编号 [0-9a-f-]{36}$/)
    const row = f.tables.flywheel_actions.find((x) => x.id === id)
    if (!row) throw new Error('draft row missing')
    row.payload = { ...(row.payload as Record<string, unknown>), status: 'active' }
    const pause = vi.fn(async () => ({ ok: true, failed: [] }))
    const revoked = await revokeFrameLaunch({ sb: f.supabase, clientId: CLIENT_A, draftActionId: id, requestedBy: 'agent_key:k', now: NOW, deps: { token: async () => 'tok', pause, readStatus: async () => 'PAUSED' } })
    expect(revoked.ok).toBe(true)
    expect(pause).toHaveBeenCalledTimes(1)
  })

  it('held but not confirmed paused counts as error: PM told it may be spending, 撤 works', async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const { d, notify } = deps()
    d.execute = vi.fn<FrameLaunchDeps['execute']>(async () => ({ settle: { outcome: 'held', readback: '读不到', reason: '补暂停没成功。', paused: false }, note: null }))
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: false, now: NOW, deps: d })
    expect(r.outcome).toBe('error')
    expect(notify.mock.calls[0][0]).toMatch(/可能已经在投.*回复这条「撤」就停/)
    expect(notify.mock.calls[0][0]).not.toMatch(/没花钱/)
  })

  it("confirmGoLiveByReviewReceipt refuses any card that is not this draft's go-live card", async () => {
    const f = fixture()
    const id = await buildDraft(f, draft())
    const card = await issueConfirmationCard(f.kernel, {
      clientId: CLIENT_A,
      clicker: { kind: 'agent', email: null },
      facts: goLiveFacts(id, 'budget-set:0123456789ab'),
    })
    await expect(confirmGoLiveByReviewReceipt(f.kernel, {
      clientId: CLIENT_A, runId: card.runId, expectedDecisionId: card.expectedDecisionId, fingerprint: card.fingerprint,
      draftActionId: id, receiptId: fakeId('r'), now: NOW,
    })).rejects.toBeInstanceOf(ConfirmationCardError)
  })
})

/**
 * Opt-in dry run against the LIVE client tour page (network read only): FRAME_LIVE_PAGE=1.
 * Real review checks + real page fetch; DB is the in-memory kernel; Meta and the vision model are stubbed.
 * Writes both receipts to FRAME_LIVE_OUT when set, as evidence for the PR.
 */
describe.skipIf(!process.env.FRAME_LIVE_PAGE)('live landing page dry run', () => {
  const LIVE_URL = 'https://www.ctstours.co.nz/tours/china/discovery/shanghai-surroundings?utm_source=facebook&utm_medium=paid_social&utm_campaign=warm_retargeting'
  const warm = (over: Partial<AdDraft['creatives'][number]> = {}): AdDraft => draft({
    campaignName: 'CTS warm retargeting · Shanghai & Beyond',
    linkUrl: LIVE_URL,
    creatives: [{
      name: 'Shanghai v3', headline: 'Still thinking about Shanghai & Beyond?', videoId: 'video-1', thumbnailImageHash: 'thumb-1',
      primaryText: "Thanks for watching our China trips. Shanghai & Beyond: 10 days, departing 25 March 2027. NZ$2,699 per person, twin share, with return flights, an English-speaking guide and 13 meals. Tell us when would suit you and we'll send the full details.",
      ...over,
    }],
  })

  async function run(item: AdDraft) {
    const { fetchLandingText } = await import('../review')
    const f = fixture({ now: new Date() })
    const row = f.tables.client_automation_policies.find((p) => p.action_key === FRAME_REVIEW_ACTION_KEY)
    if (!row) throw new Error('profile missing')
    row.metadata = { ...(row.metadata as Record<string, unknown>), landing_domains: ['ctstours.co.nz'], forbidden_phrases: ['last chance', 'hurry', 'spots left', 'seats left', 'ends soon', 'limited time', 'book now before'] }
    const id = await buildDraft(f, item)
    const { d, execute, notify } = deps()
    d.review.fetchPage = (url, domains) => fetchLandingText(url, domains)
    const r = await runFrameLaunch({ kernel: f.kernel, clientId: CLIENT_A, draftActionId: id, dryRun: true, now: new Date(), deps: d })
    return { r, execute, notify, review: receipts(f, REVIEW_RECEIPT_ACTION)[0]?.payload, launch: receipts(f, 'ads.frame_launch_receipt')[0]?.payload }
  }

  it('real copy vs the live page → PASS → would launch; doctored copy → FAIL → no launch', async () => {
    const pass = await run(warm())
    const fail = await run(warm({ primaryText: 'Last chance! Only 3 seats left. Shanghai & Beyond from NZ$2,499, departing 25 March 2027.' }))
    if (process.env.FRAME_LIVE_OUT) {
      const { writeFileSync } = await import('node:fs')
      writeFileSync(process.env.FRAME_LIVE_OUT, JSON.stringify({
        pass: { outcome: pass.r.outcome, telegram: pass.notify.mock.calls[0]?.[0], review: pass.review, launch: pass.launch },
        fail: { outcome: fail.r.outcome, telegram: fail.notify.mock.calls[0]?.[0], review: fail.review, launch: fail.launch },
      }, null, 2))
    }
    expect(pass.r.outcome).toBe('would_launch')
    expect(fail.r.outcome).toBe('blocked_by_review')
    expect(pass.execute).not.toHaveBeenCalled()
    expect(fail.execute).not.toHaveBeenCalled()
  }, 60_000)
})
