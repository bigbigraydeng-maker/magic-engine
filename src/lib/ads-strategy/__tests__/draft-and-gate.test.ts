/**
 * 「ME 发广告」全链路的测试。
 *
 * 守的是三条不许绕的规矩：
 *   1. 建出来的一律暂停 —— 没有任何路径能让 ME 自己开始花钱
 *   2. 闸门拦下的不进审批队列
 *   3. 回读失败 ≠ 没问题，不许进审批队列
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/meta/existing-adset-spend', () => ({
  readExistingAdSetSpend: vi.fn(),
}))
vi.mock('@/lib/meta/ad-publisher', () => ({
  publishDraftPaused: vi.fn(),
  activatePublished: vi.fn(),
  pausePublished: vi.fn(),
}))
vi.mock('@/lib/meta/readback', () => ({
  fetchAdSetReadback: vi.fn(),
  fetchAdCreativesReadback: vi.fn(),
  fetchCampaignStatus: vi.fn(),
  fetchCampaignReadback: vi.fn(),
  fetchAccountMinDailyBudget: vi.fn(),
}))
vi.mock('@/lib/meta/entity-settings', () => ({
  fetchCustomAudiences: vi.fn(),
  fetchCustomAudienceById: vi.fn(),
}))
vi.mock('@/lib/meta/asset-upload', () => ({
  waitForVideoReady: vi.fn(),
}))

const launch = vi.hoisted(() => ({
  bindDraftLaunch: vi.fn(async () => ({ ok: true as const, planId: 'plan-1' })),
}))

vi.mock('@/lib/ads-launch/plan-gate', () => ({
  bindDraftLaunch: launch.bindDraftLaunch,
}))

import { readExistingAdSetSpend } from '@/lib/meta/existing-adset-spend'
import { publishDraftPaused, activatePublished, pausePublished } from '@/lib/meta/ad-publisher'
import { fetchAdSetReadback, fetchAdCreativesReadback, fetchCampaignStatus, fetchCampaignReadback, fetchAccountMinDailyBudget } from '@/lib/meta/readback'
import { fetchCustomAudiences, fetchCustomAudienceById } from '@/lib/meta/entity-settings'
import { waitForVideoReady } from '@/lib/meta/asset-upload'
import {
  createDraftForApproval,
  approveDraft,
  rejectDraft,
  renderAudienceSummary,
  type DraftRecord,
} from '../draft-and-gate'
import type { AdDraft } from '../ad-draft'

const PM = { actorUserId: 'u-pm', actorEmail: 'pm@magiclab.test', basis: 'global_admin' as const }

const mPublish = vi.mocked(publishDraftPaused)
const mSpend = vi.mocked(readExistingAdSetSpend)
const mActivate = vi.mocked(activatePublished)
const mAdSet = vi.mocked(fetchAdSetReadback)
const mCreatives = vi.mocked(fetchAdCreativesReadback)
const mCampaignStatus = vi.mocked(fetchCampaignStatus)
const mCampaignReadback = vi.mocked(fetchCampaignReadback)
const mWait = vi.mocked(waitForVideoReady)
const mMinBudget = vi.mocked(fetchAccountMinDailyBudget)
const mAudiences = vi.mocked(fetchCustomAudiences)
const mAudienceById = vi.mocked(fetchCustomAudienceById)
const mPause = vi.mocked(pausePublished)

/** 记下每次写进账本的 payload，测试直接检查它。 */
function fakeSupabase(
  existing?: DraftRecord,
  opts: {
    updateError?: { message: string } | null
    failAfterFirstUpdate?: boolean
    claimMatches?: boolean
    planRows?: { created_at?: string; payload?: unknown }[]
    clientRow?: { facebook_page_id?: string; leads_config?: unknown } | null
  } = {},
) {
  const inserted: DraftRecord[] = []
  const updated: DraftRecord[] = []
  let updateCount = 0
  const sb = {
    from: (table?: string) => {
      if (table === 'clients' && Object.prototype.hasOwnProperty.call(opts, 'clientRow')) {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: opts.clientRow, error: null }),
            }),
          }),
        }
      }
      return {
      insert: (row: { payload: DraftRecord }) => {
        inserted.push(row.payload)
        return {
          select: () => ({ maybeSingle: async () => ({ data: { id: 'act1' }, error: null }) }),
        }
      },
      select: () => ({
        eq: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: existing ? { id: 'act1', client_id: 'c1', payload: existing } : null,
              error: null,
            }),
            in: () => ({
              order: async () => ({ data: opts.planRows ?? [], error: null }),
            }),
          }),
          maybeSingle: async () => ({
            data: existing ? { id: 'act1', client_id: 'c1', payload: existing } : null,
            error: null,
          }),
        }),
      }),
      update: (row: { payload: DraftRecord }) => {
        updated.push(row.payload)
        updateCount += 1
        const error = opts.failAfterFirstUpdate
          ? updateCount > 1
            ? { message: 'late fail' }
            : null
          : opts.updateError ?? null
        const matched = opts.claimMatches !== false
        const b = {
          eq: () => b,
          select: async () => ({ data: matched ? [{ id: 'act1' }] : [], error }),
          then: (resolve: (v: { data: null; error: { message: string } | null }) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve({ data: null, error }).then(resolve, reject),
        }
        return b
      },
    }
    },
  } as unknown as SupabaseClient
  return { sb, inserted, updated }
}

const DRAFT: AdDraft = {
  kind: 'lead_form',
  clientId: 'c1',
  campaignName: 'Kiteroa 留资',
  adSetName: 'North Shore',
  dailyBudget: 30,
  durationDays: 7,
  geoCountries: ['NZ'],
  pageId: 'p1',
  leadFormId: 'f1',
  creatives: [
    { name: 'EN', primaryText: 'Brand new four bedroom home in Rothesay Bay', headline: 'Book a viewing', imageHash: 'h1' },
  ],
}

const OK_PUBLISH = {
  ok: true as const, campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1'], adIds: ['ad1'], orphans: [],
}

beforeEach(() => {
  vi.resetAllMocks()
  launch.bindDraftLaunch.mockResolvedValue({ ok: true, planId: 'plan-1' })
  mPublish.mockResolvedValue(OK_PUBLISH)
  mSpend.mockResolvedValue({
    ok: true,
    campaignId: '900001',
    spend: { dailyBudget: 100, durationDays: null },
  })
  mAdSet.mockResolvedValue({
    id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION',
    destination_type: 'ON_AD',
    targeting: { geo_locations: { countries: ['NZ'] } },
  })
  mCreatives.mockResolvedValue([
    { adId: 'ad1', adName: 'EN', texts: ['Brand new four bedroom home in Rothesay Bay'] },
  ])
})

describe('createDraftForApproval — 扩展草稿先停下，不去建', () => {
  it('私信类型的多个广告组：发布器还不会建，不调用发布器，也不读受众、不读最低预算', async () => {
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    mAudiences.mockClear()
    mMinBudget.mockClear()
    const r = await createDraftForApproval({
      ...DRAFT,
      kind: 'messenger_conversation',
      adSetName: '',
      geoCountries: [],
      creatives: [],
      budgetMode: 'ad_set',
      adSets: [{
        name: 'group-a',
        dailyBudget: 30,
        geoCountries: ['NZ'],
        creatives: DRAFT.creatives,
      }],
    }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(r.status).toBe('failed')
    expect(r.error).toContain('多个广告组')
    expect(mPublish).not.toHaveBeenCalled()
    expect(mAudiences).not.toHaveBeenCalled()
    expect(mMinBudget).not.toHaveBeenCalled()
  })

  it('扩量开关打开：不调用发布器', async () => {
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval({
      ...DRAFT,
      expansion: {
        advantageAudience: true,
        customAudienceRelaxed: false,
        lookalikeRelaxed: false,
        source: 'step-1',
      },
    }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(r.status).toBe('failed')
    expect(r.error).toContain('扩量')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('单个广告组把三个开关都写成关：仍走原来的建草稿', async () => {
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval({
      ...DRAFT,
      expansion: { advantageAudience: false, customAudienceRelaxed: false, lookalikeRelaxed: false },
    }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })
})

describe('createDraftForApproval', () => {
  it('干净的草案 → 等人点头，并且把买家会看到的话存下来', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, {
      supabase: sb, adAccountId: 'act_1', accessToken: 'tok',
    })
    expect(r.status).toBe('awaiting_approval')
    expect(inserted[0].buyerWillSee?.[0].lines[0]).toContain('Rothesay Bay')
    expect(inserted[0].adSetId).toBe('as1')
  })

  it('草案自己不合规 → 根本不去建（不浪费一次真实创建）', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval({ ...DRAFT, leadFormId: undefined }, {
      supabase: sb, adAccountId: 'act_1', accessToken: 'tok',
    })
    expect(mPublish).not.toHaveBeenCalled()
    expect(r.status).toBe('failed')
    expect(inserted[0].error).toContain('leadFormId')
  })

  it('回读不出来 → blocked，绝不进审批队列', async () => {
    mAdSet.mockResolvedValue(null)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, {
      supabase: sb, adAccountId: 'act_1', accessToken: 'tok',
    })
    expect(r.status).toBe('blocked')
    // 建出来的 id 必须留着 —— 否则那条暂停的广告在库里就没主了。
    expect(inserted[0].adSetId).toBe('as1')
  })

  it('闸门发现 blocker → blocked，不拿去问人', async () => {
    // Meta 把「允许投给名单以外的人」自动开了，而这是个声称重定向的组。
    mAdSet.mockResolvedValue({
      id: 'as1', name: '暖池重定向', optimization_goal: 'LEAD_GENERATION',
      targeting: {
        geo_locations: { countries: ['NZ'] },
        targeting_relaxation_types: { custom_audience: 1 },
      },
    })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(
      { ...DRAFT, adSetName: '暖池重定向' },
      { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' },
    )
    expect(r.status).toBe('blocked')
  })

  it('🔴 回读不到优化目标 + 草案是看完类视频 + 版位没锁 → 仍然 blocked（不能静默跳过版位检查）', async () => {
    mWait.mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof waitForVideoReady>>)
    mAdSet.mockResolvedValue({ id: 'as1', name: '养受众', targeting: { geo_locations: { countries: ['NZ'] } } })
    const { sb } = fakeSupabase()
    const video = { name: 'V', primaryText: 'Watch our story', headline: 'Story', videoId: 'v1' }
    const r = await createDraftForApproval(
      { ...DRAFT, kind: 'video_thruplay', creatives: [video] },
      { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' },
    )
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('playback_placement_not_locked')
  })

  it('🔴 留资视频广告也要等转码；只有图的不等；转码超时 → failed 且不建', async () => {
    const { sb } = fakeSupabase()
    const leadVideo = { ...DRAFT, creatives: [{ name: 'V', primaryText: 'x', headline: 'y', videoId: 'v9', thumbnailImageHash: 'th' }] }
    mWait.mockClear()
    mWait.mockResolvedValue({ ok: false, error: '视频还没转码好' } as Awaited<ReturnType<typeof waitForVideoReady>>)
    const r = await createDraftForApproval(leadVideo, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mWait).toHaveBeenCalledTimes(1)
    expect(mWait.mock.calls[0][0]).toEqual(['v9'])
    expect(r.status).toBe('failed')
    mWait.mockClear()
    await createDraftForApproval(DRAFT, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mWait).not.toHaveBeenCalled()
  })

  it('🔴 日预算低于账户最低日预算 → 不建，人话报错；读不到最低值 → 放行（Meta 兜底）', async () => {
    const { sb, inserted } = fakeSupabase()
    mPublish.mockClear()
    mMinBudget.mockResolvedValueOnce({ minDailyBudgetMinor: 178, currency: 'NZD' })
    const r = await createDraftForApproval({ ...DRAFT, dailyBudget: 1 }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(r.status).toBe('failed')
    expect(r.error).toContain('最低日预算 1.78 NZD')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted).toHaveLength(1)
    expect(inserted[0].minBudgetChecked).toBe(178)
    mMinBudget.mockResolvedValueOnce({ minDailyBudgetMinor: 178, currency: 'NZD' })
    await createDraftForApproval({ ...DRAFT, dailyBudget: 2 }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mPublish).toHaveBeenCalledTimes(1)
    mPublish.mockClear()
    mMinBudget.mockResolvedValueOnce(null)
    await createDraftForApproval({ ...DRAFT, dailyBudget: 1 }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mPublish).toHaveBeenCalledTimes(1)
    // 没读到 → 账本记 null（不是 0、不是漏记）；读到 → 记数字
    expect(inserted.at(-1)?.minBudgetChecked).toBeNull()
    mMinBudget.mockResolvedValueOnce({ minDailyBudgetMinor: 178, currency: 'NZD' })
    await createDraftForApproval({ ...DRAFT, dailyBudget: 2 }, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(inserted.at(-1)?.minBudgetChecked).toBe(178)
  })

  it('🔴 带视频的草案建广告有整次时间预算；纯图的不限（与等转码同口径）', async () => {
    const { sb } = fakeSupabase()
    mWait.mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof waitForVideoReady>>)
    mPublish.mockClear()
    const leadVideo = { ...DRAFT, creatives: [{ name: 'V', primaryText: 'x', headline: 'y', videoId: 'v9', thumbnailImageHash: 'th' }] }
    await createDraftForApproval(leadVideo, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mPublish.mock.calls[0][3]).toMatchObject({ stopWritingAt: expect.any(Number) })
    mPublish.mockClear()
    await createDraftForApproval(DRAFT, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(mPublish.mock.calls[0][3]).toBeUndefined()
  })

  it('客户行业真的传进闸门文案（G11 接线）：travel 说「客户服务市场」，不说中性词', async () => {
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, {
      supabase: sb, adAccountId: 'act_1', accessToken: 'tok', expectedGeo: 'Auckland', industry: 'travel',
    })
    const geo = r.findings.find((f) => f.code === 'geo_mismatch')
    expect(geo?.message).toContain('客户服务市场在「Auckland」')
    expect(geo?.message).not.toContain('客户业务')
  })

  it('建到一半失败 → failed，并且把没删干净的东西记下来', async () => {
    mPublish.mockResolvedValue({
      ok: false, step: 'creative', error: 'bad image_hash', orphans: ['camp1'],
    })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, {
      supabase: sb, adAccountId: 'act_1', accessToken: 'tok',
    })
    expect(r.status).toBe('failed')
    expect(inserted[0].orphans).toEqual(['camp1'])
  })
})

describe('approveDraft — 唯一让钱动起来的地方', () => {
  const READY: DraftRecord = {
    status: 'awaiting_approval', draft: DRAFT, summary: 's',
    campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'],
  }

  it('等待批准的 → 开，并且把状态改成在投', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb, updated } = fakeSupabase(READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
    expect(updated.at(-1)?.status).toBe('active')
    expect(updated.at(-1)?.activation?.plan_id).toBe('plan-1')
  })

  it('没有已批准的计划：不开，也不碰广告平台', async () => {
    launch.bindDraftLaunch.mockResolvedValueOnce({ ok: false, reason: '这位客户现在没有已批准的广告计划，没有开。' })
    const { sb } = fakeSupabase(READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r).toEqual({ ok: false, error: '这位客户现在没有已批准的广告计划，没有开。' })
    expect(mActivate).not.toHaveBeenCalled()
  })

  it('已经开过的不能再开一次', async () => {
    const { sb } = fakeSupabase({ ...READY, status: 'active' })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r).toEqual({ ok: false, error: expect.stringContaining('active') })
    expect(mActivate).not.toHaveBeenCalled()
  })

  it('被闸门拦下的不能开', async () => {
    const { sb } = fakeSupabase({ ...READY, status: 'blocked' })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(mActivate).not.toHaveBeenCalled()
  })

  it('Meta 那边开失败 → 不许把状态改成在投', async () => {
    mActivate.mockResolvedValue({ ok: false, error: 'HTTP 400' })
    const { sb, updated } = fakeSupabase(READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(updated.every((u) => u.status !== 'active')).toBe(true)
    expect(updated.at(-1)?.status).toBe('awaiting_approval')
    expect(updated.at(-1)?.activation?.status).toBe('meta_failed')
  })

  it('找不到这条 → 报错，不是静默成功', async () => {
    const { sb } = fakeSupabase()
    const r = await approveDraft('nope', sb, 'tok', PM)
    expect(r.ok).toBe(false)
  })

  it('开之前先写授权回执：谁、哪个客户、哪个系列、依据、时间', async () => {
    const seenUpdateCounts: number[] = []
    mActivate.mockImplementation(async () => {
      seenUpdateCounts.push(updated.length)
      return { ok: true }
    })
    const { sb, updated } = fakeSupabase(READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
    expect(updated[0].status).toBe('activating')
    expect(updated[0].activation).toMatchObject({
      schema: 'ads.spend_activation_receipt.v1',
      entry: 'ad-approval',
      basis: 'global_admin',
      actor_user_id: 'u-pm',
      actor_email: 'pm@magiclab.test',
      client_id: 'c1',
      campaign_id: 'camp1',
      draft_action_id: 'act1',
      status: 'authorized_pending',
    })
    expect(typeof updated[0].activation?.authorized_at).toBe('string')
    expect(updated.at(-1)?.activation?.status).toBe('executed')
    expect(seenUpdateCounts).toEqual([1])
  })

  it('授权回执写不进去 → 不开，零 Meta 调用', async () => {
    const { sb } = fakeSupabase(READY, { updateError: { message: 'db down' } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('授权回执')
    expect(mActivate).not.toHaveBeenCalled()
  })

  it('开成功但最后写账本失败 → 如实带 warning，不假装干净', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase(READY, { failAfterFirstUpdate: true })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r).toEqual({ ok: true, warning: expect.stringContaining('late fail') })
  })

  it('同一条被并发批准：占不到位 → 不开，零 Meta 调用', async () => {
    const { sb } = fakeSupabase(READY, { claimMatches: false })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('别处处理过')
    expect(mActivate).not.toHaveBeenCalled()
  })

  it('确认卡开失败先占着，不退回等待批准', async () => {
    mActivate.mockResolvedValue({ ok: false, error: '开 camp1 失败：HTTP 400' })
    const { sb, updated } = fakeSupabase(READY)
    const card = {
      actorUserId: 'u-pm',
      actorEmail: 'pm@magiclab.test',
      basis: 'go_live_card' as const,
      cardRunId: '11111111-1111-4111-8111-111111111111',
    }
    const r = await approveDraft('act1', sb, 'tok', card, 'go-live-card')
    expect(r).toEqual({ ok: false, error: '开 camp1 失败：HTTP 400', holding: true })
    expect(updated[0]?.status).toBe('activating')
    expect(updated.at(-1)?.status).toBe('activating')
    expect(updated.at(-1)?.activation).toMatchObject({
      status: 'meta_failed',
      error: '开 camp1 失败：HTTP 400',
      card_run_id: card.cardRunId,
    })
    expect(updated.some((row) => row.status === 'awaiting_approval')).toBe(false)
  })

  it('占位之后开失败 → 退回等待批准并带失败回执，可重试', async () => {
    mActivate.mockResolvedValue({ ok: false, error: 'HTTP 400' })
    const { sb, updated } = fakeSupabase(READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(updated[0].status).toBe('activating')
    expect(updated.at(-1)?.status).toBe('awaiting_approval')
    expect(updated.at(-1)?.activation).toMatchObject({ status: 'meta_failed', error: 'HTTP 400' })
  })

  it('占位之后开失败且失败回执也写不进去 → 如实说停在开启中', async () => {
    mActivate.mockResolvedValue({ ok: false, error: 'HTTP 400' })
    const { sb } = fakeSupabase(READY, { failAfterFirstUpdate: true })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('开启中')
  })
})

describe('rejectDraft — 只能否决还在等待的', () => {
  const READY_DRAFT: DraftRecord = {
    status: 'awaiting_approval', draft: DRAFT, summary: 's',
    campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'],
  }

  it('等待批准的 → 否决成功，状态变 rejected', async () => {
    const { sb, updated } = fakeSupabase(READY_DRAFT)
    const r = await rejectDraft('act1', sb)
    expect(r.ok).toBe(true)
    expect(updated[0].status).toBe('rejected')
  })

  it('已经开了的不能再否决，账本不被改成假话', async () => {
    const { sb, updated } = fakeSupabase({ ...READY_DRAFT, status: 'active' })
    const r = await rejectDraft('act1', sb)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('active')
    expect(updated).toHaveLength(0)
  })

  it('开启中的不能否决', async () => {
    const { sb, updated } = fakeSupabase({ ...READY_DRAFT, status: 'activating' })
    const r = await rejectDraft('act1', sb)
    expect(r.ok).toBe(false)
    expect(updated).toHaveLength(0)
  })

  it('否决时被别处抢先改了 → 如实报，不假装成功', async () => {
    const { sb } = fakeSupabase(READY_DRAFT, { claimMatches: false })
    const r = await rejectDraft('act1', sb)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('别处处理过')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 私信（点击后进 Messenger 对话）类型 —— 全链路
// ─────────────────────────────────────────────────────────────────────────────

const MSG: AdDraft = {
  kind: 'messenger_conversation',
  clientId: 'c1',
  campaignName: 'DM campaign',
  adSetName: 'DM set',
  dailyBudget: 20,
  durationDays: 7,
  geoCountries: ['NZ'],
  pageId: 'p1',
  creatives: [
    { name: 'DM ad', primaryText: 'Join our Christmas tour', headline: 'Message us', videoId: 'v1', thumbnailImageHash: 'th1', language: 'en' },
    { name: 'DM ad 2', primaryText: 'See the route', headline: 'Ask us', videoId: 'v2', thumbnailImageHash: 'th2', language: 'en' },
  ],
}

const MSG_PUBLISH = { ok: true as const, campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1'], adIds: ['ad1', 'ad2'], orphans: [] }
const T0 = 1_000_000

function messengerReadback(over: { adSet?: object; ads?: object[] } = {}) {
  mAdSet.mockResolvedValue({
    id: 'as1', name: 'DM set', optimization_goal: 'CONVERSATIONS', destination_type: 'MESSENGER',
    status: 'PAUSED', targeting: { geo_locations: { countries: ['NZ'] } },
    ...over.adSet,
  })
  mCreatives.mockResolvedValue((over.ads ?? [
    { adId: 'ad1', adName: 'DM ad', status: 'PAUSED', texts: ['Join our Christmas tour', 'Hi! Please let us know how we can help you.'] },
    { adId: 'ad2', adName: 'DM ad 2', status: 'PAUSED', texts: ['See the route'] },
  ]) as never)
}

function deps(sb: SupabaseClient, over: object = {}) {
  return { supabase: sb, adAccountId: 'act_1', accessToken: 'tok', brandRedlines: [] as string[], now: () => T0, ...over }
}

describe('createDraftForApproval — 私信类型', () => {
  beforeEach(() => {
    mPublish.mockResolvedValue(MSG_PUBLISH)
    mWait.mockResolvedValue({ ok: true })
    mCampaignStatus.mockResolvedValue('PAUSED')
    mPause.mockResolvedValue({ ok: true, failed: [] })
    messengerReadback()
  })

  it('全链路：等转码 → 建 → 回读 → 过闸 → 等人点头；记下查了几条红线', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb, { brandRedlines: ['a phrase', 'b phrase'] }))
    expect(r.status).toBe('awaiting_approval')
    expect(mWait).toHaveBeenCalledWith(['v1', 'v2'], 'tok', expect.objectContaining({ timeoutMs: 25_000 }))
    expect(mPublish).toHaveBeenCalledTimes(1)
    expect(inserted[0].redlinesChecked).toBe(2)
    // Meta 自动加的问候语也摊给人看
    expect(inserted[0].buyerWillSee?.[0].lines.join(' ')).toContain('Please let us know')
    expect(mPause).not.toHaveBeenCalled()
  })

  it('时间预算按请求开始时刻算：45 秒后不再写、80 秒后不再回滚', async () => {
    const { sb } = fakeSupabase()
    await createDraftForApproval(MSG, deps(sb))
    const opts = mPublish.mock.calls[0][3]
    expect(opts).toMatchObject({ stopWritingAt: T0 + 45_000, giveUpRollbackAt: T0 + 80_000 })
  })

  it('红线没加载(undefined) → 拒建：不等转码、不建、记 failed 且 redlinesChecked=null', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb, { brandRedlines: undefined }))
    expect(r.status).toBe('failed')
    expect(inserted[0].error).toContain('brandRedlines')
    expect(inserted[0].redlinesChecked).toBeNull()
    expect(mWait).not.toHaveBeenCalled()
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('名单里太短、没拿来比的条目不静默忽略：记进 redlinesSkipped', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb, { brandRedlines: ['a', ' ', 'real phrase'] }))
    expect(r.status).toBe('awaiting_approval')
    expect(inserted[0].redlinesChecked).toBe(3)
    expect(inserted[0].redlinesSkipped).toEqual(['a', ' '])
  })

  it('名单都能用时不带 redlinesSkipped 字段', async () => {
    const { sb, inserted } = fakeSupabase()
    await createDraftForApproval(MSG, deps(sb, { brandRedlines: ['real phrase'] }))
    expect(inserted[0].redlinesSkipped).toBeUndefined()
  })

  it('每天 80、没给客户上限 → 照旧按 50 拦，不去建', async () => {
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval({ ...MSG, dailyBudget: 80 }, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('每日上限 50')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('每天 80、确认卡带来客户上限 200 → 放行去建；超过 200 仍拦', async () => {
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval({ ...MSG, dailyBudget: 80 }, deps(sb, { maxDailyBudget: 200 }))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
    const over = await createDraftForApproval({ ...MSG, dailyBudget: 200.01 }, deps(sb, { maxDailyBudget: 200 }))
    expect(over.status).toBe('failed')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })

  it('确认卡带来的账户名原样记进等人点头的草稿；没给就不写这一项', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval({ ...MSG }, deps(sb, { accountLabel: '主账户' }))
    expect(r.status).toBe('awaiting_approval')
    expect(inserted[0].accountLabel).toBe('主账户')
    const plain = fakeSupabase()
    await createDraftForApproval({ ...MSG }, deps(plain.sb))
    expect(plain.inserted[0]).not.toHaveProperty('accountLabel')
  })

  it('文案命中客户禁用词 → 拒建', async () => {
    const { sb, inserted } = fakeSupabase()
    const d = { ...MSG, creatives: [{ ...MSG.creatives[0], primaryText: 'Proudly founded in １９００' }] }
    const r = await createDraftForApproval(d, deps(sb, { brandRedlines: ['founded in 1900'] }))
    expect(r.status).toBe('failed')
    expect(inserted[0].error).toContain('founded in 1900')
    expect(inserted[0].redlinesChecked).toBe(1)
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('转码等不到 → failed，如实写原因；没建任何东西，没有 orphans', async () => {
    mWait.mockResolvedValue({ ok: false, reason: 'timeout', error: '等了 25 秒，视频还在转码（v2）—— 广告没建，稍后重试' })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('广告没建')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].orphans).toBeUndefined()
  })

  it('建失败 → failed，orphans 带进账本', async () => {
    mPublish.mockResolvedValue({ ok: false, step: 'creative', error: 'bad', orphans: ['未确认是否已建成：广告「x」'] })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('failed')
    expect(inserted[0].orphans).toEqual(['未确认是否已建成：广告「x」'])
  })

  it('回读发现广告组是 ACTIVE → blocked，并立刻补暂停，结果入账', async () => {
    messengerReadback({ adSet: { status: 'ACTIVE' } })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('not_paused')
    expect(mPause).toHaveBeenCalledWith(
      { campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1'], adIds: ['ad1', 'ad2'], orphans: [], ok: true },
      'tok',
      // 补暂停也有期限：从请求开始算 92 秒
      { deadlineAt: T0 + 92_000, now: expect.any(Function) },
    )
    expect(inserted[0].autoPause).toEqual({ ok: true, failed: [] })
    expect(inserted[0].readback).toContain('补暂停')
  })

  it('补暂停也失败 → 读报告的人能看到 🔴 和失败的 id', async () => {
    messengerReadback({ ads: [{ adId: 'ad1', adName: 'x', status: 'ACTIVE', texts: ['hi'] }, { adId: 'ad2', adName: 'y', status: 'PAUSED', texts: ['hi'] }] })
    mPause.mockResolvedValue({ ok: false, failed: ['ad1：HTTP 400'] })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(inserted[0].autoPause).toEqual({ ok: false, failed: ['ad1：HTTP 400'] })
    expect(inserted[0].readback).toContain('🔴')
    expect(inserted[0].readback).toContain('ad1：HTTP 400')
  })

  it('系列状态读不到(null) → blocked（读不到 ≠ 暂停着）', async () => {
    mCampaignStatus.mockResolvedValue(null)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('not_paused')
  })

  it('目标 / 落点跟声明的不一样 → blocked', async () => {
    messengerReadback({ adSet: { optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE' } })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('messaging_adset_mismatch')
  })

  it('回读到的广告条数不对(含 0 条) → blocked，不放行', async () => {
    messengerReadback({ ads: [] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('ad_count_mismatch')
  })

  it('Meta 自动加的问候语命中红线 → blocked', async () => {
    messengerReadback({ ads: [
      { adId: 'ad1', adName: 'a', status: 'PAUSED', texts: ['We were founded in 1900'] },
      { adId: 'ad2', adName: 'b', status: 'PAUSED', texts: ['ok'] },
    ] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb, { brandRedlines: ['founded in 1900'] }))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('brand_redline_in_readback')
  })

  it('建完发现整次请求已经用掉太多时间 → 不回读，blocked（查不出来 ≠ 没问题），但 id 留着', async () => {
    const now = vi.fn().mockReturnValueOnce(T0).mockReturnValue(T0 + 80_000)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb, { now }))
    expect(r.status).toBe('blocked')
    expect(r.error).toContain('没来得及回读')
    expect(mAdSet).not.toHaveBeenCalled()
    expect(inserted[0].adSetId).toBe('as1')
  })

  it('闸门原有的多语言 blocker 对私信类型照样生效（复用，不是重写）', async () => {
    messengerReadback({ ads: [
      { adId: 'ad1', adName: 'EN', status: 'PAUSED', texts: ['Join our Christmas tour'] },
      { adId: 'ad2', adName: 'ZH', status: 'PAUSED', texts: ['圣诞节新西兰双岛游，欢迎私信咨询'] },
    ] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MSG, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('mixed_script_messaging_adset')
  })
})

describe('createDraftForApproval — 请求体形状不对时不抛 500、要落账', () => {
  const MALFORMED = [[null], [5], [{ name: 'A', primaryText: 5, headline: 'h' }]]

  it('creatives 里有 null / 数字 / 非字符串 → failed 并落账，什么都不建（私信和留资都一样）', async () => {
    for (const kind of ['messenger_conversation', 'lead_form'] as const) {
      for (const creatives of MALFORMED) {
        mPublish.mockClear(); mWait.mockClear()
        const { sb, inserted } = fakeSupabase()
        const d = { ...(kind === 'lead_form' ? DRAFT : MSG), creatives } as unknown as AdDraft
        const r = await createDraftForApproval(d, deps(sb))
        expect(r.status, `${kind} ${JSON.stringify(creatives)}`).toBe('failed')
        expect(inserted).toHaveLength(1)
        expect(mPublish).not.toHaveBeenCalled()
        expect(mWait).not.toHaveBeenCalled()
      }
    }
  })

  it('creatives 不是数组 / kind 是陌生值 → 同样 failed 落账，不抛', async () => {
    for (const patch of [{ creatives: undefined }, { kind: 'weird' }]) {
      const { sb, inserted } = fakeSupabase()
      const r = await createDraftForApproval({ ...MSG, ...patch } as unknown as AdDraft, deps(sb))
      expect(r.status).toBe('failed')
      expect(inserted).toHaveLength(1)
    }
  })
})

describe('createDraftForApproval — 伙伴主页先对上客户配置，再去建', () => {
  const partner = { ...DRAFT, kind: 'partner_page' as const, pageId: '11111', partnerIdentity: 'own' as const }

  it('读不到主页配置就不建，也不调用发布器', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(partner, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('主页配置')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted).toHaveLength(1)
  })

  it('确认卡上的身份和现在的配置不一致，就不建', async () => {
    const { sb } = fakeSupabase(undefined, {
      clientRow: { facebook_page_id: '11111', leads_config: { ads_partner_page: { identity: 'own' } } },
    })
    const r = await createDraftForApproval(
      { ...partner, pageId: '22222', partnerIdentity: 'partner' },
      deps(sb),
    )
    expect(r.status).toBe('failed')
    expect(r.error).toContain('不一致')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('身份仍是客户自己的主页时，按暂停草稿去建', async () => {
    mPublish.mockResolvedValue(OK_PUBLISH)
    const { sb } = fakeSupabase(undefined, {
      clientRow: { facebook_page_id: '11111', leads_config: {} },
    })
    const r = await createDraftForApproval(partner, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish.mock.calls[0]?.[0]).toMatchObject({ kind: 'partner_page', pageId: '11111', partnerIdentity: 'own' })
  })
})

describe('createDraftForApproval — 其它类型的行为不变', () => {
  it('留资草案：不等转码、不查期望、不给预算参数、不补暂停', async () => {
    mPublish.mockResolvedValue(OK_PUBLISH)
    mAdSet.mockResolvedValue({
      id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      targeting: { geo_locations: { countries: ['NZ'] } },
    })
    mCreatives.mockResolvedValue([{ adId: 'ad1', adName: 'EN', texts: ['Brand new four bedroom home in Rothesay Bay'] }])
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, { supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
    expect(r.status).toBe('awaiting_approval')
    expect(mWait).not.toHaveBeenCalled()
    expect(mCampaignStatus).not.toHaveBeenCalled()
    expect(mPause).not.toHaveBeenCalled()
    expect(mPublish.mock.calls[0][3]).toBeUndefined()
  })
})

describe('approveDraft — 私信广告现在不能用「开」按钮打开', () => {
  const base = { status: 'awaiting_approval' as const, summary: 's', campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'] }

  it('私信类型即使状态是等待批准 → 拒，零 Meta 调用，账本不改', async () => {
    const { sb, updated } = fakeSupabase({ ...base, draft: MSG })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('私信')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('账本里 kind 陌生 / 缺失 / draft 缺失的旧记录 → 白名单一律拒', async () => {
    for (const draft of [{ ...DRAFT, kind: 'weird' }, { ...DRAFT, kind: undefined }, undefined]) {
      mActivate.mockClear()
      const { sb, updated } = fakeSupabase({ ...base, draft } as unknown as DraftRecord)
      const r = await approveDraft('act1', sb, 'tok', PM)
      expect(r.ok, JSON.stringify(draft?.kind)).toBe(false)
      expect(mActivate).not.toHaveBeenCalled()
      expect(updated).toHaveLength(0)
    }
  })

  it('原来的两种类型照样能开', async () => {
    mActivate.mockResolvedValue({ ok: true })
    for (const kind of ['lead_form', 'video_thruplay'] as const) {
      const { sb } = fakeSupabase({ ...base, draft: { ...DRAFT, kind } })
      expect((await approveDraft('act1', sb, 'tok', PM)).ok, kind).toBe(true)
    }
  })

  it('短视频留资不从旧开按钮开，零 Meta 调用', async () => {
    const { sb, updated } = fakeSupabase({ ...base, draft: { ...DRAFT, kind: 'reels_lead' } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('开投确认卡')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('短视频留资从开投确认卡可以走到打开', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase({ ...base, draft: { ...DRAFT, kind: 'reels_lead' } })
    const card = {
      actorUserId: 'u-pm',
      actorEmail: 'pm@magiclab.test',
      basis: 'go_live_card' as const,
      cardRunId: '11111111-1111-4111-8111-111111111111',
    }
    expect((await approveDraft('act1', sb, 'tok', card, 'go-live-card')).ok).toBe(true)
    expect(mActivate).toHaveBeenCalledTimes(1)
  })

  it('伙伴主页不从旧开按钮开，也不去对计划上限', async () => {
    const { sb, updated } = fakeSupabase({ ...base, draft: { ...DRAFT, kind: 'partner_page', partnerIdentity: 'own' } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('开投确认卡')
    expect(mActivate).not.toHaveBeenCalled()
    expect(launch.bindDraftLaunch).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('伙伴主页从开投确认卡打开时，先对已批准计划的每天总上限', async () => {
    const card = {
      actorUserId: 'u-pm',
      actorEmail: 'pm@magiclab.test',
      basis: 'go_live_card' as const,
      cardRunId: '11111111-1111-4111-8111-111111111111',
    }
    launch.bindDraftLaunch.mockResolvedValueOnce({ ok: false, reason: '这位客户现在没有已批准的广告计划，没有开。' })
    const blocked = fakeSupabase({ ...base, draft: { ...DRAFT, kind: 'partner_page', partnerIdentity: 'own' } })
    const refused = await approveDraft('act1', blocked.sb, 'tok', card, 'go-live-card')
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error).toContain('已批准的广告计划')
    expect(mActivate).not.toHaveBeenCalled()

    mActivate.mockResolvedValue({ ok: true })
    launch.bindDraftLaunch.mockResolvedValue({ ok: true, planId: 'plan-1' })
    const { sb } = fakeSupabase({ ...base, draft: { ...DRAFT, kind: 'partner_page', partnerIdentity: 'own' } })
    expect((await approveDraft('act1', sb, 'tok', card, 'go-live-card')).ok).toBe(true)
    expect(launch.bindDraftLaunch).toHaveBeenCalled()
    expect(mActivate).toHaveBeenCalledTimes(1)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 自定义受众（刀②）—— 建之前先查名单，回读再确认真的挂上了
// ─────────────────────────────────────────────────────────────────────────────

describe('createDraftForApproval — 自定义受众（刀②）', () => {
  const AUD_DRAFT: AdDraft = { ...DRAFT, audienceIds: ['1111111'], excludedAudienceIds: ['2222222'] }
  const deps = (sb: SupabaseClient) => ({ supabase: sb, adAccountId: 'act_1', accessToken: 'tok' })
  const row = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    name: id === '1111111' ? 'Site visitors' : 'Past leads',
    subtype: 'CUSTOM',
    approximate_count_lower_bound: 1000,
    operation_status: { code: 200 },
    delivery_status: { code: 200 },
    ...over,
  })
  const ACCOUNT = [row('1111111'), row('2222222')]
  const ok = (rows: object[]) => ({ rows, complete: true as const, error: null })

  /** 回读里名单真的挂上了 —— 闸门该放行。 */
  const ATTACHED_ADSET = {
    id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
    targeting: {
      geo_locations: { countries: ['NZ'] },
      custom_audiences: [{ id: '1111111' }],
      excluded_custom_audiences: [{ id: '2222222' }],
      targeting_relaxation_types: { custom_audience: 0, lookalike: 0 },
      targeting_automation: { advantage_audience: 0 },
    },
  }

  beforeEach(() => {
    mAdSet.mockResolvedValue(ATTACHED_ADSET)
    // 默认：列表里没有的受众，按 id 直读也读不到（失败关闭）
    mAudienceById.mockReset()
    mAudienceById.mockResolvedValue({
      rows: [], complete: false, error: { status: 404, code: 100, message: 'not found' },
    } as Awaited<ReturnType<typeof fetchCustomAudienceById>>)
  })

  it('🔴 账户列表边漏掉的受众（实测相似受众会漏）：按 id 直读且所属账户对得上 → 算本账户的，放行', async () => {
    mAudiences.mockResolvedValue(ok([row('2222222')]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    mAudienceById.mockResolvedValue({
      rows: [row('1111111', { account_id: '1' })], complete: true, error: null,
    } as unknown as Awaited<ReturnType<typeof fetchCustomAudienceById>>)
    mPublish.mockResolvedValue(MSG_PUBLISH)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(mAudienceById).toHaveBeenCalledTimes(1)
    expect(mAudienceById.mock.calls[0][0]).toBe('1111111')
    expect(r.status).not.toBe('failed')
  })

  it('🔴 按 id 直读到了，但所属账户是别的账户 → 仍然拒建', async () => {
    mAudiences.mockResolvedValue(ok([row('2222222')]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    mAudienceById.mockResolvedValue({
      rows: [row('1111111', { account_id: '999' })], complete: true, error: null,
    } as unknown as Awaited<ReturnType<typeof fetchCustomAudienceById>>)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('不属于这个广告账户')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('没给名单 → 根本不查 Meta，账本记 null', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mAudiences).not.toHaveBeenCalled()
    expect(inserted[0].audiencesChecked).toBeNull()
  })

  it('名单读不出来（Meta 报错、一条都没拿到）→ failed，不建', async () => {
    mAudiences.mockResolvedValue({
      rows: [], complete: false,
      error: { status: 400, code: 190, message: 'Invalid OAuth access token' },
    } as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('Meta 拒绝或出错')
    expect(r.error).toContain('400')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(typeof inserted[0].audiencesChecked?.reason).toBe('string')
    expect(inserted[0].audiencesChecked?.reason?.length).toBeGreaterThan(0)
  })

  it('名单只读到一半（有错又有行）→ failed，说「读不全」', async () => {
    mAudiences.mockResolvedValue({
      rows: [row('1111111')], complete: false,
      error: { status: 0, code: null, message: 'hit 25-page cap' },
    } as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('读不全')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('行格式读不懂 → failed，不猜', async () => {
    mAudiences.mockResolvedValue({
      rows: [{ name: 'no id' }], complete: true, error: null,
    } as unknown as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('格式读不懂')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('排除的名单不属于这个账户 → failed，并把查到的名单记下来', async () => {
    mAudiences.mockResolvedValue(ok([row('1111111')]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('不属于这个广告账户')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
    expect(inserted[0].audiencesChecked?.listed).toEqual([
      { id: '1111111', name: 'Site visitors' },
    ])
  })

  it('包含的名单不属于这个账户 → failed', async () => {
    mAudiences.mockResolvedValue(ok([row('2222222')]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('不属于这个广告账户')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('包含的名单还没准备好（operation 400）→ failed', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111', { operation_status: { code: 400 } }), row('2222222'),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('还没准备好')
    expect(r.error).toContain('400')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('包含的名单投放状态 400（operation 正常）→ failed', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111', { delivery_status: { code: 400 } }), row('2222222'),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('投放状态')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('包含的名单不足 100 人 → failed；正好 100 人 → 放行', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111', { approximate_count_lower_bound: 99 }), row('2222222'),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('不足 100 人')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()

    mAudiences.mockResolvedValue(ok([
      row('1111111', { approximate_count_lower_bound: 100 }), row('2222222'),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const second = fakeSupabase()
    const r2 = await createDraftForApproval(AUD_DRAFT, deps(second.sb))
    expect(r2.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })

  it('包含的名单人数 0 / -1（Meta 说「没报」）→ 不拦，账本记 null', async () => {
    for (const count of [0, -1]) {
      mPublish.mockClear()
      mAudiences.mockResolvedValue(ok([
        row('1111111', { approximate_count_lower_bound: count }), row('2222222'),
      ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
      const { sb, inserted } = fakeSupabase()
      const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
      expect(r.status, String(count)).toBe('awaiting_approval')
      expect(mPublish).toHaveBeenCalledTimes(1)
      expect(inserted[0].audiencesChecked?.included[0].countLowerBound).toBeNull()
    }
  })

  it('包含的名单状态和人数全读不到 → 不拦（Meta 兜底）', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111', {
        operation_status: undefined,
        delivery_status: undefined,
        approximate_count_lower_bound: undefined,
      }),
      row('2222222'),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })

  it('排除的名单还没准备好（operation 400）→ failed，不建', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111'), row('2222222', { operation_status: { code: 400 } }),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('排除名单')
    expect(r.error).toContain('老客人')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('排除的名单投放状态 400 → failed', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111'), row('2222222', { delivery_status: { code: 400 } }),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('排除的名单三项全读不到 → failed（排除名单读不到就不敢投）', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111'),
      row('2222222', {
        operation_status: undefined,
        delivery_status: undefined,
        approximate_count_lower_bound: undefined,
      }),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('读不到排除名单')
    expect(mPublish).not.toHaveBeenCalled()
    expect(inserted[0].status).toBe('failed')
    expect(inserted[0].audiencesChecked?.outcome).toBe('failed')
    expect(inserted[0].audiencesChecked?.reason).toBeTruthy()
  })

  it('排除的名单人数 0（状态正常）→ 放行（0 是「没报」不是「没人」）', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111'), row('2222222', { approximate_count_lower_bound: 0 }),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })

  it('排除的名单只有 5 个人（状态正常）→ 放行', async () => {
    mAudiences.mockResolvedValue(ok([
      row('1111111'), row('2222222', { approximate_count_lower_bound: 5 }),
    ]) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
  })

  it('一切正常 → 等人点头，账本记下查到的名单事实', async () => {
    mAudiences.mockResolvedValue(ok(ACCOUNT) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
    expect(inserted[0].audiencesChecked).toEqual({
      outcome: 'passed',
      reason: null,
      included: [
        { id: '1111111', name: 'Site visitors', operationStatusCode: 200, deliveryStatusCode: 200, countLowerBound: 1000 },
      ],
      excluded: [
        { id: '2222222', name: 'Past leads', operationStatusCode: 200, deliveryStatusCode: 200, countLowerBound: 1000 },
      ],
    })
  })

  it('回读里没撞坑也要把受众摘要摊给人看', async () => {
    mAudiences.mockResolvedValue(ok(ACCOUNT) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.readback).toContain('受众：包含「Site visitors」约 1000 人（状态 200）；排除「Past leads」约 1000 人（状态 200）')
    expect(r.readback).toContain('没撞上已知的坑')
  })

  it('回读里包含的名单没挂上 → blocked', async () => {
    mAudiences.mockResolvedValue(ok(ACCOUNT) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    mAdSet.mockResolvedValue({
      ...ATTACHED_ADSET,
      targeting: {
        ...ATTACHED_ADSET.targeting,
        custom_audiences: [],
      },
    })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('audience_not_attached')
  })

  it('回读里排除的名单没挂上 → blocked，且是 blocker 级', async () => {
    mAudiences.mockResolvedValue(ok(ACCOUNT) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    mAdSet.mockResolvedValue({
      ...ATTACHED_ADSET,
      targeting: {
        ...ATTACHED_ADSET.targeting,
        excluded_custom_audiences: [],
      },
    })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(AUD_DRAFT, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('excluded_audience_not_attached')
    expect(inserted[0].status).toBe('blocked')
    expect(r.findings.some((f) => f.severity === 'blocker')).toBe(true)
  })

  it('只给排除名单：不硬说成重定向，但排除没挂上照样拦', async () => {
    mAudiences.mockResolvedValue(ok(ACCOUNT) as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const onlyExcluded: AdDraft = { ...DRAFT, excludedAudienceIds: ['2222222'] }

    const attached = fakeSupabase()
    const r1 = await createDraftForApproval(onlyExcluded, deps(attached.sb))
    expect(r1.status).toBe('awaiting_approval')
    expect(r1.findings.map((f) => f.code)).not.toContain('retargeting_without_audience')

    mAdSet.mockResolvedValue({
      ...ATTACHED_ADSET,
      targeting: {
        ...ATTACHED_ADSET.targeting,
        custom_audiences: [],
        excluded_custom_audiences: [],
      },
    })
    const detached = fakeSupabase()
    const r2 = await createDraftForApproval(onlyExcluded, deps(detached.sb))
    expect(r2.status).toBe('blocked')
    expect(r2.findings.map((f) => f.code)).toContain('excluded_audience_not_attached')
  })
})

describe('renderAudienceSummary', () => {
  it('没有受众事实 → 空串', () => {
    expect(renderAudienceSummary(null)).toBe('')
    expect(renderAudienceSummary({ outcome: 'passed', reason: null, included: [], excluded: [] })).toBe('')
  })

  it('名字缺失 → 用 id 顶上', () => {
    const s = renderAudienceSummary({
      outcome: 'passed',
      reason: null,
      included: [{ id: '9', name: null, operationStatusCode: 200, deliveryStatusCode: 200, countLowerBound: 50 }],
      excluded: [],
    })
    expect(s).toBe('受众：包含「9」约 50 人（状态 200）')
  })

  it('人数和状态都读不到 → 如实说读不到', () => {
    const s = renderAudienceSummary({
      outcome: 'passed',
      reason: null,
      included: [],
      excluded: [{ id: '8', name: 'X', operationStatusCode: null, deliveryStatusCode: null, countLowerBound: null }],
    })
    expect(s).toBe('受众：排除「X」人数读不到（状态读不到）')
  })
})

describe('approveDraft — 开之前复核受众还在', () => {
  const AUD_READY: DraftRecord = {
    status: 'awaiting_approval',
    draft: { ...DRAFT, audienceIds: ['1111111'], excludedAudienceIds: ['2222222'] },
    summary: 's',
    campaignId: 'camp1',
    adSetId: 'as1',
    adIds: ['ad1'],
  }

  const ATTACHED = {
    id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
    targeting: {
      geo_locations: { countries: ['NZ'] },
      custom_audiences: [{ id: '1111111' }],
      excluded_custom_audiences: [{ id: '2222222' }],
      targeting_relaxation_types: { custom_audience: 0, lookalike: 0 },
      targeting_automation: { advantage_audience: 0 },
    },
  }

  it('回读不到广告组 → 不开，退回等待批准并写明原因', async () => {
    mAdSet.mockResolvedValue(null)
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('没法确认受众还挂着')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('awaiting_approval')
    expect(updated.at(-1)?.error).toContain('读不到广告组')
  })

  it('排除的名单在回读里不见了 → 不开，状态改 blocked', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, excluded_custom_audiences: [] },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toContain('没排除上')
      expect(r.error).toContain('2222222')
    }
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
    expect(updated.at(-1)?.error).toBeTruthy()
  })

  it('包含的名单在回读里不见了 → 不开', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, custom_audiences: [] },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toContain('没有挂上')
      expect(r.error).toContain('1111111')
    }
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('名单还在但「允许投给名单外」被打开 → 不开，状态改 blocked', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, targeting_relaxation_types: { custom_audience: 1, lookalike: 0 } },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('名单以外')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('名单还在但优势受众被打开 → 不开，状态改 blocked', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, targeting_automation: { advantage_audience: 1 } },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('优势受众')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('只排除不包含 + 优势受众开着 → 不开（设置中途漂移，保守拦下），状态改 blocked', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, custom_audiences: [], targeting_automation: { advantage_audience: 1 } },
    })
    const { sb, updated } = fakeSupabase({ ...AUD_READY, draft: { ...DRAFT, excludedAudienceIds: ['2222222'] } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('优势受众')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('名单还在但「允许投给名单外」读不到（字段缺失）→ 不开，状态改 blocked（读不到≠安全）', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, targeting_relaxation_types: undefined },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('名单还在但优势受众读不到（targeting_automation 缺失）→ 不开', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, targeting_automation: undefined },
    })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('只排除不包含 + 优势受众读不到 → 不开', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, custom_audiences: [], targeting_relaxation_types: undefined, targeting_automation: undefined },
    })
    const { sb, updated } = fakeSupabase({ ...AUD_READY, draft: { ...DRAFT, excludedAudienceIds: ['2222222'] } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated.at(-1)?.status).toBe('blocked')
  })

  it('只排除不包含 + 设置干净 → 照开（不因没有包含名单误拦）', async () => {
    mAdSet.mockResolvedValue({
      ...ATTACHED,
      targeting: { ...ATTACHED.targeting, custom_audiences: [], targeting_relaxation_types: undefined },
    })
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase({ ...AUD_READY, draft: { ...DRAFT, excludedAudienceIds: ['2222222'] } })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
  })

  it('名单都还挂着 → 正常开，只回读一次', async () => {
    mAdSet.mockResolvedValue(ATTACHED)
    mActivate.mockResolvedValue({ ok: true })
    const { sb, updated } = fakeSupabase(AUD_READY)
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
    expect(updated.at(-1)?.status).toBe('active')
    expect(mAdSet).toHaveBeenCalledTimes(1)
    expect(mActivate).toHaveBeenCalledTimes(1)
  })

  it('挂已有系列的草案开投时不把那个系列一起打开', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase({
      status: 'awaiting_approval',
      draft: { ...DRAFT, existingCampaignId: '900001' },
      summary: 's',
      campaignId: '900001',
      adSetId: 'as1',
      adIds: ['ad1'],
    })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
    expect(mActivate).toHaveBeenCalledWith(
      { campaignId: '900001', adSetId: 'as1', adIds: ['ad1'] },
      'tok',
      { skipIds: ['900001'] },
    )
  })

  it('草案没带名单 → 不多查一次，照常开', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase({
      status: 'awaiting_approval', draft: DRAFT, summary: 's',
      campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'],
    })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(true)
    expect(mAdSet).not.toHaveBeenCalled()
    expect(mActivate).toHaveBeenCalledTimes(1)
  })
})

describe('createDraftForApproval — 已有系列', () => {
  it('新组回读不是暂停 → 拦住，补暂停时带着「别关原系列」', async () => {
    mPublish.mockResolvedValue({
      ok: true, campaignId: '900001', adSetId: 'as1', adIds: ['ad1'], orphans: [], reusedCampaign: true,
    })
    mAdSet.mockResolvedValue({
      id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'ACTIVE', campaign_id: '900001',
      targeting: { geo_locations: { countries: ['NZ'] } },
    })
    mPause.mockResolvedValue({ ok: true, failed: [] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval({ ...DRAFT, existingCampaignId: '900001' }, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('not_paused')
    expect(mPause).toHaveBeenCalledWith(
      expect.objectContaining({ campaignId: '900001', reusedCampaign: true }),
      'tok',
      expect.objectContaining({ deadlineAt: T0 + 92_000 }),
    )
  })

  it('新组挂错系列 → 拦住，不去补暂停原系列', async () => {
    mPublish.mockResolvedValue({
      ok: true, campaignId: '900001', adSetId: 'as1', adIds: ['ad1'], orphans: [], reusedCampaign: true,
    })
    mAdSet.mockResolvedValue({
      id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'PAUSED', campaign_id: '800001',
      targeting: { geo_locations: { countries: ['NZ'] } },
    })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval({ ...DRAFT, existingCampaignId: '900001' }, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('attached_to_wrong_campaign')
    expect(mPause).not.toHaveBeenCalled()
  })

  it('已有广告组里的新广告不是暂停 → 拦住，补暂停不关原组和原系列', async () => {
    mPublish.mockResolvedValue({
      ok: true, campaignId: '900001', adSetId: '800001', adIds: ['ad9'], orphans: [],
      reusedCampaign: true, reusedAdSet: true,
    })
    mAdSet.mockResolvedValue({
      id: '800001', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'ACTIVE', campaign_id: '900001',
      targeting: { geo_locations: { countries: ['NZ'] } },
    })
    mCreatives.mockResolvedValue([
      { adId: 'ad-old', adName: 'old', status: 'ACTIVE', texts: ['old line'] },
      { adId: 'ad9', adName: 'new', status: 'ACTIVE', texts: ['Brand new four bedroom home in Rothesay Bay'] },
    ])
    mPause.mockResolvedValue({ ok: true, failed: [] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval({ ...DRAFT, existingAdSetId: '800001' }, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('not_paused')
    expect(mPause).toHaveBeenCalledWith(
      expect.objectContaining({ adSetId: '800001', reusedAdSet: true }),
      'tok',
      expect.any(Object),
    )
  })

  it('已有广告组仍开着、新广告是暂停 → 可以进审批，不去关原组', async () => {
    mPublish.mockResolvedValue({
      ok: true, campaignId: '900001', adSetId: '800001', adIds: ['ad9'], orphans: [],
      reusedCampaign: true, reusedAdSet: true,
    })
    mAdSet.mockResolvedValue({
      id: '800001', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'ACTIVE', campaign_id: '900001',
      targeting: { geo_locations: { countries: ['NZ'] } },
    })
    mCreatives.mockResolvedValue([
      { adId: 'ad-old', adName: 'old', status: 'ACTIVE', texts: ['old line'] },
      { adId: 'ad9', adName: 'new', status: 'PAUSED', texts: ['Brand new four bedroom home in Rothesay Bay'] },
    ])
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval({ ...DRAFT, existingAdSetId: '800001' }, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPause).not.toHaveBeenCalled()
    expect(inserted[0].adIds).toEqual(['ad9'])
    expect(inserted[0].draft.existingAdSetId).toBe('800001')
    expect(inserted[0].draft.inheritedSpend).toEqual({ dailyBudget: 100, durationDays: null })
    expect(inserted[0].summary).toContain('没有结束日')
    expect(inserted[0].summary).not.toContain('跑 7')
    expect(mPublish.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      inheritedSpend: { dailyBudget: 100, durationDays: null },
      existingAdSetId: '800001',
    }))
  })

  it('复用只投 Instagram 的看完视频广告组时，按原计划版位检查，不要求两个平台', async () => {
    mWait.mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof waitForVideoReady>>)
    mPublish.mockResolvedValue({
      ok: true, campaignId: '900001', adSetId: '800001', adIds: ['ad9'], orphans: [],
      reusedCampaign: true, reusedAdSet: true,
    })
    mAdSet.mockResolvedValue({
      id: '800001', name: 'North Shore', optimization_goal: 'THRUPLAY', destination_type: 'ON_AD',
      status: 'ACTIVE', campaign_id: '900001',
      targeting: { geo_locations: { countries: ['NZ'] }, publisher_platforms: ['instagram'] },
    })
    mCreatives.mockResolvedValue([
      { adId: 'ad9', adName: 'new', status: 'PAUSED', texts: ['Watch the route'] },
    ])
    const video = {
      kind: 'video_thruplay' as const,
      clientId: 'c1',
      campaignName: 'Kiteroa 留资',
      adSetName: 'North Shore',
      dailyBudget: 30,
      durationDays: 7,
      geoCountries: ['NZ'],
      pageId: 'p1',
      linkUrl: 'https://example.co.nz',
      existingAdSetId: '800001',
      creatives: [{
        name: 'V', primaryText: 'Watch the route', headline: 'Play', videoId: 'v1', thumbnailImageHash: 'th1',
      }],
    }
    const instagramPlan = {
      created_at: '2026-11-01T00:00:00.000Z',
      payload: { adSetId: '800001', draft: { placements: ['instagram'] } },
    }
    const planned = fakeSupabase(undefined, { planRows: [instagramPlan] })
    const ok = await createDraftForApproval(video, deps(planned.sb))
    expect(ok.status).toBe('awaiting_approval')
    expect(ok.findings.map((f) => f.code)).not.toContain('playback_placement_not_locked')
    expect(mPublish.mock.calls.at(-1)?.[0].placements).toBeUndefined()

    const bare = fakeSupabase()
    const noPlan = await createDraftForApproval(video, deps(bare.sb))
    expect(noPlan.findings.map((f) => f.code)).not.toContain('playback_placement_not_locked')

    const drifted = fakeSupabase(undefined, {
      planRows: [{
        created_at: '2026-11-01T00:00:00.000Z',
        payload: { adSetId: '800001', draft: { placements: ['facebook', 'instagram'] } },
      }],
    })
    const blocked = await createDraftForApproval(video, deps(drifted.sb))
    expect(blocked.status).toBe('blocked')
    expect(blocked.findings.map((f) => f.code)).toContain('placement_not_as_planned')
    expect(blocked.findings.map((f) => f.code)).not.toContain('playback_placement_not_locked')
  })
})

describe('计划版位从草稿带到回读', () => {
  it('回读和计划一致 → 可以进审批；多出来的平台 → 拦住', async () => {
    const { sb } = fakeSupabase()
    mAdSet.mockResolvedValue({
      id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'PAUSED', campaign_id: 'camp1',
      targeting: { geo_locations: { countries: ['NZ'] }, publisher_platforms: ['instagram'] },
    })
    const ok = await createDraftForApproval({ ...DRAFT, placements: ['instagram'] }, deps(sb))
    expect(ok.status).toBe('awaiting_approval')

    mAdSet.mockResolvedValue({
      id: 'as1', name: 'North Shore', optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
      status: 'PAUSED', campaign_id: 'camp1',
      targeting: { geo_locations: { countries: ['NZ'] }, publisher_platforms: ['facebook', 'instagram'] },
    })
    const extra = await createDraftForApproval({ ...DRAFT, placements: ['instagram'] }, deps(sb))
    expect(extra.status).toBe('blocked')
    expect(extra.findings.map((f) => f.code)).toContain('placement_not_as_planned')
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 多个广告组（老曹拆组实验的臂 2：1 个系列 + 3 个组，日预算 9.5 / 10 / 10.5）
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
const MULTI_CREATIVE = { name: 'EN', primaryText: 'Shanghai & Beyond', headline: 'Sign up', imageHash: 'h1' }
function multiSet(name: string, dailyBudget: number, over: Partial<AdDraft['adSets'] extends (infer T)[] | undefined ? T : never> = {}) {
  return { name, dailyBudget, geoCountries: ['NZ'], ageMin: 35, ageMax: 65, creatives: [{ ...MULTI_CREATIVE, name: `${name} 广告` }], ...over }
}
const MULTI: AdDraft = {
  kind: 'lead_form', clientId: 'c1', campaignName: '实验臂2', adSetName: '', dailyBudget: 30, durationDays: 14,
  geoCountries: [], pageId: 'p1', leadFormId: 'f1', creatives: [], budgetMode: 'ad_set',
  campaignSpendCapMinor: 42000,
  adSets: [multiSet('组b', 9.5), multiSet('组c', 10), multiSet('组d', 10.5)],
}
const MULTI_PUBLISH = {
  ok: true as const, campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1', 'as2', 'as3'],
  adIds: ['ad1', 'ad2', 'ad3'], orphans: [],
}
const SET_BUDGET: Record<string, string> = { as1: '950', as2: '1000', as3: '1050' }

/** 读回「全对」的样子；overrides 按组编号改坏。 */
function multiReadbackGood(over: Record<string, Partial<{ status: string; daily_budget: string }>> = {}) {
  mCampaignReadback.mockResolvedValue({ status: 'PAUSED', spendCap: '42000' })
  mAdSet.mockImplementation(async (id: string) => ({
    id, name: id, optimization_goal: 'LEAD_GENERATION', destination_type: 'ON_AD',
    status: 'PAUSED', daily_budget: SET_BUDGET[id], end_time: new Date(T0 + 14 * DAY_MS).toISOString(),
    targeting: { age_min: 35, age_max: 65, geo_locations: { countries: ['NZ'] } },
    ...(over[id] ?? {}),
  }))
  mCreatives.mockImplementation(async (id: string) => [
    { adId: `ad-${id}`, adName: `ad ${id}`, status: 'PAUSED', texts: ['Shanghai & Beyond'], leadFormId: 'f1' },
  ])
}

describe('createDraftForApproval — 多个广告组', () => {
  beforeEach(() => {
    mPublish.mockResolvedValue(MULTI_PUBLISH)
    mWait.mockResolvedValue({ ok: true })
    mPause.mockResolvedValue({ ok: true, failed: [] })
    multiReadbackGood()
  })

  it('全对 → 等批准；账本只记 adSetIds（不写 adSetId），每个组都读回过', async () => {
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mPublish).toHaveBeenCalledTimes(1)
    expect(mAdSet.mock.calls.map((c) => c[0]).sort()).toEqual(['as1', 'as2', 'as3'])
    expect(inserted[0].adSetIds).toEqual(['as1', 'as2', 'as3'])
    expect(inserted[0].adSetId).toBeUndefined()
    expect(inserted[0].adIds).toEqual(['ad1', 'ad2', 'ad3'])
  })

  it('某个组的预算读回不对 → 拦下（blocked），不进审批队列', async () => {
    multiReadbackGood({ as2: { daily_budget: '3000' } })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('adset_budget_mismatch')
    expect(inserted[0].status).toBe('blocked')
  })

  it('系列花费上限没落到 Meta → 拦下', async () => {
    mCampaignReadback.mockResolvedValue({ status: 'PAUSED', spendCap: '0' })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('spend_cap_mismatch')
  })

  it('某个组读回时不是暂停 → 拦下，并且补一刀暂停（全部组都在补暂停的名单里）', async () => {
    multiReadbackGood({ as3: { status: 'ACTIVE' } })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('blocked')
    expect(mPause).toHaveBeenCalledTimes(1)
    expect(mPause.mock.calls[0][0]).toMatchObject({ adSetIds: ['as1', 'as2', 'as3'] })
    expect(inserted[0].autoPause).toEqual({ ok: true, failed: [] })
  })

  it('某个组读不到 → 拦下（读不到 ≠ 没问题），账本照样记下建出来的编号', async () => {
    mAdSet.mockImplementation(async (id: string) => (id === 'as2' ? null : { id }))
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('blocked')
    expect(inserted[0].adSetIds).toEqual(['as1', 'as2', 'as3'])
  })

  it('最低日预算按「最低的那一个组」比：9.5 低于账户最低 → 不建', async () => {
    mMinBudget.mockResolvedValue({ minDailyBudgetMinor: 1000, currency: 'NZD' })
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval(MULTI, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('9.5')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('受众写在第 2 个组上也要查（只看根会漏）：读不到受众列表 → 不建', async () => {
    const withAudience: AdDraft = {
      ...MULTI,
      adSets: [
        multiSet('组b', 9.5),
        multiSet('组c', 10, {
          audienceIds: ['2222222'],
          expansion: { advantageAudience: false, customAudienceRelaxed: false, lookalikeRelaxed: false },
        }),
        multiSet('组d', 10.5),
      ],
    }
    mAudiences.mockResolvedValue({ rows: [], complete: false, error: 'boom' } as unknown as Awaited<ReturnType<typeof fetchCustomAudiences>>)
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval(withAudience, deps(sb))
    expect(r.status).toBe('failed')
    expect(mAudiences).toHaveBeenCalled()
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('客户禁用词出现在第 3 个组的文案里 → 不建（只看根的 creatives 会整个漏掉）', async () => {
    const bad: AdDraft = {
      ...MULTI,
      adSets: [
        multiSet('组b', 9.5),
        multiSet('组c', 10),
        multiSet('组d', 10.5, { creatives: [{ ...MULTI_CREATIVE, primaryText: 'We guarantee cheapest tours' }] }),
      ],
    }
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval(bad, deps(sb, { brandRedlines: ['cheapest'] }))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('cheapest')
    expect(mPublish).not.toHaveBeenCalled()
  })

  it('超过 5 个组 → 不建', async () => {
    const six: AdDraft = {
      ...MULTI, dailyBudget: 30,
      adSets: ['a', 'b', 'c', 'd', 'e', 'f'].map((n) => multiSet(`组${n}`, 5)),
    }
    const { sb } = fakeSupabase()
    mPublish.mockClear()
    const r = await createDraftForApproval(six, deps(sb))
    expect(r.status).toBe('failed')
    expect(r.error).toContain('5')
    expect(mPublish).not.toHaveBeenCalled()
  })
})

describe('approveDraft — 多个广告组的草案不能用「开」按钮', () => {
  it('账本里记了 adSetIds 的草案：拒开，不调用任何 Meta 开启请求，也不改账本状态', async () => {
    const rec: DraftRecord = {
      status: 'awaiting_approval', draft: MULTI, summary: 's',
      campaignId: 'camp1', adSetIds: ['as1', 'as2', 'as3'], adIds: ['ad1', 'ad2', 'ad3'],
    }
    const { sb, updated } = fakeSupabase(rec)
    mActivate.mockClear()
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('多个广告组')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })
})

describe('approveDraft — 锁定：多组草案无论账本里有没有 adSetId 都不能开', () => {
  it('账本同时有 adSetId 和多个 adSetIds（被人补过）→ 仍然拒开，不调用 Meta 开启', async () => {
    const rec: DraftRecord = {
      status: 'awaiting_approval', draft: MULTI, summary: 's',
      campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1', 'as2', 'as3'], adIds: ['ad1', 'ad2', 'ad3'],
    }
    const { sb, updated } = fakeSupabase(rec)
    mActivate.mockClear()
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('多个广告组')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('账本里草稿写了 3 个组、却只记了单个 adSetId、没记 adSetIds → 拒开，不发任何开启请求', async () => {
    const rec: DraftRecord = {
      status: 'awaiting_approval', draft: MULTI, summary: 's',
      campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'],
    }
    const { sb, updated } = fakeSupabase(rec)
    mActivate.mockClear()
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('多个广告组')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('旧记录 adSetIds 是空数组 → 按单组走，行为不变（会去开）', async () => {
    const rec: DraftRecord = {
      status: 'awaiting_approval', draft: DRAFT, summary: 's',
      campaignId: 'camp1', adSetId: 'as1', adSetIds: [], adIds: ['ad1'],
    }
    const { sb } = fakeSupabase(rec)
    mActivate.mockResolvedValue({ ok: true, failed: [] } as Awaited<ReturnType<typeof activatePublished>>)
    await approveDraft('act1', sb, 'tok', PM)
    expect(mActivate).toHaveBeenCalledTimes(1)
  })
})

describe('createDraftForApproval — 单组草稿带系列花费上限：也要读回核对', () => {
  const CAPPED: AdDraft = { ...DRAFT, campaignSpendCapMinor: 21000 } // 30 × 7 天 = 21000 分

  it('读回等于草稿写的数 → 照常等批准；确实去读了系列', async () => {
    mCampaignReadback.mockResolvedValue({ status: 'PAUSED', spendCap: '21000' })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(CAPPED, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mCampaignReadback).toHaveBeenCalledWith('camp1', 'tok')
  })

  it('读回的上限没落到 Meta（0）→ 拦下，blocker 是 spend_cap_mismatch', async () => {
    mCampaignReadback.mockResolvedValue({ status: 'PAUSED', spendCap: '0' })
    const { sb, inserted } = fakeSupabase()
    const r = await createDraftForApproval(CAPPED, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('spend_cap_mismatch')
    expect(inserted[0].status).toBe('blocked')
  })

  it('读不到系列（读不到 ≠ 没问题）→ 拦下', async () => {
    mCampaignReadback.mockResolvedValue(null)
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(CAPPED, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((f) => f.code)).toContain('spend_cap_mismatch')
  })

  it('草稿没写上限 → 不去读系列，行为和以前一样', async () => {
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(DRAFT, deps(sb))
    expect(r.status).toBe('awaiting_approval')
    expect(mCampaignReadback).not.toHaveBeenCalled()
  })
})

describe('createDraftForApproval — 时间预算按广告组数放宽，且总有顶', () => {
  function nSets(n: number): AdDraft {
    return {
      ...MULTI, dailyBudget: n * 5, campaignSpendCapMinor: undefined,
      adSets: Array.from({ length: n }, (_, i) => multiSet(`组${i}`, 5)),
    }
  }
  const budgets = async (draft: AdDraft) => {
    mPublish.mockResolvedValue(MULTI_PUBLISH)
    mPause.mockResolvedValue({ ok: true, failed: [] })
    multiReadbackGood()
    const { sb } = fakeSupabase()
    await createDraftForApproval(draft, deps(sb))
    return mPublish.mock.calls[mPublish.mock.calls.length - 1][3]
  }

  it('单组纯图片留资：和以前一样，不限时（不传时间预算）', async () => {
    expect(await budgets(DRAFT)).toBeUndefined()
  })

  it('多个组即使全是图片也要限时：1 个组 = 原来的 45 / 80 秒；2 个组多 15 秒；3 个组起多 25 秒（封顶）；5 个组不再多', async () => {
    expect(await budgets(nSets(1))).toMatchObject({ stopWritingAt: T0 + 45_000, giveUpRollbackAt: T0 + 80_000 })
    expect(await budgets(nSets(2))).toMatchObject({ stopWritingAt: T0 + 60_000, giveUpRollbackAt: T0 + 95_000 })
    expect(await budgets(nSets(3))).toMatchObject({ stopWritingAt: T0 + 70_000, giveUpRollbackAt: T0 + 105_000 })
    expect(await budgets(nSets(5))).toMatchObject({ stopWritingAt: T0 + 70_000, giveUpRollbackAt: T0 + 105_000 })
  })

  it('补暂停的截止点最坏是 117 秒，低于路由的 120 秒上限', async () => {
    mPublish.mockResolvedValue(MULTI_PUBLISH)
    mPause.mockResolvedValue({ ok: true, failed: [] })
    multiReadbackGood({ as3: { status: 'ACTIVE' } })
    const { sb } = fakeSupabase()
    await createDraftForApproval(nSets(3), deps(sb))
    expect(mPause.mock.calls[0][2]).toMatchObject({ deadlineAt: T0 + 117_000 })
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// 主页涨粉（page_likes）：只能从开投确认卡打开；建完回读核「全暂停 + 涨粉组 + 落在主页」（子牙、魏征复审 12-09）
// ─────────────────────────────────────────────────────────────────────────────

const PL: AdDraft = {
  kind: 'page_likes',
  clientId: 'c1',
  campaignName: 'Followers',
  adSetName: 'Followers NZ',
  dailyBudget: 30,
  durationDays: 7,
  geoCountries: ['NZ'],
  pageId: 'p1',
  placements: ['facebook'],
  creatives: [{ name: 'Kiwi', primaryText: 'Follow us for trip ideas', headline: 'Follow', videoId: 'v1', thumbnailImageHash: 'th1', language: 'en' }],
}

describe('approveDraft — 主页涨粉只能从开投确认卡打开', () => {
  const base = { status: 'awaiting_approval' as const, summary: 's', campaignId: 'camp1', adSetId: 'as1', adIds: ['ad1'] }
  const card = { actorUserId: 'u-pm', actorEmail: 'pm@magiclab.test', basis: 'go_live_card' as const, cardRunId: '11111111-1111-4111-8111-111111111111' }

  it('🔴 旧的「开」按钮 → 拒，零 Meta 调用，账本不改', async () => {
    const { sb, updated } = fakeSupabase({ ...base, draft: PL })
    const r = await approveDraft('act1', sb, 'tok', PM)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('开投确认卡')
    expect(mActivate).not.toHaveBeenCalled()
    expect(updated).toHaveLength(0)
  })

  it('开投确认卡 → 可以走到打开', async () => {
    mActivate.mockResolvedValue({ ok: true })
    const { sb } = fakeSupabase({ ...base, draft: PL })
    expect((await approveDraft('act1', sb, 'tok', card, 'go-live-card')).ok).toBe(true)
    expect(mActivate).toHaveBeenCalledTimes(1)
  })
})

describe('createDraftForApproval — 主页涨粉建完回读', () => {
  const plReadback = (over: { adSet?: object; ads?: object[] } = {}) => {
    mAdSet.mockResolvedValue({
      id: 'as1', name: 'Followers NZ', optimization_goal: 'PAGE_LIKES', destination_type: 'ON_PAGE',
      status: 'PAUSED', campaign_id: 'camp1',
      targeting: { geo_locations: { countries: ['NZ'] }, publisher_platforms: ['facebook'] },
      ...over.adSet,
    })
    mCreatives.mockResolvedValue((over.ads ?? [{ adId: 'ad1', adName: 'Kiwi', status: 'PAUSED', texts: ['Follow us for trip ideas'] }]) as never)
  }
  beforeEach(() => {
    mPublish.mockResolvedValue({ ok: true, campaignId: 'camp1', adSetId: 'as1', adSetIds: ['as1'], adIds: ['ad1'], orphans: [] })
    mWait.mockResolvedValue({ ok: true } as Awaited<ReturnType<typeof waitForVideoReady>>)
    mCampaignStatus.mockResolvedValue('PAUSED')
    mPause.mockResolvedValue({ ok: true, failed: [] })
    plReadback()
  })

  it('全暂停、是涨粉组、落在主页、只投 Facebook → 等人点头；系列状态也读了', async () => {
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(PL, deps(sb))
    expect(r.status, JSON.stringify(r.findings)).toBe('awaiting_approval')
    expect(mCampaignStatus).toHaveBeenCalledTimes(1)
    expect(mPause).not.toHaveBeenCalled()
  })

  it('🔴 回读到的优化目标 / 落点不是涨粉 → 拦住，说清本该是主页涨粉广告', async () => {
    plReadback({ adSet: { optimization_goal: 'LINK_CLICKS', destination_type: 'WEBSITE' } })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(PL, deps(sb))
    expect(r.status).toBe('blocked')
    const f = r.findings.find((x) => x.code === 'messaging_adset_mismatch')
    expect(f?.message).toContain('本该是主页涨粉广告')
    expect(f?.message).not.toContain('私信')
  })

  it('🔴 回读到有一层不是暂停 → 拦住并补暂停', async () => {
    plReadback({ ads: [{ adId: 'ad1', adName: 'Kiwi', status: 'ACTIVE', texts: ['Follow us for trip ideas'] }] })
    const { sb } = fakeSupabase()
    const r = await createDraftForApproval(PL, deps(sb))
    expect(r.status).toBe('blocked')
    expect(r.findings.map((x) => x.code)).toContain('not_paused')
    expect(mPause).toHaveBeenCalledTimes(1)
  })
})
