/**
 * Whether this client's image posts may really go out.
 * A weekly card is stored by the Monday of its week. A post is not linked to a
 * card, so the card is the one whose Monday–Sunday contains the scheduled date.
 * The planning week (next Monday, or the one after) is not used here.
 * Anything other than a confirmed card for that week refuses the send.
 *
 * Per-client waiver: `publishing_calendar_config.image_post_week_plan_waiver = { enabled: true, basis: "<who said so>" }`
 * (default off; no basis = off). With it on, a missing or not-yet-decided card no longer refuses the send: each post
 * still has to pass its own review, queue receipt and every other publish gate. Still refused with it on: a week
 * whose card was declined (any row for that week, so a re-drafted plan does not undo it), a week the system put on
 * hold (status 'held'), and any failed read. A send that passed only because of the waiver is written on the publish
 * receipt (`week_pack_waived`, with the basis). The brakes: remove the setting, revoke the auto-publish grant, or
 * take the client off DAILY_PLAN_AUTO_PUBLISH_CLIENTS. Only image posts read this gate. Nothing here names a client.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { addCalendarDays, isoDate } from '@/lib/social/week-pack/cadence'

import { hasDeclinedWeeklyPlan, readLatestWeeklyPlan, type StoredWeeklyPlan } from './db'

export type WeekPackApprovalRead = 'approved' | 'waived' | 'unapproved' | 'missing' | 'unreadable'

const MAX_WAIVER_BASIS_LENGTH = 300

/** On only when `enabled === true` AND a non-empty basis (≤ 300 characters) says why. Anything else is off. */
export function readWeekPlanWaiver(calendarConfig: unknown): { enabled: boolean; basis: string | null } {
  const off = { enabled: false, basis: null }
  if (!isRecord(calendarConfig)) return off
  const section = calendarConfig.image_post_week_plan_waiver
  if (!isRecord(section) || section.enabled !== true) return off
  const basis = typeof section.basis === 'string' ? section.basis.trim() : ''
  if (basis.length === 0 || basis.length > MAX_WAIVER_BASIS_LENGTH) return off
  return { enabled: true, basis }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function weekPackApprovalRead(
  found: StoredWeeklyPlan | null | 'unreadable',
  waived = false,
): WeekPackApprovalRead {
  if (found === 'unreadable') return 'unreadable'
  if (found?.approval?.status === 'confirmed') return 'approved'
  // A declined card is a decision about that week: the waiver never overrides it.
  if (found?.approval?.status === 'declined') return 'unapproved'
  // The system held this week (e.g. publishing authorisation lost): the waiver never overrides a hold.
  if (found?.plan?.status === 'held') return 'unapproved'
  if (waived) return 'waived'
  if (found === null) return 'missing'
  return 'unapproved'
}

export function weekPackSkipReason(read: WeekPackApprovalRead): string | null {
  if (read === 'approved' || read === 'waived') return null
  if (read === 'missing') return 'WEEK_PACK_MISSING'
  if (read === 'unreadable') return 'WEEK_PACK_UNREADABLE'
  return 'WEEK_PACK_NOT_APPROVED'
}

/** Monday of the Monday–Sunday that contains a YYYY-MM-DD scheduled date. */
export function weekStartOfScheduledDate(scheduledDate: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(scheduledDate)
  if (!match) return null
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const utc = new Date(Date.UTC(year, month - 1, day))
  if (utc.getUTCFullYear() !== year || utc.getUTCMonth() + 1 !== month || utc.getUTCDate() !== day) return null
  const weekday = utc.getUTCDay() === 0 ? 7 : utc.getUTCDay()
  return isoDate(addCalendarDays(year, month, day, 1 - weekday))
}

export interface WeekPackDecision {
  read: WeekPackApprovalRead
  /** The waiver's recorded reason; set only when `read` is 'waived'. */
  basis: string | null
}

export async function lookupWeekPackDecision(
  db: SupabaseClient,
  clientId: string,
  scheduledDate: string,
): Promise<WeekPackDecision> {
  try {
    const weekStart = weekStartOfScheduledDate(scheduledDate)
    if (!weekStart) return { read: 'unreadable', basis: null }
    const waiver = await readClientWaiver(db, clientId)
    const found = await readLatestWeeklyPlan(db, clientId, weekStart)
    const read = weekPackApprovalRead(found, waiver.enabled)
    if (read !== 'waived') return { read, basis: null }
    const declined = await hasDeclinedWeeklyPlan(db, clientId, weekStart)
    if (declined === 'unreadable') return { read: 'unreadable', basis: null }
    if (declined) return { read: 'unapproved', basis: null }
    return { read, basis: waiver.basis }
  } catch {
    return { read: 'unreadable', basis: null }
  }
}

export async function lookupWeekPackApproval(
  db: SupabaseClient,
  clientId: string,
  scheduledDate: string,
): Promise<WeekPackApprovalRead> {
  return (await lookupWeekPackDecision(db, clientId, scheduledDate)).read
}

/** Fail-closed: a failed or odd read counts as "no waiver", so the card is still required. */
async function readClientWaiver(db: SupabaseClient, clientId: string): Promise<{ enabled: boolean; basis: string | null }> {
  try {
    const { data, error } = await db.from('clients').select('publishing_calendar_config').eq('id', clientId).maybeSingle()
    if (error || !data) return { enabled: false, basis: null }
    return readWeekPlanWaiver((data as { publishing_calendar_config?: unknown }).publishing_calendar_config)
  } catch {
    return { enabled: false, basis: null }
  }
}
