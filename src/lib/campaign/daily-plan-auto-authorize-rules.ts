/**
 * Image posts (Daily Plan) — standing authorisation per client. Pure functions: no I/O, no `process.env`, no clock.
 *
 * Why: every reviewed plan also needed a person to make its "ready" receipt and to press "authorise auto-publish"
 * (one grant per plan, 14 days, admins only). Nobody pressed, so the unattended publisher had nothing to act on and
 * every post went out by hand. A client may now authorise once, at client level: then the system writes the ready
 * receipt when every post of a plan passed review, and grants that plan to the unattended publisher itself. Each
 * post still passes its own review and every publish gate at send time; the publisher re-checks this switch.
 *
 * Switches: per client `publishing_calendar_config.image_post_auto_authorize = { enabled: true, basis: "<who said
 * so>" }` (default off; no basis = off), plus one global kill switch. Nothing here names a client or an industry.
 */
import { judgeAuthorization, type AutoPublishAuthorization } from './daily-plan-auto-publish'

/** Global kill switch. Unset, empty or 'false' = allowed; ANY other value = no system grant is written or used. */
export const IMAGE_POST_AUTO_AUTHORIZE_KILL_ENV = 'IMAGE_POST_AUTO_AUTHORIZE_OFF'
/** Who a system grant says authorised it: never a person's address. */
export const IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL = 'system:image-post-auto-authorize'
/** Fixed id for the system authoriser (the column must be filled; it is not a login). */
export const IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID = '00000000-0000-4000-8000-00000000a0b0'
/** A grant row that was written but never armed is treated as abandoned after this long (twice the human route's 5 minutes). */
export const STALE_UNARMED_GRANT_MS = 10 * 60 * 1000
/** A system grant runs this many days past its last date, capped by the grant ceiling. */
const EXPIRY_MARGIN_DAYS = 2
const MAX_GRANT_DAYS = 30
const MAX_GRANT_DATES = 31
const MAX_BASIS_LENGTH = 300
/**
 * Revocations that are bookkeeping, not anyone's decision to stop: a grant replaced by a newer one, or a grant whose
 * arming failed. Every other revocation (a person's, or `system:recall` after a person recalled every date) is final.
 */
const HOUSEKEEPING_REVOKERS: ReadonlySet<string> = new Set(['system:superseded', 'system:authorize-failed'])

export interface ImagePostAutoAuthorizeSettings {
  enabled: boolean
  /** The instruction the standing authorisation rests on (recorded with every grant). Null when off. */
  basis: string | null
}

const OFF: ImagePostAutoAuthorizeSettings = { enabled: false, basis: null }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A per-client switch `{ enabled: true, basis }`: on only with `enabled === true` AND a non-empty basis (≤ 300). */
function readBasisSwitch(calendarConfig: unknown, key: string): ImagePostAutoAuthorizeSettings {
  if (!isRecord(calendarConfig)) return OFF
  const section = calendarConfig[key]
  if (!isRecord(section) || section.enabled !== true) return OFF
  const basis = typeof section.basis === 'string' ? section.basis.trim() : ''
  if (basis.length === 0 || basis.length > MAX_BASIS_LENGTH) return OFF
  return { enabled: true, basis }
}

/** On only when `enabled === true` AND a non-empty basis (≤ 300 characters) says why. Anything else is off. */
export function readImagePostAutoAuthorize(calendarConfig: unknown): ImagePostAutoAuthorizeSettings {
  return readBasisSwitch(calendarConfig, 'image_post_auto_authorize')
}

/**
 * The client's own live switch for system grants (`image_post_live_publish = { enabled: true, basis }`): with the
 * standing switch also on, the unattended publisher sends for real without the deploy's global live switch. Same
 * reading rules as the standing switch; the global kill switch still stops it (the publisher checks that).
 */
export function readImagePostLivePublish(calendarConfig: unknown): ImagePostAutoAuthorizeSettings {
  return readBasisSwitch(calendarConfig, 'image_post_live_publish')
}

export function isImagePostAutoAuthorizeKilled(raw: string | undefined): boolean {
  if (raw === undefined) return false
  const value = raw.trim().toLowerCase()
  return value !== '' && value !== 'false'
}

export function isSystemGrant(auth: Pick<AutoPublishAuthorization, 'authorized_by_email'>): boolean {
  return auth.authorized_by_email === IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL
}

/** What the system knows about one plan (the newest plan of its campaign). */
export interface PlanFacts {
  planId: string
  campaignId: string
  planRevision: string
  reviewRevision: string
  /** Dates that carry a Post. */
  postDates: string[]
  /** none = no ready receipt yet; current = matches both revisions; stale/invalid = it no longer matches the plan. */
  queueReceipt: 'none' | 'current' | 'stale' | 'invalid'
  /** The receipt's request id when the system wrote it (only such a receipt may be replaced, and only by the system). */
  systemReceiptRequestId: string | null
  publishedDates: string[]
  recalledDates: string[]
}

export type AutoGrantStep =
  | { action: 'queue'; replaceRequestId: string | null }
  | { action: 'grant'; dates: string[]; expiresInDays: number; supersedeAuthId: string | null }
  | { action: 'skip'; reason: string }

/** Whole days from `from` to `to` (YYYY-MM-DD), negative when `to` is earlier. */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

/** Dates the system may hand to the publisher: from today on, not out yet, not recalled. Sorted, at most 31. */
export function grantableDates(facts: PlanFacts, today: string): string[] {
  const out = new Set(facts.publishedDates)
  const recalled = new Set(facts.recalledDates)
  return [...new Set(facts.postDates)]
    .filter(date => date >= today && !out.has(date) && !recalled.has(date))
    .sort()
    .slice(0, MAX_GRANT_DATES)
}

/** Days a system grant lives: until two days after its last date, at least 1, at most 30. */
export function grantLifetimeDays(today: string, lastDate: string): number {
  return Math.min(Math.max(daysBetween(today, lastDate) + EXPIRY_MARGIN_DAYS, 1), MAX_GRANT_DAYS)
}

/** True when any grant of the plan was ever revoked by a person or by a recall (not bookkeeping): that is final. */
export function hasFinalRevocation(grants: ReadonlyArray<Pick<AutoPublishAuthorization, 'revoked_at' | 'revoked_by_email'>>): boolean {
  return grants.some(grant => grant.revoked_at !== null && !HOUSEKEEPING_REVOKERS.has(grant.revoked_by_email ?? ''))
}

/**
 * What to do about the plan's existing grants. A revocation anywhere in the plan's history is final (the system never
 * re-grants over it) unless it was bookkeeping (`HOUSEKEEPING_REVOKERS`). A live grant is left alone. A grant that can
 * no longer act (expired, plan changed, abandoned unarmed) is replaced, whoever wrote it, because the client's
 * standing authorisation now covers the plan.
 */
function judgeExistingGrant(
  grants: ReadonlyArray<AutoPublishAuthorization>,
  facts: PlanFacts,
  now: Date,
): { ok: true; supersedeAuthId: string | null } | { ok: false; reason: string } {
  if (hasFinalRevocation(grants)) return { ok: false, reason: 'REVOKED' }
  const grant = grants[0] ?? null
  if (grant === null || grant.revoked_at !== null) return { ok: true, supersedeAuthId: null }
  const verdict = judgeAuthorization(grant, { planId: facts.planId, planRevision: facts.planRevision, reviewRevision: facts.reviewRevision, now })
  if (verdict.active) return { ok: false, reason: 'ALREADY_AUTHORIZED' }
  if (verdict.reason === 'NOT_ACTIVATED' && now.getTime() - Date.parse(grant.authorized_at) <= STALE_UNARMED_GRANT_MS) {
    return { ok: false, reason: 'GRANT_BEING_ARMED' }
  }
  return { ok: true, supersedeAuthId: grant.id }
}

/**
 * The next step for one plan. `grants` is every grant row of the plan, newest first (revoked or not).
 * Order: a person ever revoked it → skip for good; nothing left to send → skip; no ready receipt → write it; a
 * receipt that no longer matches → the system replaces it only when the system wrote it and nothing of the plan went
 * out or was recalled (the review changed after the receipt), otherwise a person has to look; then grant, unless a
 * grant is live.
 */
export function decideAutoGrant(input: {
  facts: PlanFacts
  grants: ReadonlyArray<AutoPublishAuthorization>
  today: string
  now: Date
}): AutoGrantStep {
  const { facts, today, now } = input
  if (hasFinalRevocation(input.grants)) return { action: 'skip', reason: 'REVOKED' }
  const dates = grantableDates(facts, today)
  if (dates.length === 0) return { action: 'skip', reason: 'NOTHING_TO_SEND' }
  if (facts.queueReceipt === 'none') return { action: 'queue', replaceRequestId: null }
  if (facts.queueReceipt === 'stale' && replaceableReceipt(facts)) return { action: 'queue', replaceRequestId: facts.systemReceiptRequestId }
  if (facts.queueReceipt !== 'current') return { action: 'skip', reason: `QUEUE_RECEIPT_${facts.queueReceipt.toUpperCase()}` }
  const existing = judgeExistingGrant(input.grants, facts, now)
  if (!existing.ok) return { action: 'skip', reason: existing.reason }
  return {
    action: 'grant',
    dates,
    expiresInDays: grantLifetimeDays(today, dates[dates.length - 1]),
    supersedeAuthId: existing.supersedeAuthId,
  }
}

/** A stale receipt the system may replace: written by the system, and nothing of the plan went out or was recalled. */
function replaceableReceipt(facts: PlanFacts): facts is PlanFacts & { systemReceiptRequestId: string } {
  return facts.systemReceiptRequestId !== null && facts.publishedDates.length === 0 && facts.recalledDates.length === 0
}
