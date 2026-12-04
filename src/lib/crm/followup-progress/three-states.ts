/**
 * The three follow-up states every guest is in (PM 2026-12-04 「定」): ring them, keep in touch by letter, or booked.
 * Two side buckets sit next to them: trade partners, and guests nobody follows up. Pure: no database code.
 *
 * - call:   the guest reacted in the last `hotDays` days (wrote or rang, messaged, clicked a mail of ours, filled or
 *           re-filled a form) and nobody has handled it yet. Handled = a system call of `talkSeconds` or more after the
 *           reaction, or `handledDials` system calls after it, or (when the reaction was a message) a personal reply.
 * - letter: every other open guest who enquired or was moved on by staff, and booked guests back from the trip for
 *           more than `returnGraceDays` days.
 * - booked: an active booking, or a won / after-sale stage, until `returnGraceDays` after the inferred return.
 * - trade:  the client's own trade-partner domains (`contactKindOf`).
 * - out:    do not contact, a closed stage, no email and no phone, the client's own staff, system and test senders.
 *
 * The return date is inferred because staff do not mark a trip as done: the departure's return date, else the
 * departure date plus the tour's length, else `defaultTourDays`.
 *
 * Nothing here names a client, a stage key or an industry: stages are read through the client's own marketing
 * actions, trade partners through the client's own domain list.
 */

import type { MarketingAction } from '@/lib/crm/pipeline'

export const THREE_STATES = ['call', 'letter', 'booked', 'trade', 'out'] as const
export type ThreeState = (typeof THREE_STATES)[number]

export const CALL_GROUPS = ['responded', 'new_enquiry', 'second_attempt'] as const
export type CallGroup = (typeof CALL_GROUPS)[number]

export type ReactionKind = 'message' | 'form' | 'form_again' | 'click'

export interface ThreeStateConfig {
  hotDays: number
  talkSeconds: number
  handledDials: number
  returnGraceDays: number
  defaultTourDays: number
}

export const DEFAULT_THREE_STATE_CONFIG: ThreeStateConfig = { hotDays: 7, talkSeconds: 60, handledDials: 2, returnGraceDays: 30, defaultTourDays: 21 }

/** One touch, already classified by the loader with the shared judgements. */
export interface StateTouch {
  at: string
  /** The guest's own words: a reply, a call in, a message. */
  guestMessage: boolean
  /** An enquiry form. */
  form: boolean
  /** A click on a mail of ours. */
  click: boolean
  /** A call our telephony system placed; `talkSeconds` null when it did not record one. */
  systemDial: { talkSeconds: number | null } | null
  /** A personal message from our side (not a call, not a typed note, not a machine). */
  personalReply: boolean
}

/** One booked trip: departure date, and the return date or the tour length when known. */
export interface Trip { departOn: string; returnOn: string | null; tourDays: number | null }

export interface StateFacts {
  doNotContact: boolean
  /** The client's own staff, a system or test sender, or a sender that does not look like an enquiry. */
  notGuest: boolean
  trade: boolean
  hasEmail: boolean
  hasPhone: boolean
  hasActiveBooking: boolean
  stageAction: MarketingAction | null
  stageTerminal: boolean
  /** Staff moved the guest past the untouched stages. */
  stageProgressed: boolean
  trips: Trip[]
  touches: StateTouch[]
}

export interface StateVerdict {
  state: ThreeState
  /** Set only for `call`. */
  callGroup: CallGroup | null
  /** When the guest last reacted; null = never. */
  reactedAt: string | null
  /** System calls placed since that reaction. */
  dialsSince: number
}

const DAY_MS = 86_400_000

function ms(iso: string): number {
  const n = Date.parse(iso)
  return Number.isFinite(n) ? n : 0
}

/** The guest's latest reaction and what kind it was. A form counts as "again" when it is not the first form. */
export function latestReaction(touches: readonly StateTouch[]): { at: string; kind: ReactionKind } | null {
  let best: { at: string; kind: ReactionKind } | null = null
  let forms = 0
  for (const t of [...touches].sort((a, b) => ms(a.at) - ms(b.at))) {
    if (t.form) forms += 1
    const kind: ReactionKind | null = t.form ? (forms > 1 ? 'form_again' : 'form') : t.guestMessage ? 'message' : t.click ? 'click' : null
    if (kind !== null && (best === null || ms(t.at) >= ms(best.at))) best = { at: t.at, kind }
  }
  return best
}

/** Was the reaction handled: talked long enough, rung enough times, or (for a message) answered in person. */
export function handledSince(touches: readonly StateTouch[], r: { at: string; kind: ReactionKind }, cfg: ThreeStateConfig): { handled: boolean; dials: number } {
  const after = touches.filter((t) => ms(t.at) > ms(r.at))
  const dials = after.filter((t) => t.systemDial !== null)
  const talked = dials.some((t) => (t.systemDial?.talkSeconds ?? 0) >= cfg.talkSeconds)
  const replied = r.kind === 'message' && after.some((t) => t.personalReply)
  return { handled: talked || dials.length >= cfg.handledDials || replied, dials: dials.length }
}

function addDays(day: string, n: number): string {
  return new Date(ms(`${day.slice(0, 10)}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
}

/** A trip still ahead (or under way), or the latest return date among the trips already done. */
export function tripStatus(trips: readonly Trip[], today: string, cfg: ThreeStateConfig): { ahead: boolean; lastReturn: string | null } {
  let lastReturn: string | null = null
  for (const t of trips) {
    const ret = t.returnOn ?? addDays(t.departOn, t.tourDays ?? cfg.defaultTourDays)
    if (ret >= today) return { ahead: true, lastReturn: null }
    if (lastReturn === null || ret > lastReturn) lastReturn = ret
  }
  return { ahead: false, lastReturn }
}

function bookedState(f: StateFacts, now: Date, cfg: ThreeStateConfig): ThreeState {
  const { ahead, lastReturn } = tripStatus(f.trips, now.toISOString().slice(0, 10), cfg)
  if (ahead || lastReturn === null) return 'booked'
  if ((now.getTime() - ms(`${lastReturn}T00:00:00Z`)) / DAY_MS <= cfg.returnGraceDays) return 'booked'
  return f.hasEmail ? 'letter' : 'out'
}

function callGroupOf(kind: ReactionKind, dials: number): CallGroup {
  if (dials === 1) return 'second_attempt'
  return kind === 'form' ? 'new_enquiry' : 'responded'
}

function verdict(state: ThreeState, reaction: { at: string } | null, dials = 0, callGroup: CallGroup | null = null): StateVerdict {
  return { state, callGroup, reactedAt: reaction?.at ?? null, dialsSince: dials }
}

/** The guest's state today. First match wins, in this order. */
export function threeStateOf(f: StateFacts, now: Date, cfg: ThreeStateConfig = DEFAULT_THREE_STATE_CONFIG): StateVerdict {
  const r = latestReaction(f.touches)
  if (f.doNotContact) return verdict('out', r)
  if (f.hasActiveBooking || f.stageAction === 'won' || f.stageAction === 'postsale') return verdict(bookedState(f, now, cfg), r)
  if (f.stageTerminal || f.stageAction === 'suppress') return verdict('out', r)
  if (!f.hasEmail && !f.hasPhone) return verdict('out', r)
  if (f.notGuest) return verdict('out', r)
  if (f.trade) return verdict('trade', r)
  if (r !== null && (now.getTime() - ms(r.at)) / DAY_MS <= cfg.hotDays && (f.hasPhone || r.kind === 'message')) {
    const h = handledSince(f.touches, r, cfg)
    if (!h.handled) return verdict('call', r, h.dials, callGroupOf(r.kind, h.dials))
  }
  const enquired = f.touches.some((t) => t.form)
  if (enquired || f.stageProgressed) return verdict(f.hasEmail ? 'letter' : 'out', r)
  return verdict('out', r)
}

export type ThreeStateCounts = Record<ThreeState, number>

export function countThreeStates(verdicts: Iterable<StateVerdict>): ThreeStateCounts {
  const out = Object.fromEntries(THREE_STATES.map((s) => [s, 0])) as ThreeStateCounts
  for (const v of verdicts) out[v.state] += 1
  return out
}
