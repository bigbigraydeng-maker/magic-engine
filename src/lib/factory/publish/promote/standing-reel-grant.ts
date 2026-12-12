/**
 * Reel scheduled go-public — the standing authorisation rules. Pure functions: no I/O, no `process.env`, no clock.
 *
 * Why (PM 2026-12-10/11): a Reel waited for a person to approve the whole week on the week card; when nobody did, it
 * never went public. A client may now let the system arm the same "go public on its day" grant the week card arms,
 * for every Reel that passes the existing gates (factory review checklist, on-camera consent, tour catalog re-check,
 * one draft only, content fingerprint). The executor re-runs all of them at the client's publish hour exactly as for a
 * week-card grant.
 *
 * One gate is added for system grants only (PM 2026-12-11: "可以带正脸，都应拿到客户的 consent"): the system never
 * arms a Reel in which the face check saw an identifiable person unless that work order records on-camera consent
 * covering the Facebook Page — and never one whose faces were not checked. Such a Reel stays with a person on the
 * week card. The executor checks it again before going public, so consent withdrawn after arming still stops it.
 *
 * Switches: per client `publishing_calendar_config.reel_auto_authorize = { enabled: true, basis: "<who said so>" }`
 * (default off; no basis = off), plus one global kill switch (`REEL_AUTO_AUTHORIZE_OFF`) that sends every client back
 * to the week card. Turning either off also stops grants already armed by the system (checked again when claiming).
 * Nothing here names a client or an industry.
 */
import { isAutoAuthorizeKilled } from '@/lib/social/story-lite/auto-authorize-rules'
import { identifiableFaceCount, readTalentConsent } from '@/lib/factory/talent-consent'
import type { ScheduledGrant } from './scheduled-grant'

/** Global kill switch. Unset, empty or 'false' = standing authorisation allowed; ANY other value = off. */
export const REEL_AUTO_AUTHORIZE_KILL_ENV = 'REEL_AUTO_AUTHORIZE_OFF'
/** Who the grant says authorised it: never a person's address. */
export const REEL_STANDING_AUTHORIZER = 'system:reel-auto-authorize'
/** card_run_id of a standing grant (a week-card grant carries the card run id instead). */
export const REEL_STANDING_SOURCE = 'standing:reel-auto-authorize'
/** Only Reels due today or within this many NZ days ahead are armed (each arm reads the Facebook draft once). */
export const STANDING_ARM_DAYS_AHEAD = 1

const MAX_BASIS_LENGTH = 300

export interface ReelAutoAuthorizeSettings {
  enabled: boolean
  /** The instruction the standing authorisation rests on. Null when off. */
  basis: string | null
}

const OFF: ReelAutoAuthorizeSettings = { enabled: false, basis: null }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** On only when `enabled === true` AND a non-empty basis (≤ 300 characters) says why. Anything else is off. */
export function readReelAutoAuthorize(calendarConfig: unknown): ReelAutoAuthorizeSettings {
  if (!isRecord(calendarConfig)) return OFF
  const section = calendarConfig.reel_auto_authorize
  if (!isRecord(section) || section.enabled !== true) return OFF
  const basis = typeof section.basis === 'string' ? section.basis.trim() : ''
  if (basis.length === 0 || basis.length > MAX_BASIS_LENGTH) return OFF
  return { enabled: true, basis }
}

/** True when this client's Reels may be armed (and, once armed, claimed) by the system right now. */
export function standingReelAllowed(calendarConfig: unknown, killEnv: string | undefined): boolean {
  return readReelAutoAuthorize(calendarConfig).enabled && !isAutoAuthorizeKilled(killEnv)
}

/**
 * Who may stand behind a grant at claim time. A person's grant: still a global admin. A system grant: only while this
 * client's standing authorisation is still on — so switching it off stops grants already armed.
 */
export function grantApprover(isAdmin: (email: string) => boolean, standingAllowed: boolean): (email: string) => boolean {
  return (email) => isAdmin(email) || (standingAllowed && email === REEL_STANDING_AUTHORIZER)
}

/** NZ calendar date `days` after `date` (both YYYY-MM-DD). */
export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00Z`) + days * 24 * 60 * 60 * 1000
  return new Date(t).toISOString().slice(0, 10)
}

/** Why a system grant must not stand behind this Reel; null = the face rule is met. */
export type FaceHold = 'consent_invalid' | 'faces_unchecked' | 'faces_need_consent'

/**
 * The face rule for system grants (see the file header). Fail-closed: an unreadable consent record or a Reel the face
 * check has not looked at is held. Consent counts only when granted for the Facebook Page (`facebook_organic`).
 */
export function standingFaceHold(order: { brief: unknown; output: unknown }): FaceHold | null {
  const consent = readTalentConsent(order.brief)
  if (consent === 'invalid') return 'consent_invalid'
  const faces = identifiableFaceCount(order.output)
  if (faces === null) return 'faces_unchecked'
  if (faces === 0) return null
  return consent !== null && consent.status === 'granted' && consent.scope.includes('facebook_organic') ? null : 'faces_need_consent'
}

export function isFaceHold(reason: string): reason is FaceHold {
  return reason === 'consent_invalid' || reason === 'faces_unchecked' || reason === 'faces_need_consent'
}

export type ArmSkip =
  | FaceHold | 'excluded_by_card' | 'no_publish_day' | 'day_passed' | 'too_far_ahead'
  | 'already_armed' | 'person_grant_kept' | 'revoked_by_person' | 'grant_in_progress' | 'grant_needs_person'

export type ArmDecision = { arm: true } | { arm: false; reason: ArmSkip }

const skip = (reason: ArmSkip): ArmDecision => ({ arm: false, reason })

/**
 * Whether the system may arm a grant for this Reel now. `fingerprint` is the content about to be armed; null = not
 * computed yet (the cheap pre-check before reading Facebook), in which case an armed system grant counts as armed.
 *
 * Never overrides a person: a person's armed grant stays as it is, and a revoked grant (only people revoke) is never
 * re-armed. Never touches a grant being executed or one that already ended (published, failed, missed): those are
 * the executor's or a person's to settle. A stale grant (content or day changed after arming) may be re-armed: the
 * new content goes through every gate again.
 */
export function standingArmDecision(input: {
  prior: ScheduledGrant | null
  publishOn: unknown
  today: string
  excluded: boolean
  /** The face rule's verdict for this Reel (standingFaceHold). */
  faceHold: FaceHold | null
  fingerprint: string | null
}): ArmDecision {
  const { prior, publishOn, today, excluded, faceHold, fingerprint } = input
  if (excluded) return skip('excluded_by_card')
  if (typeof publishOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(publishOn)) return skip('no_publish_day')
  if (publishOn < today) return skip('day_passed')
  if (publishOn > addDays(today, STANDING_ARM_DAYS_AHEAD)) return skip('too_far_ahead')
  if (faceHold) return skip(faceHold)
  if (!prior) return { arm: true }
  switch (prior.status) {
    case 'revoked': return skip('revoked_by_person')
    case 'claimed': return skip('grant_in_progress')
    case 'consumed': case 'consumed_manual': case 'unknown': case 'failed': case 'missed': return skip('grant_needs_person')
    case 'stale': return { arm: true }
    case 'armed':
      if (prior.authorized_by !== REEL_STANDING_AUTHORIZER) return skip('person_grant_kept')
      if (prior.publish_on === publishOn && (fingerprint === null || prior.fingerprint === fingerprint)) return skip('already_armed')
      return { arm: true }
  }
}

/** The grant the system writes: same shape as a week-card grant, authorised by the system on the client's basis. */
export function standingGrant(input: {
  orderId: string
  publishOn: string
  fingerprint: string
  catalogVersion: number | null
  now: Date
}): ScheduledGrant {
  return {
    status: 'armed', work_order_id: input.orderId, publish_on: input.publishOn, fingerprint: input.fingerprint,
    card_run_id: REEL_STANDING_SOURCE, authorized_by: REEL_STANDING_AUTHORIZER, authorized_at: input.now.toISOString(),
    catalog_version_at_approval: input.catalogVersion,
  }
}
