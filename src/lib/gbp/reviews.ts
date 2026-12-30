/**
 * Google Business Profile 评价 · 只读。
 *
 * 评价接口还在老的 v4（`mybusiness.googleapis.com`），要 Google 单独批过
 * 我们的云项目才有配额。没批 = 403 / 429，这里如实报出来，不当成「没有评价」。
 * 参考：developers.google.com/my-business/reference/rest/v4/accounts.locations.reviews
 */

export const GBP_REVIEWS_API_BASE = 'https://mybusiness.googleapis.com/v4'
const PAGE_SIZE = 50
const TIMEOUT_MS = 15_000

export interface GbpReview {
  /** accounts/{a}/locations/{l}/reviews/{r} */
  readonly name: string
  readonly author: string | null
  /** 读不懂的星级 = null，不猜。 */
  readonly rating: number | null
  readonly text: string | null
  readonly createTime: string
  readonly updateTime: string
  readonly reply: { readonly comment: string; readonly updateTime: string | null } | null
}

export type GbpReviewFailure = 'not_allowed' | 'not_found' | 'rate_limited' | 'api_failed'

export type GbpReviewResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: GbpReviewFailure; readonly detail: string }

const STARS: Readonly<Record<string, number>> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 }

const LOCATION_RE = /^accounts\/[^/?#]+\/locations\/[^/?#]+$/
const REVIEW_RE = /^accounts\/[^/?#]+\/locations\/[^/?#]+\/reviews\/[^/?#]+$/

export function isReviewName(name: string): boolean {
  return REVIEW_RE.test(name)
}

/** 这条评价是不是这家门店的。几个客户可能共用一个 Google 账号，不核就会回到别人店里。 */
export function reviewBelongsToLocation(reviewName: string, locationName: string): boolean {
  return isReviewName(reviewName) && LOCATION_RE.test(locationName) && reviewName.startsWith(`${locationName}/reviews/`)
}

export function failureOfStatus(status: number): GbpReviewFailure {
  if (status === 401 || status === 403) return 'not_allowed'
  if (status === 404) return 'not_found'
  if (status === 429) return 'rate_limited'
  return 'api_failed'
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** provider 原始行 → 我们的形状。缺编号或时间的行返回 null。 */
export function parseGbpReview(raw: unknown): GbpReview | null {
  if (typeof raw !== 'object' || raw === null) return null
  const row = raw as Record<string, unknown>
  const name = str(row.name)
  const createTime = str(row.createTime)
  const updateTime = str(row.updateTime) ?? createTime
  if (!name || !isReviewName(name) || !createTime || !updateTime) return null
  const reviewer = (row.reviewer ?? {}) as Record<string, unknown>
  const reply = row.reviewReply as Record<string, unknown> | undefined
  const replyText = reply ? str(reply.comment) : null
  return {
    name,
    author: reviewer.isAnonymous === true ? null : str(reviewer.displayName),
    rating: STARS[String(row.starRating)] ?? null,
    text: str(row.comment),
    createTime,
    updateTime,
    reply: replyText ? { comment: replyText, updateTime: str(reply?.updateTime) } : null,
  }
}

async function getJson(url: string, accessToken: string): Promise<GbpReviewResult<unknown>> {
  try {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (!res.ok) return { ok: false, reason: failureOfStatus(res.status), detail: `Google 回了 ${res.status}` }
    return { ok: true, value: await res.json() }
  } catch (e) {
    return { ok: false, reason: 'api_failed', detail: e instanceof Error ? e.message : String(e) }
  }
}

export interface ReviewPage {
  readonly reviews: GbpReview[]
  /** 时间窗还没读完就到了页数上限。不许静默。 */
  readonly truncated: boolean
}

/** 这家门店 `since` 之后有更新的评价，新的在前。 */
export async function listGbpReviews(
  locationName: string,
  accessToken: string,
  opts: { readonly since: Date; readonly maxPages?: number },
): Promise<GbpReviewResult<ReviewPage>> {
  if (!LOCATION_RE.test(locationName)) return { ok: false, reason: 'not_found', detail: '门店编号形状不对' }
  const reviews: GbpReview[] = []
  let pageToken: string | null = null
  for (let page = 0; page < (opts.maxPages ?? 6); page++) {
    const query = new URLSearchParams({ pageSize: String(PAGE_SIZE), orderBy: 'updateTime desc' })
    if (pageToken) query.set('pageToken', pageToken)
    const res = await getJson(`${GBP_REVIEWS_API_BASE}/${locationName}/reviews?${query.toString()}`, accessToken)
    if (!res.ok) return res
    const body = (res.value ?? {}) as { reviews?: unknown; nextPageToken?: unknown }
    const rows = Array.isArray(body.reviews) ? body.reviews : []
    const parsed = rows.map(parseGbpReview)
    if (parsed.some((r) => r === null)) return { ok: false, reason: 'api_failed', detail: 'Google 返回了读不懂的评价' }
    const fresh = (parsed as GbpReview[]).filter((r) => Date.parse(r.updateTime) >= opts.since.getTime())
    reviews.push(...fresh)
    pageToken = str(body.nextPageToken)
    if (!pageToken || fresh.length < rows.length) return { ok: true, value: { reviews, truncated: false } }
  }
  return { ok: true, value: { reviews, truncated: true } }
}

export async function getGbpReview(reviewName: string, accessToken: string): Promise<GbpReviewResult<GbpReview>> {
  if (!isReviewName(reviewName)) return { ok: false, reason: 'not_found', detail: '评价编号形状不对' }
  const res = await getJson(`${GBP_REVIEWS_API_BASE}/${reviewName}`, accessToken)
  if (!res.ok) return res
  const review = parseGbpReview(res.value)
  return review ? { ok: true, value: review } : { ok: false, reason: 'api_failed', detail: 'Google 返回了读不懂的评价' }
}

/** 比对回复文字：只折叠空白，其余逐字。 */
export function sameReplyText(a: string, b: string): boolean {
  const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim()
  return norm(a) === norm(b)
}
