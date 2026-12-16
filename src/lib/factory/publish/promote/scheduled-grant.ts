import { isoDate, nzCalendar } from '@/lib/social/week-pack/cadence'

export const SCHEDULED_GRANT_KEY = 'scheduled_go_public'
/** How long an executor may hold a claimed grant before it is treated as interrupted. */
export const SCHEDULED_CLAIM_LEASE_MS = 10 * 60 * 1000

export type ScheduledGrantStatus =
  | 'armed' | 'claimed' | 'consumed' | 'consumed_manual' | 'failed' | 'stale' | 'missed' | 'revoked' | 'unknown'

/**
 * Recorded when a system grant shows people without a consent record because the client switched that check off
 * (standing-reel-grant.ts): what the face check saw, what consent record existed, and whose word it rests on.
 */
export interface FaceWaiver {
  /** Identifiable people the face check counted; 'not_checked' when it never looked (never written as 0). */
  faces_seen: number | 'not_checked'
  consent_record: 'none' | 'granted'
  basis: string
}

export interface ScheduledGrant {
  status: ScheduledGrantStatus
  work_order_id: string
  publish_on: string          // YYYY-MM-DD, NZ calendar date approved for publishing
  fingerprint: string         // content fingerprint the approver previewed (no catalog version)
  card_run_id: string
  authorized_by: string       // approver email (global admin)
  authorized_at: string       // ISO
  catalog_version_at_approval: number | null
  /**
   * Set only when the week card's 「同意这一周」 approved this film (PM 2026-12-07 「跟」): that click also nodded
   * YouTube for this film, so once Facebook really goes public at its hour, YouTube follows (its own checks still
   * decide). Bound to the week card run that was clicked. Absent = YouTube does not follow.
   */
  youtube_follows?: { week_card_run_id: string }
  /** System grants only: armed or published with the face check switched off for this client. */
  face_waiver?: FaceWaiver
  attempt_id?: string
  claimed_at?: string
  executed_by?: string
  reason?: string
  updated_at?: string
}

const STATUSES: readonly ScheduledGrantStatus[] = [
  'armed', 'claimed', 'consumed', 'consumed_manual', 'failed', 'stale', 'missed', 'revoked', 'unknown',
]

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

function isStatus(v: unknown): v is ScheduledGrantStatus {
  return typeof v === 'string' && (STATUSES as readonly string[]).includes(v)
}

function readFollows(v: unknown): { week_card_run_id: string } | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const run = (v as Record<string, unknown>).week_card_run_id
  return isNonEmptyString(run) ? { week_card_run_id: run } : null
}

function readFaceWaiver(v: unknown): FaceWaiver | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const { faces_seen, consent_record, basis } = v as Record<string, unknown>
  const counted = typeof faces_seen === 'number' && Number.isInteger(faces_seen) && faces_seen >= 0
  if (!counted && faces_seen !== 'not_checked') return null
  if (consent_record !== 'none' && consent_record !== 'granted') return null
  return isNonEmptyString(basis) ? { faces_seen: counted ? faces_seen : 'not_checked', consent_record, basis } : null
}

/** Reason on a system grant voided because a person had taken the Reel off (see isExcludedByCard). */
export const EXCLUDED_BY_CARD = 'excluded_by_card'

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * A person took this reel off: it must never be approved from the list again, nor go public on a system grant.
 * Anything written there counts, even in the wrong shape: the mark can be typed by hand, and a slip must not let a
 * Reel somebody meant to stop go public.
 */
export function isExcludedByCard(brief: unknown): boolean {
  const pack = isRecord(brief) ? brief.weekly_pack : null
  const mark = isRecord(pack) ? pack.excluded_by_card : null
  return mark !== undefined && mark !== null && mark !== false
}

/** The grant with this waiver recorded, or with none (an earlier one no longer applies). */
export function withFaceWaiver(grant: ScheduledGrant, waiver: FaceWaiver | null): ScheduledGrant {
  const { face_waiver: _earlier, ...rest } = grant
  return waiver ? { ...rest, face_waiver: waiver } : rest
}

/** Reads the grant stored under SCHEDULED_GRANT_KEY in a traffic-row payload; null when absent or malformed. */
export function readGrant(payload: Record<string, unknown>): ScheduledGrant | null {
  const raw = payload[SCHEDULED_GRANT_KEY]
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (!isStatus(r.status)) return null
  if (!isNonEmptyString(r.work_order_id)) return null
  if (!isNonEmptyString(r.publish_on) || !DATE_RE.test(r.publish_on)) return null
  if (!isNonEmptyString(r.fingerprint)) return null
  if (!isNonEmptyString(r.card_run_id)) return null
  if (!isNonEmptyString(r.authorized_by)) return null
  if (!isNonEmptyString(r.authorized_at)) return null
  const cv = r.catalog_version_at_approval
  if (cv !== undefined && cv !== null && typeof cv !== 'number') return null
  const grant: ScheduledGrant = {
    status: r.status,
    work_order_id: r.work_order_id,
    publish_on: r.publish_on,
    fingerprint: r.fingerprint,
    card_run_id: r.card_run_id,
    authorized_by: r.authorized_by,
    authorized_at: r.authorized_at,
    catalog_version_at_approval: typeof cv === 'number' ? cv : null,
  }
  const follows = readFollows(r.youtube_follows)
  if (follows) grant.youtube_follows = follows
  const faceWaiver = readFaceWaiver(r.face_waiver)
  if (faceWaiver) grant.face_waiver = faceWaiver
  if (typeof r.attempt_id === 'string') grant.attempt_id = r.attempt_id
  if (typeof r.claimed_at === 'string') grant.claimed_at = r.claimed_at
  if (typeof r.executed_by === 'string') grant.executed_by = r.executed_by
  if (typeof r.reason === 'string') grant.reason = r.reason
  if (typeof r.updated_at === 'string') grant.updated_at = r.updated_at
  return grant
}

/** Returns a copy of payload with the grant set (other keys untouched). */
export function withGrant(payload: Record<string, unknown>, grant: ScheduledGrant): Record<string, unknown> {
  return { ...payload, [SCHEDULED_GRANT_KEY]: grant }
}

/** NZ calendar date (YYYY-MM-DD) for an instant. */
export function nzToday(now: Date): string {
  return isoDate(nzCalendar(now))
}

export type GrantCheck =
  | { ok: true }
  | { ok: false; next: ScheduledGrantStatus | null; reason: string }

/**
 * Checks a grant on the LATEST payload right before claiming. All must hold:
 * status 'armed'; grant.publish_on === currentPublishOn === today; grant.fingerprint === currentFingerprint;
 * isApprover(grant.authorized_by) is still true.
 */
export function checkGrant(args: {
  grant: ScheduledGrant | null
  today: string
  currentPublishOn: string | null
  currentFingerprint: string
  isApprover: (email: string) => boolean
}): GrantCheck {
  const { grant, today, currentPublishOn, currentFingerprint, isApprover } = args
  if (!grant) return { ok: false, next: null, reason: 'no_grant' }
  if (grant.status !== 'armed') return { ok: false, next: null, reason: `grant_${grant.status}` }
  if (grant.publish_on < today) return { ok: false, next: 'missed', reason: 'missed_day' }
  if (grant.publish_on > today) return { ok: false, next: null, reason: 'not_today' }
  if (currentPublishOn !== grant.publish_on) return { ok: false, next: 'stale', reason: 'publish_day_changed' }
  if (currentFingerprint !== grant.fingerprint) return { ok: false, next: 'stale', reason: 'content_changed' }
  if (!isApprover(grant.authorized_by)) return { ok: false, next: 'stale', reason: 'approver_not_admin' }
  return { ok: true }
}

/** Grant moved to 'claimed' for one executor attempt. */
export function claimedGrant(grant: ScheduledGrant, attemptId: string, executedBy: string, now: Date): ScheduledGrant {
  return {
    ...grant,
    status: 'claimed',
    attempt_id: attemptId,
    claimed_at: now.toISOString(),
    executed_by: executedBy,
    updated_at: now.toISOString(),
  }
}

/** A claimed grant whose lease ran out (the executor died part-way). */
export function isLeaseExpired(grant: ScheduledGrant, now: Date): boolean {
  if (grant.status !== 'claimed') return false
  if (!grant.claimed_at) return false
  const claimedMs = Date.parse(grant.claimed_at)
  if (Number.isNaN(claimedMs)) return false
  return claimedMs + SCHEDULED_CLAIM_LEASE_MS <= now.getTime()
}

const REVOCABLE: readonly ScheduledGrantStatus[] = ['armed', 'stale', 'missed', 'failed', 'unknown']

/** Any non-terminal grant can be revoked by a person; terminal ones (consumed / consumed_manual / revoked) cannot. Returns the new grant or null when there is nothing to revoke. */
export function revokedGrant(grant: ScheduledGrant | null, by: string, now: Date): ScheduledGrant | null {
  if (!grant) return null
  if (!REVOCABLE.includes(grant.status)) return null
  return grantWithStatus(grant, 'revoked', `revoked_by:${by}`, now)
}

/** Grant with a new status and reason (updated_at = now). */
export function grantWithStatus(grant: ScheduledGrant, status: ScheduledGrantStatus, reason: string, now: Date): ScheduledGrant {
  return { ...grant, status, reason, updated_at: now.toISOString() }
}

/** NZ hour a client's approved reels go public. */
export const DEFAULT_PUBLISH_HOUR = 18

/** Reads publishing_calendar_config.weekly_pack.publish_hour (integer 0-23); the argument IS that calendar config. */
export function publishHourOf(calendarConfig: unknown): number {
  const rec = (v: unknown): Record<string, unknown> | null =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  const hour = rec(rec(calendarConfig)?.weekly_pack)?.publish_hour
  return typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_PUBLISH_HOUR
}

/** Grant reason when the reel went public but its first comment (the booking link) failed; the to-do reads it. */
export const FIRST_COMMENT_FAILED = 'first_comment_failed'
