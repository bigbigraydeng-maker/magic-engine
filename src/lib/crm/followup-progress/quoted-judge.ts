/**
 * "Who among the quoted guests is worth a follow-up, and what kind" — one read-only judgement per guest. Pure: no
 * database, no model, no send. The same rules as the `cts-lead-followup-judge` skill; the letters list
 * (`letter-list.ts`) keeps its own hard rules and still runs at release time. This is the layer in front of it that
 * READS the words: who the quote was for, who spoke last, whether the guest said no, whether the guest is a travel agent.
 *
 * Reuse: `isDoNotContact` (dnc), `isStaffPersonalMail` (what counts as our own quote mail), `isAutomatedTouch`.
 *
 * What it will not do: decide from a Messenger row ("N messages" does not say who spoke last), treat a thank-you as a
 * question, or pick a tour when the quote mail names more than one.
 */

import { isAutomatedTouch } from '../automated-touch'
import { isDoNotContact, type DncTouch } from '../dnc'
import { isStaffPersonalMail } from '../staff-personal-mail'

export type QuotedAction =
  | 'hold' //            do nothing now (a reason says why)
  | 'staff_first' //     the guest is waiting on us: staff answers, AI stays out
  | 'nudge' //           one short follow-up on the quoted tour is reasonable (a person still releases it)
  | 'staff_review' //    the rules cannot tell: a person reads it
  | 'nurture_later' //   quote is old: next bulk round, not a personal nudge

export type TourKey = 'shanghai_beyond' | 'tale_two_cities' | 'china_unveiled' | 'best_of_china' | 'silk_road' | 'panorama' | 'golden_china'

export interface TouchIn {
  channel: string
  direction: string
  occurredAt: string
  source: string | null
  summary: string | null
  /** Mail body text (lower-cased inside). May be null for non-mail rows. */
  text: string | null
  metadata: Record<string, unknown> | null
}

export interface JudgeInput {
  now: Date
  contact: {
    doNotContact: boolean
    snoozeUntil: string | null
    aiTakeoverSince: string | null
    hasEmail: boolean
    hasPhone: boolean
  }
  /** Contact has a booking (any milestone). */
  booked: boolean
  touches: TouchIn[]
}

export interface QuotedJudgement {
  action: QuotedAction
  /** Stable machine reasons, e.g. 'trade', 'guest_declined'. Never contains guest words. */
  reasons: string[]
  tour: TourKey | null
  daysSinceQuote: number | null
}

const DAY_MS = 86_400_000
export const NUDGE_MIN_DAYS = 14
export const NUDGE_MAX_DAYS = 120
export const RECENT_MAIL_DAYS = 7
export const CLOSER_WAIT_DAYS = 14

const TOURS: ReadonlyArray<readonly [TourKey, RegExp]> = [
  ['tale_two_cities', /tale of two cities/],
  ['china_unveiled', /china unveiled/],
  ['shanghai_beyond', /shanghai\s*(?:&|and)\s*(?:beyond|surroundings)/],
  ['best_of_china', /best of china/],
  ['silk_road', /silk road/],
  ['panorama', /panorama/],
  ['golden_china', /golden china/],
]

const TRADE = /(flight centre|house of travel|helloworld|travel expert|travel consultant|travel agent|corporate traveller|journey genie|\bmy clients?\b|\byour clients?\b)/
const DECLINED =
  /(not interested|no longer interested|can't make|cannot make|cant make|too expensive|booked (?:with|elsewhere)|already booked|decided not to|going to europe|flying to europe|pass on this)/
const CLOSER = /(thanks|thank you|cheers|will let you know|be in touch|get back to you)/
const ASKING = /(\?|could you|can you|please (?:send|advise|confirm|let)|how much|do you have|what is)/

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const DATE_RE = new RegExp(`(\\d{1,2})\\s+(${MONTHS.join('|')})\\s+(20\\d\\d)`, 'g')

function ms(v: string | null | undefined): number {
  const t = v ? Date.parse(v) : NaN
  return Number.isNaN(t) ? 0 : t
}

/** Tours named in a text. More than one ⇒ the caller must not pick. */
export function toursIn(text: string): TourKey[] {
  const t = text.toLowerCase()
  return TOURS.filter(([, re]) => re.test(t)).map(([k]) => k)
}

/** Dates like "25 March 2027" in a text, as ms (UTC midnight). */
export function datesIn(text: string): number[] {
  const out: number[] = []
  for (const m of text.toLowerCase().matchAll(DATE_RE)) {
    const mi = MONTHS.indexOf(m[2])
    out.push(Date.UTC(Number(m[3]), mi, Number(m[1])))
  }
  return out
}

function isTextChannel(c: string): boolean {
  return c === 'email' || c === 'whatsapp' || c === 'sms'
}

/** Anything a guest wrote in words (not an opened-mail, clicked-link, form-fill or missed-call row). */
function isGuestWords(t: TouchIn): boolean {
  if (t.direction !== 'inbound' || !isTextChannel(t.channel)) return false
  const s = t.summary ?? ''
  return !/^(打开了|点了|填了|未接)/.test(s)
}

export function judgeQuoted(input: JudgeInput): QuotedJudgement {
  const { now, contact, touches } = input
  const nowMs = now.getTime()
  const hold = (...reasons: string[]): QuotedJudgement => ({ action: 'hold', reasons, tour: null, daysSinceQuote: null })

  // ── hard rules ──
  const dnc: DncTouch[] = touches.map((t) => ({
    outcome: typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null,
    flagged: t.metadata?.do_not_contact === true,
    occurredAt: t.occurredAt,
  }))
  if (isDoNotContact(contact.doNotContact, dnc)) return hold('dnc')
  if (contact.snoozeUntil && ms(contact.snoozeUntil) > nowMs) return hold('snoozed')
  if (contact.aiTakeoverSince) return hold('ai_takeover')
  if (input.booked) return hold('booked')
  if (!contact.hasEmail && !contact.hasPhone) return hold('no_channel')
  const mail7 = touches.some(
    (t) =>
      t.direction === 'outbound' &&
      ['email', 'whatsapp', 'messenger', 'sms'].includes(t.channel) &&
      nowMs - ms(t.occurredAt) < RECENT_MAIL_DAYS * DAY_MS,
  )
  if (mail7) return hold('mail_within_7d')

  // ── our quote mail ──
  const quoteMails = touches
    .filter((t) => isStaffPersonalMail({ channel: t.channel, direction: t.direction, source: t.source, metadata: t.metadata }))
    .sort((a, b) => ms(b.occurredAt) - ms(a.occurredAt))
  const lastQuote = quoteMails[0]
  if (!lastQuote) return { action: 'staff_review', reasons: ['no_staff_quote_mail'], tour: null, daysSinceQuote: null }
  const lastStaffOut = Math.max(
    ...touches
      .filter((t) => t.direction === 'outbound' && !isAutomatedTouch(t.source, t.metadata))
      .map((t) => ms(t.occurredAt)),
  )
  const daysSinceQuote = Math.floor((nowMs - ms(lastQuote.occurredAt)) / DAY_MS)

  // ── the guest's words ──
  const guestWords = touches.filter(isGuestWords).sort((a, b) => ms(b.occurredAt) - ms(a.occurredAt))
  const allGuestText = guestWords.map((t) => `${t.summary ?? ''} ${t.text ?? ''}`.toLowerCase()).join(' || ')
  const mailText = (t: TouchIn): string =>
    `${typeof t.metadata?.subject === 'string' ? t.metadata.subject : ''} ${t.text ?? ''}`.toLowerCase()
  // The tour is read from the newest of our own mails that names one (subject or body), not only the last mail:
  // the last one is often a short "call me" line.
  const quoteMailText = quoteMails.map(mailText).find((x) => toursIn(x).length > 0) ?? ''
  const quoteText = quoteMailText
  if (TRADE.test(allGuestText) || /(travel agent|your clients?|my clients?)/.test(mailText(lastQuote))) {
    return { action: 'hold', reasons: ['trade'], tour: null, daysSinceQuote }
  }
  if (DECLINED.test(allGuestText)) return { action: 'hold', reasons: ['guest_declined'], tour: null, daysSinceQuote }

  const lastWords = guestWords[0]
  const guestSpokeLast = lastWords !== undefined && ms(lastWords.occurredAt) > lastStaffOut
  if (guestSpokeLast && lastWords) {
    const body = `${lastWords.summary ?? ''} ${lastWords.text ?? ''}`.toLowerCase().slice(0, 400)
    const ageDays = Math.floor((nowMs - ms(lastWords.occurredAt)) / DAY_MS)
    if (ASKING.test(body)) return { action: 'staff_first', reasons: ['guest_asked_we_did_not_answer'], tour: null, daysSinceQuote }
    if (CLOSER.test(body) && ageDays < CLOSER_WAIT_DAYS) return hold('closer_wait_14d')
    if (!CLOSER.test(body)) return { action: 'staff_review', reasons: ['guest_spoke_last_unclear'], tour: null, daysSinceQuote }
  }
  // Messenger / phone only after our last contact: who spoke last is unknown.
  const onlyUnreadable = touches.some(
    (t) => t.direction === 'inbound' && (t.channel === 'messenger' || t.channel === 'phone') && ms(t.occurredAt) > lastStaffOut,
  )
  if (onlyUnreadable && !guestSpokeLast) {
    return { action: 'staff_review', reasons: ['messenger_or_phone_after_our_last_contact'], tour: null, daysSinceQuote }
  }

  // A guest who has written to us twice or more is in a real conversation (a custom price, a changed itinerary):
  // a person calls, a template nudge would ignore what was said.
  if (guestWords.length >= 2) {
    return { action: 'staff_review', reasons: ['engaged_conversation_staff_call'], tour: null, daysSinceQuote }
  }

  // ── which tour, which date ──
  const tours = toursIn(quoteText)
  if (tours.length !== 1) {
    return { action: 'staff_review', reasons: [tours.length === 0 ? 'tour_not_identified' : 'several_tours_in_quote'], tour: null, daysSinceQuote }
  }
  const dates = datesIn(quoteText)
  if (dates.length > 0 && dates.every((d) => d < nowMs)) {
    return { action: 'staff_review', reasons: ['quoted_dates_passed'], tour: tours[0], daysSinceQuote }
  }

  if (daysSinceQuote < NUDGE_MIN_DAYS) return { action: 'hold', reasons: ['quote_under_14d'], tour: tours[0], daysSinceQuote }
  if (daysSinceQuote > NUDGE_MAX_DAYS) return { action: 'nurture_later', reasons: ['quote_over_120d'], tour: tours[0], daysSinceQuote }
  return { action: 'nudge', reasons: ['quote_silent_14_120d'], tour: tours[0], daysSinceQuote }
}
