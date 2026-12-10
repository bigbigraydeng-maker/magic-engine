/**
 * 主页涨粉草稿（page_likes）：草稿规矩、建成暂停时写给 Meta 的参数、只能从开投卡打开。
 * 真 publisher + 假网络（不碰 Meta），看它实际发出去的请求体。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APPROVABLE_KINDS,
  DRAFT_PLAY,
  describeDraft,
  isApprovableKind,
  metaTripletFor,
  validateDraft,
  type AdDraft,
} from '../ad-draft'
import { expandedDraftProblems } from '../ad-draft-expansion'
import {
  PAGE_LIKES_CTA_TYPE,
  pageLikesOpenBlocked,
  pageLikesPlacementsOk,
  pageLikesPublishRefusal,
} from '../page-likes'
import { publishDraftPaused } from '@/lib/meta/ad-publisher'
import { pageLikesOf } from '../rules/page-likes-result'

function likes(over: Partial<AdDraft> = {}): AdDraft {
  return {
    kind: 'page_likes',
    clientId: 'c1',
    campaignName: 'Page followers',
    adSetName: 'Followers NZ',
    dailyBudget: 30,
    durationDays: 20,
    geoCountries: ['NZ'],
    pageId: 'page-1',
    placements: ['facebook'],
    creatives: [{
      name: 'V',
      primaryText: 'Follow us for trip ideas',
      headline: 'Follow the page',
      videoId: 'video-1',
      thumbnailImageHash: 'thumb-1',
    }],
    ...over,
  }
}

describe('page_likes 草稿规矩', () => {
  it('参数按 Meta 文档定死：互动目标 / 主页点赞 / 按展示计费 / 落在主页', () => {
    expect(metaTripletFor('page_likes')).toEqual({
      objective: 'OUTCOME_ENGAGEMENT',
      optimizationGoal: 'PAGE_LIKES',
      billingEvent: 'IMPRESSIONS',
      destinationType: 'ON_PAGE',
    })
    expect(DRAFT_PLAY.page_likes).toBe('reach_awareness')
    expect(describeDraft(likes())).toContain('涨粉')
    expect(validateDraft(likes())).toEqual([])
  })

  it('不挂表单也合法（它本来就不收联系方式）', () => {
    expect(validateDraft(likes()).map((p) => p.field)).not.toContain('leadFormId')
  })

  it('没给视频、没给封面都不建', () => {
    expect(validateDraft(likes({
      creatives: [{ name: 'V', primaryText: 'a', headline: 'b', imageHash: 'pic-1' }],
    })).map((p) => p.field)).toContain('creatives[0].videoId')
    expect(validateDraft(likes({
      creatives: [{ name: 'V', primaryText: 'a', headline: 'b', videoId: 'video-1' }],
    })).map((p) => p.field)).toEqual(['creatives[0].thumbnail'])
  })

  it('版位必须写、而且只能是 Facebook：没写不替你选，带 Instagram 不建', () => {
    expect(pageLikesPlacementsOk(['facebook'])).toBe(true)
    expect(pageLikesPlacementsOk(['facebook_feed', 'facebook_reels'])).toBe(true)
    expect(pageLikesPlacementsOk(undefined)).toBe(false)
    expect(pageLikesPlacementsOk(['facebook', 'instagram'])).toBe(false)
    expect(pageLikesPlacementsOk(['audience_network'])).toBe(false)
    expect(validateDraft(likes({ placements: undefined })).map((p) => p.message).join(' ')).toContain('只能投 Facebook')
    expect(validateDraft(likes({ placements: ['instagram'] })).map((p) => p.field)).toContain('placements')
  })

  it('🔴 不往已有广告组里加（那个组可能是投 Instagram 的留资组）：草稿不过，建之前也拒', () => {
    expect(validateDraft(likes({ existingAdSetId: 'adset-x', placements: undefined })).map((p) => p.field))
      .toEqual(expect.arrayContaining(['existingAdSetId', 'placements']))
    expect(validateDraft(likes({ existingAdSetId: 'adset-x' })).map((p) => p.field)).toContain('existingAdSetId')
    expect(pageLikesPublishRefusal(likes({ existingAdSetId: 'adset-x' }))?.step).toBe('adset')
  })

  it('多个广告组不建', () => {
    const problems = validateDraft(likes({
      adSets: [{ name: 'one', dailyBudget: 30, geoCountries: ['NZ'], creatives: likes().creatives, placements: ['facebook'] }],
    }))
    expect(problems.map((p) => p.field)).toContain('adSets')
  })

  it('按钮写了别的类型不建；写「赞主页」可以', () => {
    expect(expandedDraftProblems(likes({ ctaType: 'LEARN_MORE' })).map((p) => p.field)).toContain('ctaType')
    expect(expandedDraftProblems(likes({ ctaType: PAGE_LIKES_CTA_TYPE }))).toEqual([])
  })

  it('能进开投卡，但旧的「开」按钮不能开', () => {
    expect(APPROVABLE_KINDS.has('page_likes')).toBe(true)
    expect(isApprovableKind('page_likes')).toBe(true)
    expect(pageLikesOpenBlocked('page_likes', 'ad-approval')).toBe(true)
    expect(pageLikesOpenBlocked('page_likes', 'meta-ads/execute')).toBe(true)
    expect(pageLikesOpenBlocked('page_likes', 'go-live-card')).toBe(false)
    expect(pageLikesOpenBlocked('lead_form', 'ad-approval')).toBe(false)
  })

  it('建之前最后一道：版位不对、缺视频，一律拒', () => {
    expect(pageLikesPublishRefusal(likes())).toBeNull()
    expect(pageLikesPublishRefusal(likes({ placements: ['facebook', 'instagram'] }))?.step).toBe('adset')
    expect(pageLikesPublishRefusal(likes({
      creatives: [{ name: 'V', primaryText: 'a', headline: 'b' }],
    }))?.step).toBe('creative')
    expect(pageLikesPublishRefusal({ ...likes(), kind: 'lead_form' })).toBeNull()
  })
})

interface Call { url: string; method: string; body: URLSearchParams }
let calls: Call[] = []

function mockGraph() {
  return vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? 'GET', body: new URLSearchParams(String(init?.body ?? '')) })
    const id = url.includes('/campaigns') ? 'camp1' : url.includes('/adsets') ? 'as1' : url.includes('/adcreatives') ? 'cr1' : 'ad1'
    return { ok: true, status: 200, text: async () => JSON.stringify({ id }) } as Response
  })
}

beforeEach(() => { calls = [] })
afterEach(() => { vi.unstubAllGlobals() })

describe('page_likes 建成暂停（假网络，看真实请求体）', () => {
  it('系列、组、创意都按涨粉写，全部暂停', async () => {
    vi.stubGlobal('fetch', mockGraph())
    const r = await publishDraftPaused(likes(), 'act_1', 'tok')
    expect(r.ok).toBe(true)

    const campaign = calls.find((c) => c.url.includes('/campaigns'))!.body
    expect(campaign.get('objective')).toBe('OUTCOME_ENGAGEMENT')
    expect(campaign.get('status')).toBe('PAUSED')

    const adset = calls.find((c) => c.url.includes('/adsets'))!.body
    expect(adset.get('optimization_goal')).toBe('PAGE_LIKES')
    expect(adset.get('billing_event')).toBe('IMPRESSIONS')
    expect(adset.get('destination_type')).toBe('ON_PAGE')
    expect(adset.get('status')).toBe('PAUSED')
    expect(adset.get('daily_budget')).toBe('3000')
    expect(JSON.parse(adset.get('promoted_object')!)).toEqual({ page_id: 'page-1' })
    expect(JSON.parse(adset.get('targeting')!).publisher_platforms).toEqual(['facebook'])

    const creative = calls.find((c) => c.url.includes('/adcreatives'))!.body
    const spec = JSON.parse(creative.get('object_story_spec')!)
    expect(spec.page_id).toBe('page-1')
    expect(spec.video_data.video_id).toBe('video-1')
    expect(spec.video_data.image_hash).toBe('thumb-1')
    expect(spec.video_data.call_to_action).toEqual({ type: 'LIKE_PAGE', value: { page: 'page-1' } })
    expect(spec.link_data).toBeUndefined()

    const ad = calls.find((c) => c.url.endsWith('/ads'))!.body
    expect(ad.get('status')).toBe('PAUSED')
  })

  it('🔴 指向已有广告组：一次都不写', async () => {
    vi.stubGlobal('fetch', mockGraph())
    const r = await publishDraftPaused(likes({ existingAdSetId: 'adset-x' }), 'act_1', 'tok')
    expect(r.ok).toBe(false)
    expect(calls).toEqual([])
  })

  it('版位带了 Instagram：一次都不写', async () => {
    vi.stubGlobal('fetch', mockGraph())
    const r = await publishDraftPaused(likes({ placements: ['facebook', 'instagram'] }), 'act_1', 'tok')
    expect(r.ok).toBe(false)
    expect(calls).toEqual([])
  })
})

describe('数粉丝（pageLikesOf）：读不到不当 0', () => {
  it('有 like → 那个数；读到了但没有 like → 0；动作整个读不到 → null', () => {
    expect(pageLikesOf([{ action_type: 'like', value: '7' }])).toBe(7)
    expect(pageLikesOf([{ action_type: 'post_engagement', value: '30' }])).toBe(0)
    expect(pageLikesOf([])).toBe(0)
    expect(pageLikesOf(null)).toBeNull()
    expect(pageLikesOf(undefined)).toBeNull()
  })

  it('🔴 like 那一项的数是空、null、乱码 → null，不当 0；数组里夹着 null 不崩', () => {
    expect(pageLikesOf([{ action_type: 'like', value: '' }])).toBeNull()
    expect(pageLikesOf([{ action_type: 'like', value: null as unknown as string }])).toBeNull()
    expect(pageLikesOf([{ action_type: 'like', value: 'abc' }])).toBeNull()
    expect(pageLikesOf([{ action_type: 'like', value: '-3' }])).toBeNull()
    expect(pageLikesOf([null, { action_type: 'like', value: ' 2 ' }])).toBe(2)
  })
})
