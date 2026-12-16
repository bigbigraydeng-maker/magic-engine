/**
 * Deterministic pre-launch checks. Pure functions, no I/O.
 * Every check returns pass / fail / unreadable. Anything but pass blocks the launch.
 */
import type { AdDraft } from '../ad-draft'
import type { CreativePoolEntry } from '../config'
import { matchPoolEntry, promoVerdict } from '../promo-window'
import type { FrameReviewProfile } from './review-profile'

export type CheckStatus = 'pass' | 'fail' | 'unreadable'

export interface ReviewCheck {
  key: string
  status: CheckStatus
  detail: string
}

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
}

/** Buyer-facing text of a single-ad-set draft. */
export function buyerText(draft: AdDraft): string {
  return draft.creatives
    .flatMap((c) => [c.headline, c.primaryText, c.description ?? ''])
    .join('\n')
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ')
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Latin phrases match on word boundaries; anything else as a plain substring. */
export function containsPhrase(text: string, phrase: string): boolean {
  const p = norm(phrase.trim())
  if (!p) return false
  if (/^[\x20-\x7e]+$/.test(p)) return new RegExp(`(^|[^a-z0-9])${escapeRe(p)}($|[^a-z0-9])`).test(norm(text))
  return norm(text).includes(p)
}

/** Money amounts written with a currency mark. Returns whole-unit numbers, e.g. 2699. */
export function extractPrices(text: string): number[] {
  const out: number[] = []
  const re = /(?:NZ\$|AU\$|US\$|\$)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?\s?(?:NZD|AUD|USD)\b/gi
  for (const m of text.matchAll(re)) {
    const n = Number((m[1] ?? m[2] ?? '').replace(/,/g, ''))
    if (Number.isFinite(n) && n > 0) out.push(n)
  }
  return [...new Set(out)]
}

/** Calendar dates as "YYYY-MM-DD", or "MM-DD" when no year is written. */
export function extractDates(text: string): string[] {
  const out: string[] = []
  const pad = (n: number) => String(n).padStart(2, '0')
  const push = (y: number | null, mo: number | undefined, d: number) => {
    if (!mo || d < 1 || d > 31) return
    out.push(y ? `${y}-${pad(mo)}-${pad(d)}` : `${pad(mo)}-${pad(d)}`)
  }
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) push(Number(m[1]), Number(m[2]), Number(m[3]))
  // NZ / AU order: day/month/year.
  for (const m of text.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g)) push(Number(m[3]), Number(m[2]), Number(m[1]))
  for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s*(20\d{2})?\b/g)) {
    push(m[3] ? Number(m[3]) : null, MONTHS[m[2].toLowerCase()], Number(m[1]))
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(20\d{2})?\b/g)) {
    push(m[3] ? Number(m[3]) : null, MONTHS[m[1].toLowerCase()], Number(m[2]))
  }
  return [...new Set(out)]
}

const PRICE_RE = /(?:NZ\$|AU\$|US\$|\$)\s?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?|(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{2})?\s?(?:NZD|AUD|USD)\b/gi
const MONTH_ALT = Object.keys(MONTHS).sort((x, y) => y.length - x.length).join('|')
const DATE_RES = [
  /\b20\d{2}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}\/\d{1,2}\/20\d{2}\b/g,
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:${MONTH_ALT})\\.?,?\\s*(?:20\\d{2})?\\b`, 'gi'),
  new RegExp(`\\b(?:${MONTH_ALT})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s*(?:20\\d{2})?\\b`, 'gi'),
]

/**
 * Price- or date-like text the extractors above cannot read: a bare amount (100+), a Chinese date,
 * or day/month with no year. The site check treats any of it as unreadable, never as "no price".
 */
export function unreadableMoneyOrDate(text: string): string[] {
  let rest = text.replace(PRICE_RE, ' ')
  for (const re of DATE_RES) rest = rest.replace(re, ' ')
  const hits: string[] = []
  for (const m of rest.matchAll(/\d{1,2}\s*月\s*\d{1,2}\s*[日号]?|\b\d{1,2}\/\d{1,2}\b|\d[\d,]*(?:\.\d+)?/g)) {
    const raw = m[0]
    if (/月|\//.test(raw)) { hits.push(raw); continue }
    const n = Number(raw.replace(/,/g, ''))
    if (Number.isFinite(n) && n >= 100 && !/^20\d{2}$/.test(raw)) hits.push(raw)
  }
  return [...new Set(hits)]
}

function dateOnPage(date: string, pageDates: readonly string[]): boolean {
  if (date.length === 10) return pageDates.includes(date) || pageDates.includes(date.slice(5))
  return pageDates.some((p) => p.endsWith(date))
}

export function checkForbidden(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const text = buyerText(draft)
  const hits = profile.forbiddenPhrases.filter((p) => containsPhrase(text, p))
  return hits.length === 0
    ? { key: 'no_countdown_wording', status: 'pass', detail: '没有倒计时或截止类字眼' }
    : { key: 'no_countdown_wording', status: 'fail', detail: `出现禁用字：${hits.join('、')}` }
}

/** Word-start match, so "japan" also catches "Japanese" and "japan-cherry-blossom". */
function mentions(text: string, product: string): boolean {
  const p = norm(product.trim())
  if (!p) return false
  if (/^[\x20-\x7e]+$/.test(p)) return new RegExp(`(^|[^a-z0-9])${escapeRe(p)}`).test(norm(text))
  return norm(text).includes(p)
}

function linkPath(url: string | undefined): string {
  if (!url) return ''
  try {
    const u = new URL(url)
    return decodeURIComponent(`${u.pathname} ${u.search}`).replace(/[-_/+]/g, ' ')
  } catch {
    return url
  }
}

/** Copy, names and the landing link. Not the page body: client sites list every product in the menu. */
export function checkBannedProducts(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const text = [buyerText(draft), draft.campaignName, draft.adSetName, linkPath(draft.linkUrl)].join('\n')
  const hits = profile.bannedProducts.filter((p) => mentions(text, p))
  return hits.length === 0
    ? { key: 'no_banned_product', status: 'pass', detail: '没有提到客户不卖的产品' }
    : { key: 'no_banned_product', status: 'fail', detail: `提到客户不卖的产品：${hits.join('、')}` }
}

export function checkPriceWording(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const text = buyerText(draft)
  if (extractPrices(text).length === 0) return { key: 'price_wording', status: 'pass', detail: '文案里没有价格' }
  const missing = profile.priceWording.filter((w) => !containsPhrase(text, w))
  return missing.length === 0
    ? { key: 'price_wording', status: 'pass', detail: `价格旁写了 ${profile.priceWording.join(' / ')}` }
    : { key: 'price_wording', status: 'fail', detail: `写了价格但没写：${missing.join('、')}` }
}

/** pageText null = the live page could not be read. */
export function checkAgainstSite(draft: AdDraft, pageText: string | null): ReviewCheck {
  const text = buyerText(draft)
  const odd = unreadableMoneyOrDate(text)
  if (odd.length > 0) {
    return { key: 'price_date_match_site', status: 'unreadable', detail: `文案里有认不出的价格或日期写法：${odd.slice(0, 3).join('、')}` }
  }
  const prices = extractPrices(text)
  const dates = extractDates(text)
  if (prices.length === 0 && dates.length === 0) {
    return { key: 'price_date_match_site', status: 'pass', detail: '文案里没有价格和日期，不用对官网' }
  }
  if (pageText === null) return { key: 'price_date_match_site', status: 'unreadable', detail: '官网页面读不到，没法核价格和日期' }
  const pagePrices = new Set(extractPrices(pageText))
  const pageDates = extractDates(pageText)
  const badPrices = prices.filter((p) => !pagePrices.has(p))
  const badDates = dates.filter((d) => !dateOnPage(d, pageDates))
  if (badPrices.length === 0 && badDates.length === 0) {
    return { key: 'price_date_match_site', status: 'pass', detail: `价格 ${prices.join('、') || '无'}、日期 ${dates.join('、') || '无'} 官网上都有` }
  }
  const parts = [
    badPrices.length ? `价格 ${badPrices.join('、')} 官网上没有` : '',
    badDates.length ? `日期 ${badDates.join('、')} 官网上没有` : '',
  ].filter(Boolean)
  return { key: 'price_date_match_site', status: 'fail', detail: parts.join('；') }
}

function hostOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' ? u.hostname.toLowerCase() : null
  } catch {
    return null
  }
}

export function checkLanding(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const host = draft.linkUrl ? hostOf(draft.linkUrl) : null
  if (!host) return { key: 'landing_domain', status: 'fail', detail: '没有 https 落地页链接' }
  const ok = profile.landingDomains.some((d) => host === d || host.endsWith(`.${d}`))
  return ok
    ? { key: 'landing_domain', status: 'pass', detail: `落地页在 ${host}` }
    : { key: 'landing_domain', status: 'fail', detail: `落地页 ${host} 不是客户自己的域名` }
}

export function checkUtm(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const params = new URLSearchParams()
  try {
    if (draft.linkUrl) new URL(draft.linkUrl).searchParams.forEach((v, k) => params.set(k, v))
  } catch {
    /* landing check reports a bad link */
  }
  new URLSearchParams(draft.urlTags ?? '').forEach((v, k) => params.set(k, v))
  const missing = profile.utmRequired.filter((k) => !(params.get(k) ?? '').trim())
  return missing.length === 0
    ? { key: 'utm_present', status: 'pass', detail: `带了 ${profile.utmRequired.join('、')}` }
    : { key: 'utm_present', status: 'fail', detail: `缺 ${missing.join('、')}` }
}

export function mediaIds(draft: AdDraft): string[] {
  return draft.creatives.flatMap((c) =>
    [c.videoId, c.imageHash, c.thumbnailImageHash].filter((v): v is string => typeof v === 'string' && v !== ''),
  )
}

export function checkBlockedAssets(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  const blocked = new Set(profile.blockedAssetIds)
  const hits = mediaIds(draft).filter((id) => blocked.has(id))
  return hits.length === 0
    ? { key: 'no_blacklisted_media', status: 'pass', detail: '素材不在黑名单' }
    : { key: 'no_blacklisted_media', status: 'fail', detail: `用了黑名单素材：${hits.join('、')}` }
}

const POOL_VERDICT_WORDS: Record<string, string> = {
  expired: '推广期已过',
  not_started: '推广期还没开始',
  undeclared: '没写推广期',
  expires_before_use_end: '推广期比投放先结束',
}

/**
 * Every creative must be a video the PM already approved into this client's creative pool, inside its
 * promo window. The client frame says new ad content needs the PM's eyes first; the pool is where that
 * approval is recorded. A creative with no video (image only) is not in the pool, so it fails: a person
 * opens those from the go-live card. `pool === null` means the pool could not be read.
 */
export function checkPoolApproved(draft: AdDraft, pool: readonly CreativePoolEntry[] | null, today: string): ReviewCheck {
  const key = 'creative_in_approved_pool'
  if (pool === null) return { key, status: 'unreadable', detail: '素材池读不到，没法确认素材批过' }
  const approved = pool.filter((e) => e.status === 'approved')
  const problems: string[] = []
  draft.creatives.forEach((c, i) => {
    const label = c.name || `第 ${i + 1} 条`
    if (!c.videoId) return void problems.push(`${label} 没有视频，图片素材不在素材池里`)
    const match = matchPoolEntry(approved, c.videoId)
    if (match.kind === 'none') return void problems.push(`${label} 的视频 ${c.videoId} 不在已批准的素材池里`)
    if (match.kind === 'ambiguous') return void problems.push(`${label} 的视频 ${c.videoId} 在素材池里对上了不止一条`)
    const verdict = promoVerdict(match.entry.promo_window, today)
    if (verdict !== 'ok') problems.push(`${label} 的视频 ${c.videoId} ${POOL_VERDICT_WORDS[verdict] ?? verdict}`)
  })
  if (draft.creatives.length === 0) problems.push('没有创意')
  return problems.length === 0
    ? { key, status: 'pass', detail: '每条素材都是已批入池、在推广期内的视频' }
    : { key, status: 'fail', detail: problems.join('；') }
}

/**
 * Kinds this line may open by itself: lead forms and message ads. Page likes, partner pages and reels
 * leads were built on the assumption that a person opens them from the go-live card; they stay there.
 */
export const FRAME_LAUNCH_KINDS: ReadonlySet<AdDraft['kind']> = new Set<AdDraft['kind']>(['lead_form', 'messenger_conversation'])

export function checkShape(draft: AdDraft, profile: FrameReviewProfile): ReviewCheck {
  if (!FRAME_LAUNCH_KINDS.has(draft.kind)) {
    return { key: 'draft_shape_and_budget', status: 'fail', detail: `这类广告（${draft.kind}）只能由人从开投卡打开` }
  }
  if (Array.isArray(draft.adSets) || draft.existingCampaignId || draft.existingAdSetId) {
    return { key: 'draft_shape_and_budget', status: 'fail', detail: '只自动开全新的单个广告组系列' }
  }
  if (!(draft.dailyBudget > 0) || draft.dailyBudget > profile.maxDailyBudget) {
    return {
      key: 'draft_shape_and_budget',
      status: 'fail',
      detail: `每天 ${draft.dailyBudget} 超过单条上限 ${profile.maxDailyBudget} ${profile.currency}`,
    }
  }
  if (draft.creatives.length === 0) return { key: 'draft_shape_and_budget', status: 'fail', detail: '没有创意' }
  return { key: 'draft_shape_and_budget', status: 'pass', detail: `全新系列，每天 ${draft.dailyBudget} ${profile.currency}` }
}

export function checkRoles(producer: string, reviewer: string): ReviewCheck {
  if (!producer || !reviewer) return { key: 'producer_is_not_reviewer', status: 'unreadable', detail: '生产者或审核者没记下' }
  return producer === reviewer
    ? { key: 'producer_is_not_reviewer', status: 'fail', detail: '起草和审核是同一个角色' }
    : { key: 'producer_is_not_reviewer', status: 'pass', detail: `起草：${producer}；审核：${reviewer}` }
}

/** All deterministic checks, in a fixed order. */
export function deterministicChecks(input: {
  draft: AdDraft
  profile: FrameReviewProfile
  pageText: string | null
  producer: string
  reviewer: string
  /** Client creative pool; null = could not be read. */
  pool: readonly CreativePoolEntry[] | null
  /** New Zealand date YYYY-MM-DD, for promo windows. */
  today: string
}): ReviewCheck[] {
  const { draft, profile } = input
  return [
    checkShape(draft, profile),
    checkRoles(input.producer, input.reviewer),
    checkLanding(draft, profile),
    checkUtm(draft, profile),
    checkForbidden(draft, profile),
    checkBannedProducts(draft, profile),
    checkPriceWording(draft, profile),
    checkAgainstSite(draft, input.pageText),
    checkBlockedAssets(draft, profile),
    checkPoolApproved(draft, input.pool, input.today),
  ]
}

export function verdictOf(checks: readonly ReviewCheck[]): 'PASS' | 'FAIL' {
  return checks.length > 0 && checks.every((c) => c.status === 'pass') ? 'PASS' : 'FAIL'
}
