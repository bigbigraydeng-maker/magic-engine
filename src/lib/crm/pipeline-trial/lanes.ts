/**
 * The pipeline trial page: every open guest in one of a few lanes, each lane with a time limit. Pure.
 *
 * This is a view on top of the follow-up groups (`followup-progress/groups.ts`), not a new judgement: a guest's
 * lane is a fixed mapping of the group `groupOf` already gave them, so this page and "跟进进度" never disagree on
 * who was contacted, who is with the AI, or who is waiting for a reply. The only things added here are the time
 * limits (how long a guest may sit in a lane) and the order of a lane's list.
 *
 * The "to quote" lane has no reliable signal in the data yet (no fact says "the guest asked for a quote and has
 * not had one"), so it is declared and shown as "not built yet" with no number. Nothing is guessed into it.
 *
 * Read only: nothing here sends, moves a stage or writes.
 */

import { contactCardTitle } from '@/lib/crm/display-name'
import type { FollowupGroup } from '@/lib/crm/followup-progress/groups'
import type { FollowupProgressDetail } from '@/lib/crm/followup-progress/load'

export const LANES = ['new_today', 'first_contact', 'staff', 'ai', 'to_quote', 'qualified'] as const
export type Lane = (typeof LANES)[number]

/** Every follow-up group has exactly one home: a lane, or "outside" (counted on its own line, never dropped). */
export const LANE_OF_GROUP: Record<FollowupGroup, Exclude<Lane, 'new_today' | 'to_quote'> | 'outside'> = {
  new_lead: 'first_contact',
  never_contacted: 'first_contact',
  awaiting_reply: 'staff',
  warm: 'staff',
  cold: 'staff',
  ai: 'ai',
  qualified: 'qualified',
  unknown_sender: 'outside',
  no_enquiry: 'outside',
  later: 'outside',
  no_contact_details: 'outside',
}

export interface LaneLimits {
  /** A guest who has never been contacted should get a first call within this many hours of the enquiry. */
  firstContactHours: number
  /** A guest who wrote or rang should be answered within this many hours. */
  replyHours: number
  /** A guest staff are following, or a qualified guest, should not go this many days without a staff contact. */
  quietDays: number
}

export const DEFAULT_LANE_LIMITS: LaneLimits = { firstContactHours: 24, replyHours: 24, quietDays: 14 }

/** fresh_first: guests still inside the limit come first, newest first (a new lead cools fast); the overdue follow. */
export type FirstContactOrder = 'fresh_first' | 'overdue_first'

export interface LaneRow {
  contactId: string
  name: string
  lane: Lane
  group: FollowupGroup
  /** The moment the limit is counted from; null when there is no such moment on record. */
  clockAt: string | null
  /** Past the lane's limit. A lane with no limit (the AI lane) is never overdue. */
  overdue: boolean
  /** One plain sentence: why the guest is here. Built only from dates on record. */
  why: string
}

export interface LaneSummary {
  lane: Lane
  total: number
  overdue: number
  /** false = the lane exists in the flow but cannot be counted from today's data. */
  available: boolean
}

export interface PipelineTrial {
  lanes: LaneSummary[]
  rows: LaneRow[]
  /** Open guests that sit in no lane, by group. */
  outside: Partial<Record<FollowupGroup, number>>
  outsideTotal: number
}

const HOUR_MS = 3_600_000
const DAY_MS = 86_400_000

function ms(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null
  const n = Date.parse(iso)
  return Number.isFinite(n) ? n : null
}

function ago(at: number, now: number): string {
  const d = Math.floor((now - at) / DAY_MS)
  if (d >= 1) return `${d} 天前`
  const h = Math.floor((now - at) / HOUR_MS)
  return h >= 1 ? `${h} 小时前` : '刚刚'
}

interface Dates { lastEnquiryAt: string | null; lastGuestMessageAt: string | null; lastStaffAt: string | null }

function firstContactRow(d: Dates, now: number, dayStartMs: number, limits: LaneLimits): Pick<LaneRow, 'lane' | 'clockAt' | 'overdue' | 'why'> {
  const enquiry = ms(d.lastEnquiryAt)
  if (enquiry === null) return { lane: 'first_contact', clockAt: null, overdue: true, why: '填表时间没记录，还没人联系过' }
  const lane: Lane = enquiry >= dayStartMs ? 'new_today' : 'first_contact'
  return { lane, clockAt: d.lastEnquiryAt, overdue: now - enquiry > limits.firstContactHours * HOUR_MS, why: `${ago(enquiry, now)}填表，还没人联系过` }
}

function staffRow(group: FollowupGroup, d: Dates, now: number, limits: LaneLimits): Pick<LaneRow, 'lane' | 'clockAt' | 'overdue' | 'why'> {
  if (group === 'awaiting_reply') {
    const guest = ms(d.lastGuestMessageAt)
    if (guest === null) return { lane: 'staff', clockAt: null, overdue: true, why: '客人来过信或电话，之后没记录有人回' }
    return { lane: 'staff', clockAt: d.lastGuestMessageAt, overdue: now - guest > limits.replyHours * HOUR_MS, why: `客人 ${ago(guest, now)}来信或来电，之后没记录有人回` }
  }
  return quietRow('staff', d, now, limits)
}

function quietRow(lane: Lane, d: Dates, now: number, limits: LaneLimits): Pick<LaneRow, 'lane' | 'clockAt' | 'overdue' | 'why'> {
  const staff = ms(d.lastStaffAt)
  if (staff === null) return { lane, clockAt: null, overdue: true, why: '没有记录到员工联系过' }
  return { lane, clockAt: d.lastStaffAt, overdue: now - staff > limits.quietDays * DAY_MS, why: `上次有人打电话或发信是 ${ago(staff, now)}` }
}

function rowFor(group: FollowupGroup, d: Dates, now: number, dayStartMs: number, limits: LaneLimits): Pick<LaneRow, 'lane' | 'clockAt' | 'overdue' | 'why'> | null {
  const home = LANE_OF_GROUP[group]
  if (home === 'outside') return null
  if (home === 'first_contact') return firstContactRow(d, now, dayStartMs, limits)
  if (home === 'staff') return staffRow(group, d, now, limits)
  if (home === 'ai') return { lane: 'ai', clockAt: null, overdue: false, why: 'AI 跟进中，客人回话后会回到员工名单' }
  return quietRow('qualified', d, now, limits)
}

function at(r: LaneRow): number {
  return ms(r.clockAt) ?? 0
}

/** The order staff should work a lane in. Ties are broken by id so the order is stable. */
export function compareRows(order: FirstContactOrder): (a: LaneRow, b: LaneRow) => number {
  return (a, b) => {
    // Lanes first, so one sort orders the whole book and every lane's slice is in its own order.
    if (a.lane !== b.lane) return LANES.indexOf(a.lane) - LANES.indexOf(b.lane)
    const tie = a.contactId.localeCompare(b.contactId)
    if (a.lane === 'new_today' || a.lane === 'first_contact') {
      if (a.overdue !== b.overdue) return (a.overdue ? 1 : -1) * (order === 'fresh_first' ? 1 : -1)
      // Inside the limit: newest first. Overdue: fresh_first keeps the less cold ones on top; overdue_first the longest wait.
      return (a.overdue && order === 'overdue_first' ? at(a) - at(b) : at(b) - at(a)) || tie
    }
    if (a.lane === 'staff') {
      const aw = a.group === 'awaiting_reply'
      const bw = b.group === 'awaiting_reply'
      // A guest who spoke and has no answer comes before any quiet guest; among them the latest to speak first.
      if (aw !== bw) return aw ? -1 : 1
      if (aw) return at(b) - at(a) || tie
    }
    // Quiet guests: the one nobody has touched for longest first (no contact on record = 0 = first).
    return at(a) - at(b) || tie
  }
}

export function buildPipelineTrial(
  detail: Pick<FollowupProgressDetail, 'verdicts' | 'dates'>,
  names: ReadonlyMap<string, string | null>,
  now: Date,
  dayStartMs: number,
  limits: LaneLimits = DEFAULT_LANE_LIMITS,
  order: FirstContactOrder = 'fresh_first',
): PipelineTrial {
  const nowMs = now.getTime()
  const rows: LaneRow[] = []
  const outside: Partial<Record<FollowupGroup, number>> = {}
  let outsideTotal = 0
  for (const [id, v] of detail.verdicts) {
    if (!v.inScope) continue
    const d = detail.dates.get(id) ?? { lastEnquiryAt: null, lastGuestMessageAt: null, lastStaffAt: null }
    const r = rowFor(v.group, d, nowMs, dayStartMs, limits)
    if (r === null) {
      outside[v.group] = (outside[v.group] ?? 0) + 1
      outsideTotal += 1
      continue
    }
    rows.push({ contactId: id, name: contactCardTitle(names.get(id)), group: v.group, ...r })
  }
  rows.sort(compareRows(order))
  const lanes: LaneSummary[] = LANES.map((lane) => {
    const mine = rows.filter((r) => r.lane === lane)
    return { lane, total: mine.length, overdue: mine.filter((r) => r.overdue).length, available: lane !== 'to_quote' }
  })
  return { lanes, rows, outside, outsideTotal }
}

/** The lane named in the URL, or null. */
export function parseLane(v: string | string[] | undefined): Lane | null {
  const one = Array.isArray(v) ? v[0] : v
  return (LANES as readonly string[]).includes(one ?? '') ? (one as Lane) : null
}

/** In-scope guest ids (every lane and "outside"): the names the page needs. */
export function laneMemberIds(detail: Pick<FollowupProgressDetail, 'verdicts'>): string[] {
  const ids: string[] = []
  for (const [id, v] of detail.verdicts) if (v.inScope && LANE_OF_GROUP[v.group] !== 'outside') ids.push(id)
  return ids
}

export interface LaneMeta {
  label: string
  /** The time limit, in the staff's words. */
  rule: string
  /** What "overdue" means on this lane's badge; null = the lane has no limit. */
  overdueLabel: string | null
}

/** Wording per lane. Neutral: no client's product and no stage key. The qualified lane's own name comes from the client's stage list on the page. */
export function laneMeta(limits: LaneLimits = DEFAULT_LANE_LIMITS): Record<Lane, LaneMeta> {
  return {
    new_today: { label: '今天进来，还没人联系', rule: `${limits.firstContactHours} 小时内打第一通电话`, overdueLabel: null },
    first_contact: { label: '等第一次联系', rule: `${limits.firstContactHours} 小时内打第一通电话`, overdueLabel: `超过 ${limits.firstContactHours} 小时` },
    staff: { label: '人工在跟', rule: `客人来信 ${limits.replyHours} 小时内回；别超过 ${limits.quietDays} 天没人联系`, overdueLabel: '超时' },
    ai: { label: 'AI 跟进中', rule: '客人回话后会回到员工名单', overdueLabel: null },
    to_quote: { label: '待报价', rule: '系统现在还分不出谁在等报价，下一步做', overdueLabel: null },
    qualified: { label: '意向高，还没成交', rule: `别超过 ${limits.quietDays} 天没人联系`, overdueLabel: `${limits.quietDays} 天没人联系` },
  }
}
