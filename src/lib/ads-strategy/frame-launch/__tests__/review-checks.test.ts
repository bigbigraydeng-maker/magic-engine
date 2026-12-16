/**
 * Exam questions from real incidents: Japan tour that CTS does not run, countdown wording,
 * price without twin share, wrong departure date, blacklisted photo (2026-12-09), off-domain landing page.
 */
import { describe, expect, it } from 'vitest'
import type { AdDraft } from '../../ad-draft'
import {
  checkAgainstSite,
  checkBannedProducts,
  checkBlockedAssets,
  checkForbidden,
  checkPoolApproved,
  checkLanding,
  checkPriceWording,
  checkRoles,
  checkShape,
  checkUtm,
  deterministicChecks,
  extractDates,
  extractPrices,
  verdictOf,
} from '../review-checks'
import { parseReviewProfile, profileFromRows, type FrameReviewProfile } from '../review-profile'
import type { CreativePoolEntry } from '../../config'

const TODAY = '2026-12-17'
const POOL: CreativePoolEntry[] = [
  { kind: 'meta_video', ref: 'video-1', status: 'approved', promo_window: { kind: 'evergreen' } },
  { kind: 'meta_video', ref: 'video-old', status: 'approved', promo_window: { kind: 'dated', start: '2026-10-01', end: '2026-11-30' } },
  { kind: 'meta_video', ref: 'video-cand', status: 'candidate', promo_window: { kind: 'evergreen' } },
  { kind: 'meta_video', ref: 'video-nowin', status: 'approved' },
  { kind: 'meta_video', ref: 'video-orig', status: 'approved', alias_refs: ['video-derived'], promo_window: { kind: 'dated', start: '2026-12-01', end: '2027-03-31' } },
]

const PROFILE: FrameReviewProfile = {
  landingDomains: ['example-tours.co.nz'],
  utmRequired: ['utm_source', 'utm_medium', 'utm_campaign'],
  priceWording: ['per person', 'twin share'],
  forbiddenPhrases: ['last chance', 'ends tonight', 'only 3 days left', 'hurry'],
  bannedProducts: ['japan'],
  blockedAssetIds: ['blocked-image-hash'],
  logoDescription: 'round red badge with the brand name',
  visualRules: ['the kiwi mascot never has wings'],
  maxDailyBudget: 50,
  maxLaunchesPerDay: 2,
  maxLineDailyTotal: 60,
  monthlyReserveOtherChannels: 2500,
  currency: 'NZD',
}

const PAGE = 'Shanghai & Beyond 10 days. From NZ$2,699 per person twin share. Departs 25 Mar 2027 and 8 Apr 2027.'

function draft(over: Partial<AdDraft> = {}, text?: Partial<AdDraft['creatives'][number]>): AdDraft {
  return {
    kind: 'lead_form',
    clientId: 'c',
    campaignName: 'Warm retargeting Shanghai',
    adSetName: 'Warm viewers',
    dailyBudget: 20,
    durationDays: 7,
    geoCountries: ['NZ'],
    ageMin: 35,
    ageMax: 65,
    pageId: 'p',
    leadFormId: 'f',
    linkUrl: 'https://www.example-tours.co.nz/tours/shanghai?utm_source=facebook&utm_medium=paid',
    urlTags: 'utm_campaign=warm_shanghai',
    creatives: [{
      name: 'A',
      headline: 'Still thinking about Shanghai & Beyond?',
      primaryText: '10 days, departing 25 March 2027. NZ$2,699 per person, twin share.',
      videoId: 'video-1',
      ...text,
    }],
    ...over,
  }
}

describe('review checks (deterministic)', () => {
  it('a clean draft passes every check', () => {
    const checks = deterministicChecks({ draft: draft(), profile: PROFILE, pageText: PAGE, producer: 'agent_key:k', reviewer: 'frame_review_agent', pool: POOL, today: TODAY })
    expect(checks.filter((c) => c.status !== 'pass')).toEqual([])
    expect(verdictOf(checks)).toBe('PASS')
  })

  it('a Japan tour fails (CTS has no Japan tour)', () => {
    expect(checkBannedProducts(draft({ campaignName: 'Japan cherry blossom' }), PROFILE).status).toBe('fail')
  })

  it('countdown / deadline wording fails', () => {
    expect(checkForbidden(draft({}, { primaryText: 'Last chance! NZ$2,699 per person twin share' }), PROFILE).status).toBe('fail')
    expect(checkForbidden(draft({}, { primaryText: 'Hurry up' }), PROFILE).status).toBe('fail')
  })

  it('a price without "per person, twin share" fails', () => {
    const c = checkPriceWording(draft({}, { primaryText: 'Only NZ$2,699 for 10 days' }), PROFILE)
    expect(c.status).toBe('fail')
    expect(c.detail).toContain('twin share')
  })

  it('a price or date not on the live page fails; an unreadable page is not a pass', () => {
    expect(checkAgainstSite(draft({}, { primaryText: 'NZ$2,499 per person twin share' }), PAGE).status).toBe('fail')
    expect(checkAgainstSite(draft({}, { primaryText: 'departing 1 May 2027' }), PAGE).status).toBe('fail')
    expect(checkAgainstSite(draft(), null).status).toBe('unreadable')
  })

  it('a blacklisted photo fails', () => {
    expect(checkBlockedAssets(draft({}, { imageHash: 'blocked-image-hash' }), PROFILE).status).toBe('fail')
  })

  it('only videos the PM approved into the pool, inside their promo window, pass', () => {
    expect(checkPoolApproved(draft(), POOL, TODAY).status).toBe('pass')
    expect(checkPoolApproved(draft({}, { videoId: 'video-derived' }), POOL, TODAY).status).toBe('pass')
    const notInPool = checkPoolApproved(draft({}, { videoId: 'video-unknown' }), POOL, TODAY)
    expect(notInPool.status).toBe('fail')
    expect(notInPool.detail).toContain('不在已批准的素材池里')
    expect(checkPoolApproved(draft({}, { videoId: 'video-cand' }), POOL, TODAY).status).toBe('fail')
    expect(checkPoolApproved(draft({}, { videoId: 'video-old' }), POOL, TODAY).detail).toContain('推广期已过')
    expect(checkPoolApproved(draft({}, { videoId: 'video-nowin' }), POOL, TODAY).detail).toContain('没写推广期')
  })

  it('an image-only creative or an unreadable pool is never a pass', () => {
    expect(checkPoolApproved(draft({}, { videoId: undefined, imageHash: 'img-1' }), POOL, TODAY).status).toBe('fail')
    expect(checkPoolApproved(draft(), null, TODAY).status).toBe('unreadable')
    expect(checkPoolApproved(draft(), [], TODAY).status).toBe('fail')
    const two = draft({ creatives: [draft().creatives[0], { ...draft().creatives[0], name: 'B', videoId: 'video-unknown' }] })
    expect(checkPoolApproved(two, POOL, TODAY).status).toBe('fail')
  })

  it('a landing page off the client domain, or without https, fails; missing UTM fails', () => {
    expect(checkLanding(draft({ linkUrl: 'https://other-agency.com/x' }), PROFILE).status).toBe('fail')
    expect(checkLanding(draft({ linkUrl: 'https://example-tours.co.nz.evil.com/' }), PROFILE).status).toBe('fail')
    expect(checkLanding(draft({ linkUrl: 'http://www.example-tours.co.nz/' }), PROFILE).status).toBe('fail')
    expect(checkUtm(draft({ urlTags: undefined }), PROFILE).status).toBe('fail')
  })

  it('only brand-new single-ad-set drafts within the per-draft budget', () => {
    expect(checkShape(draft({ dailyBudget: 51 }), PROFILE).status).toBe('fail')
    expect(checkShape(draft({ existingCampaignId: 'x' }), PROFILE).status).toBe('fail')
    expect(checkShape(draft({ adSets: [] }), PROFILE).status).toBe('fail')
  })

  it('producer and reviewer must be different roles', () => {
    expect(checkRoles('frame_review_agent', 'frame_review_agent').status).toBe('fail')
    expect(checkRoles('', 'frame_review_agent').status).toBe('unreadable')
  })

  it('any non-pass check makes the verdict FAIL; no checks is FAIL', () => {
    expect(verdictOf([])).toBe('FAIL')
    expect(verdictOf([{ key: 'a', status: 'pass', detail: '' }, { key: 'b', status: 'unreadable', detail: '' }])).toBe('FAIL')
  })

  it('extracts prices and dates in the usual NZ forms', () => {
    expect(extractPrices('From NZ$2,699 or $3199.00 or 1,200 NZD')).toEqual([2699, 3199, 1200])
    expect(extractDates('25 Mar 2027, March 25, 2027, 2027-03-25, 25/03/2027, 8 April')).toEqual(['2027-03-25', '04-08'])
  })
})

describe('review profile (client config)', () => {
  const META = {
    landing_domains: ['Example-Tours.co.nz'],
    utm_required: ['utm_source'],
    price_wording: ['per person'],
    forbidden_phrases: ['hurry'],
    banned_products: ['japan'],
    blocked_asset_ids: [],
    logo_description: 'red badge',
    visual_rules: [],
    max_daily_budget: 30,
    max_launches_per_day: 1,
    max_line_daily_total: 40,
    monthly_reserve_other_channels: 0,
    currency: 'nzd',
  }
  const row = (mode: string, from = '2026-12-01T00:00:00Z') => ({ mode, metadata: META, effective_from: from, effective_to: null })
  const now = new Date('2026-12-11T00:00:00Z')

  it('parses a valid row and lower-cases domains', () => {
    const r = profileFromRows([row('auto_approve')], now)
    expect(r.ok && r.value.landingDomains).toEqual(['example-tours.co.nz'])
    expect(r.ok && r.value.currency).toBe('NZD')
  })

  it('fails closed: missing, not auto_approve, two rows, future row, malformed', () => {
    expect(profileFromRows([], now).ok).toBe(false)
    expect(profileFromRows([row('require_approval')], now).ok).toBe(false)
    expect(profileFromRows([row('auto_approve'), row('auto_approve')], now).ok).toBe(false)
    expect(profileFromRows([row('auto_approve', '2027-01-01T00:00:00Z')], now).ok).toBe(false)
    expect(parseReviewProfile({ ...META, max_daily_budget: 0 }).ok).toBe(false)
    expect(parseReviewProfile({ ...META, forbidden_phrases: [] }).ok).toBe(false)
    expect(parseReviewProfile({ ...META, logo_description: '' }).ok).toBe(false)
    expect(parseReviewProfile({ ...META, max_launches_per_day: undefined }).ok).toBe(false)
    expect(parseReviewProfile({ ...META, max_line_daily_total: 20 }).ok).toBe(false)
    expect(parseReviewProfile({ ...META, monthly_reserve_other_channels: undefined }).ok).toBe(false)
  })
})

describe('review fixes after independent review', () => {
  it('price or date written in a way the extractors cannot read is unreadable, not "no price"', async () => {
    const { unreadableMoneyOrDate } = await import('../review-checks')
    expect(unreadableMoneyOrDate('Only 2699 per person')).toEqual(['2699'])
    expect(unreadableMoneyOrDate('每人2699元，3月25日出发')).toEqual(expect.arrayContaining(['2699', '3月25日']))
    expect(unreadableMoneyOrDate('departs 25/3')).toEqual(['25/3'])
    expect(unreadableMoneyOrDate('10 days, 13 meals, NZ$2,699, 25 March 2027, since 2027')).toEqual([])
  })

  it('"japan" also catches "Japanese" and a Japan page link, not only the bare word', () => {
    expect(checkBannedProducts(draft({}, { headline: 'Japanese spring escape' }), PROFILE).status).toBe('fail')
    expect(checkBannedProducts(draft({ linkUrl: 'https://www.example-tours.co.nz/tours/japan-cherry-blossom?utm_source=fb' }), PROFILE).status).toBe('fail')
    expect(checkBannedProducts(draft(), PROFILE).status).toBe('pass')
  })

  it('a bare amount in the copy makes the site check unreadable', () => {
    expect(checkAgainstSite(draft({}, { primaryText: 'Only 2499 per person twin share' }), PAGE).status).toBe('unreadable')
  })
})
