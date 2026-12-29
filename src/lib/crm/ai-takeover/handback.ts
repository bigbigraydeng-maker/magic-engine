/**
 * Who follows this guest up now: staff, the AI, or nobody until a date? Pure part: what fixed facts decide on their
 * own, whether the guest's record must be read (handback-judge.ts reads it), and what two readings add up to.
 *
 * PM 2026-12-24 ("改简单"): the guest is waiting for us, was quoted or booked → staff, reported after 48 h without an
 * answer; talked and quiet for N days → the AI; asked to be left until later → that date. Judged from the whole
 * record (mail, chat, calls, staff notes, newsletters), never from word lists.
 * Newsletters, opens, auto-replies and machine sends are activity of neither side.
 */

import { buildTouchpointLike } from '@/lib/crm/contact-model'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { isStaffPersonalMail } from '@/lib/crm/staff-personal-mail'
import { isAutoReply } from '@/lib/microsoft/auto-reply'
import { SOURCE as CALLBACK_FORM } from '@/lib/crm/site-actions/source'
import type { CameBackRow } from './came-back'
import { callReach, isSystemCall } from './call-reach'

/** Facts that decide without reading anything. */
export type HandbackHold = 'not_retail' | 'not_eligible' | 'booked' | 'quoted' | 'no_email' | 'declined' | 'callback' | 'staff_kept' | 'never_talked' | 'too_soon' | 'unreadable'

export interface HandbackTouch extends CameBackRow { id: string }

export interface HandbackInput {
  now: Date
  doNotContact: boolean
  /** Stage and snooze allow follow-up (the catalogue line's own eligibility). */
  eligible: boolean
  booked: boolean
  /** In one of the client's qualified stages (quoted and after). */
  qualifiedStage: boolean
  /** An end customer: not the client's own staff, not trade. */
  retail: boolean
  hasEmail: boolean
  /** When a person (not the system) last took the guest back from the AI. */
  staffTookBackAt: string | null
  touches: readonly HandbackTouch[]
}

export interface HandbackConfig { quietDays: number; waitingHours: number }
export const DEFAULT_HANDBACK_CONFIG: HandbackConfig = { quietDays: 7, waitingHours: 48 }

/**
 * 'handback' = quiet long enough: staff, AI or later? 'waiting' = the guest had the last word: are they waiting for us?
 * (also asked for quoted and booked guests, who stay with staff whatever the answer).
 */
export type HandbackGate =
  | { ask: 'handback' | 'waiting'; lastActivityAt: string; guestLastAt: string | null }
  | { hold: HandbackHold }

const HOUR_MS = 3_600_000
/** A bounce this soon after our mail is about that mail. */
const BOUNCE_MS = 24 * HOUR_MS
const BOUNCE = /^\s*(?:undeliverable\s*:|delivery status notification|mail delivery (?:failed|failure|sub)|delivery (?:has )?failed|delivery failure|returned mail\s*:|failure notice)/i
const ANSWER = /^\s*(?:re|fw|fwd|回复|答复|转发)\s*[:：]/i
const subjectOf = (t: Pick<HandbackTouch, 'metadata'>) => (typeof t.metadata?.subject === 'string' ? t.metadata.subject : '')

/** Our mail did not reach the guest. */
const isBounce = (t: Pick<HandbackTouch, 'channel' | 'direction' | 'metadata'>) => t.channel === 'email' && t.direction === 'outbound' && BOUNCE.test(subjectOf(t))

/**
 * An out-of-office answer or a bounce: nobody wrote it. Only mails on our side are judged by their subject; the sync
 * files them there. A guest's mail is always the guest's, and "Re: Automatic reply" was typed by somebody.
 */
export function isMachineMail(t: Pick<HandbackTouch, 'channel' | 'direction' | 'metadata'>): boolean {
  return isBounce(t) || (t.channel === 'email' && t.direction === 'outbound' && !ANSWER.test(subjectOf(t)) && isAutoReply(subjectOf(t)))
}

/** A person of ours wrote the guest from another address; the sync files it as `automated` with that sender. */
export function isColleagueMail(t: Pick<HandbackTouch, 'channel' | 'direction' | 'metadata'>): boolean {
  return t.channel === 'email' && t.direction === 'outbound' && typeof t.metadata?.staff_sender === 'string' && !isMachineMail(t)
}

const FORMS: ReadonlySet<string> = new Set(['meta_lead_form', 'web_form'])

interface Times { activity: number; guest: number; guestWord: number; ours: number; callback: number; declined: boolean; talked: boolean }

function readTimes(input: HandbackInput): Times | null {
  const t: Times = { activity: -Infinity, guest: -Infinity, guestWord: -Infinity, ours: -Infinity, callback: -Infinity, declined: false, talked: false }
  let oursBefore = -Infinity
  for (const row of [...input.touches].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at))) {
    const at = Date.parse(row.occurred_at)
    if (Number.isNaN(at) || at > input.now.getTime() + 5 * 60_000) return null
    // The mail before it never arrived: it answered nobody.
    if (isBounce(row) && at - t.ours <= BOUNCE_MS) t.ours = oursBefore
    const like = buildTouchpointLike({ contact_id: '', channel: row.channel, direction: row.direction, occurred_at: row.occurred_at, source: row.source, raw: row.raw, metadata: row.metadata })
    if (row.source === 'mailchimp' || like.engagement || like.action || isMachineMail(row)) continue
    const colleague = isColleagueMail(row)
    if (isAutomatedTouch(row.source, row.metadata) && !colleague) continue
    if (like.outcome === 'not_interested' || like.callStance === 'not_interested') t.declined = true
    if (like.callbackAt) t.callback = Math.max(t.callback, Date.parse(like.callbackAt))
    t.activity = Math.max(t.activity, at)
    const systemCall = row.channel === 'phone' && isSystemCall(row.source)
    const reach = systemCall ? callReach(row.metadata) : 'not_reached'
    // `spoke` = known to have talked; an unknown call may have been a voicemail, so it answers nobody.
    const spoke = reach === 'reached'
    if (FORMS.has(row.channel)) {
      t.guest = Math.max(t.guest, at)
      // The web form has a message field; the advert form only ticks boxes. A call-back booked on the site waits once it is due.
      if (row.channel === 'web_form' && (row.source === CALLBACK_FORM ? !(Date.parse(like.callbackAt ?? '') > input.now.getTime()) : row.raw?.trim())) t.guestWord = Math.max(t.guestWord, at)
      continue
    }
    if (reach === 'unknown') t.talked = true
    if (spoke) t.talked = true
    if (row.direction === 'inbound') {
      t.guest = Math.max(t.guest, at)
      if (!spoke) { t.guestWord = Math.max(t.guestWord, at); t.talked = t.talked || row.channel !== 'phone' }
    } else if (spoke) t.guest = Math.max(t.guest, at)
    if (spoke || (row.direction === 'outbound' && (colleague || isStaffPersonalMail(row) || row.channel === 'whatsapp' || row.channel === 'messenger'))) { oursBefore = t.ours; t.ours = at }
  }
  return t
}

/** The last real contact with the guest, on either side, up to `untilIso` (newsletters and machine mail are not contact). */
export function lastContactAt(touches: readonly HandbackTouch[], untilIso: string): string | null {
  const until = new Date(untilIso)
  const t = readTimes({ now: until, doNotContact: false, eligible: true, booked: false, qualifiedStage: false, retail: true, hasEmail: true, staffTookBackAt: null, touches: touches.filter((x) => Date.parse(x.occurred_at) <= until.getTime()) })
  return t !== null && Number.isFinite(t.activity) ? new Date(t.activity).toISOString() : null
}

export function gateHandback(input: HandbackInput, cfg: HandbackConfig = DEFAULT_HANDBACK_CONFIG): HandbackGate {
  if (!input.retail) return { hold: 'not_retail' }
  if (input.doNotContact) return { hold: 'not_eligible' }
  const t = readTimes(input)
  if (t === null) return { hold: 'unreadable' }
  const fixed: HandbackHold | null = input.booked ? 'booked'
    : input.qualifiedStage ? 'quoted'
      : !input.eligible ? 'not_eligible'
        : t.declined ? 'declined'
          : !input.hasEmail ? 'no_email'
            : t.callback > t.ours && t.callback > input.now.getTime() - cfg.quietDays * 24 * HOUR_MS ? 'callback'
              // Taken back by a person: only something new from the guest puts the AI back in the picture.
              : input.staffTookBackAt !== null && !(Date.parse(input.staffTookBackAt) < t.guest) ? 'staff_kept'
                : null
  const now = input.now.getTime()
  const at = (ms: number): string | null => (Number.isFinite(ms) ? new Date(ms).toISOString() : null)
  const quiet = now - t.activity >= cfg.quietDays * 24 * HOUR_MS
  if (fixed === null && t.talked && quiet) return { ask: 'handback', lastActivityAt: new Date(t.activity).toISOString(), guestLastAt: at(t.guestWord) }
  if (t.guestWord > t.ours && now - t.guestWord >= cfg.waitingHours * HOUR_MS) return { ask: 'waiting', lastActivityAt: new Date(t.activity).toISOString(), guestLastAt: at(t.guestWord) }
  return { hold: fixed ?? (t.talked ? 'too_soon' : 'never_talked') }
}

/** One reading of the record. */
export interface Reading {
  who: 'staff' | 'ai' | 'later'
  /** One sentence for staff, in Chinese. */
  reason: string
  /** Not a guest of ours at all: a supplier, an advert, a colleague. */
  not_a_guest: boolean
  /** The guest asked or asked for something and nobody answered it. */
  guest_waiting: boolean
  /** Staff gave this guest a price for their own trip. */
  quoted: boolean
  said_no: boolean
  /** We said we would do something and the record does not show it done. */
  we_owe: boolean
  later_until: string | null
  /** The guest's own words the answer rests on, copied from the record. */
  quote: string
}

export type Outcome =
  | 'ai' | 'later'
  | 'waiting' | 'quoted' | 'declined' | 'we_owe' | 'not_a_guest'
  /** Both readings want a person, for a reason of their own (see `reason`). */
  | 'staff'
  /** Asked only whether they wait for us, and they do not. */
  | 'not_waiting'
  /** The two readings differ, or an answer has no words behind it: staff keeps the guest. */
  | 'unsure'

export interface Verdict { outcome: Outcome; reason: string; until: string | null }

const flat = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim()

/** The guest's own words in a rendered record (handback-record.ts): never our mails, never our labels. */
function guestWords(record: string, notes: boolean): string[] {
  return record.split('\n').flatMap((l) => {
    const line = l.replace(/^\[[^\]]*\] /, '')
    if (line.startsWith('CALL ')) return [...line.matchAll(/guest said "([^"]*)"/g)].map((m) => flat(m[1]))
    const own = /^GUEST mail, subject ".*?": (.*)$/.exec(line) ?? /^GUEST [^:]*: (.*)$/.exec(line) ?? (notes ? /^STAFF NOTE[^:]*: (.*)$/.exec(line) : null)
    // Our own labels stand in brackets behind the words.
    return own && !own[1].startsWith('(') ? [flat(own[1].split(/ \[(?:the rest is|only the start|typed between|result:|call-back date)/)[0])] : []
  })
}

/** Two readings of the same record → one verdict. Only agreement moves a guest away from staff. */
export function combineReadings(ask: 'handback' | 'waiting', a: Reading, b: Reading, record: string, today: string): Verdict {
  const both = (f: (r: Reading) => boolean) => f(a) && f(b)
  const either = (f: (r: Reading) => boolean) => f(a) || f(b)
  const says = (outcome: Outcome, from: Reading = a): Verdict => ({ outcome, reason: from.reason, until: null })
  const quotes = (r: Reading, notes = false) => {
    const q = flat(r.quote)
    return (q.length >= 6 || /[\u4e00-\u9fff]{3}/.test(q)) && guestWords(record, notes).some((w) => w.includes(q))
  }
  const unsure = (why: string): Verdict => ({ outcome: 'unsure', reason: why, until: null })
  if (both((r) => r.not_a_guest)) return says('not_a_guest')
  if (either((r) => r.not_a_guest)) return unsure('两次判断不一致：一次认为对方不是客人。')
  if (both((r) => r.guest_waiting)) return either((r) => quotes(r)) ? says('waiting', quotes(a) ? a : b) : unsure('认为客人在等回复，但找不到原话。')
  if (either((r) => r.guest_waiting)) return unsure('两次判断不一致：一次认为客人在等回复。')
  if (ask === 'waiting') {
    if (either((r) => r.we_owe)) return says('we_owe', a.we_owe ? a : b)
    if (either((r) => r.said_no)) return says('declined', a.said_no ? a : b)
    // Somebody should look (a complaint, an illness …): never filed under "not waiting".
    const person = [a, b].find((r) => r.who === 'staff')
    return person ? says(either((r) => r.quoted) ? 'quoted' : 'staff', person) : says('not_waiting')
  }
  if (either((r) => r.quoted)) return says('quoted', a.quoted ? a : b)
  if (either((r) => r.said_no)) return says('declined', a.said_no ? a : b)
  if (either((r) => r.we_owe)) return says('we_owe', a.we_owe ? a : b)
  if (both((r) => r.who === 'staff')) return says('staff')
  if (both((r) => r.who === 'later')) {
    const dates = [a.later_until, b.later_until].filter((d): d is string => d !== null).sort()
    if (dates.length > 0 && dates[0] <= today) return { outcome: 'staff', reason: `和客人说好的时间（${dates[0]}）已经到了，该联系了。`, until: dates[0] }
    return either((r) => quotes(r, true)) ? { ...says('later'), until: dates[0] ?? null } : unsure('认为客人想以后再说，但找不到原话。')
  }
  if (both((r) => r.who === 'ai' && r.later_until === null)) return says('ai')
  return unsure('两次判断不一致，留给员工。')
}
