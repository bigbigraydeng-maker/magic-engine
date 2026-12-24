/**
 * Staff → AI: should the AI follow this guest up again after staff had them? Pure.
 *
 * PM 2026-12-23: a guest who replies goes to staff (stop-line.ts); once staff has answered and nothing happened on
 * either side for N days, the guest goes back to the AI. A guest who was quoted always stays with staff.
 * PM 2026-12-24 ("转"): a guest staff never answered also goes back after N days, but only when all the guest wrote
 * since staff's last word is mere courtesy. A question or a request stays with staff, who are chased.
 *
 * Positive evidence only: the WHOLE record is read, and every guest message, staff mail, note and call in it must be of
 * a kind handback-words.ts knows to be harmless. One item we cannot read or class, and the guest stays with staff.
 * Mail opens, auto-replies and machine sends are not activity of either side; a letter released from the CRM restarts
 * the quiet days but is not staff answering the guest. A staff note is not an answer to something the guest wrote.
 */

import { buildTouchpointLike } from '@/lib/crm/contact-model'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { mayBeTruncatedPreview, trimQuotedReply } from '@/lib/crm/email-full-body'
import { crmLetterIds, isStaffPersonalMail } from '@/lib/crm/staff-personal-mail'
import type { CameBackRow } from './came-back'
import { callReach, isSystemCall } from './call-reach'
import { asksOrOffers, classifyCall, classifyGuestText, classifyNote, isBounce, mayPromise, mayQuote, writesBelowQuote } from './handback-words'

export type HandbackRule = 'staff_replied_quiet' | 'courtesy_unanswered'

export type HandbackHold =
  | 'not_eligible' | 'booked' | 'quoted' | 'not_retail' | 'no_email' | 'declined' | 'callback' | 'bounced'
  | 'staff_kept' | 'we_owe' | 'waiting_staff' | 'too_soon' | 'never_talked'
  | 'mail_unread' | 'guest_unsure' | 'note_unsure' | 'call_unsure' | 'unreadable'

export interface HandbackTouch extends CameBackRow { id: string }

export interface HandbackInput {
  now: Date
  /** Do-not-contact, stage and snooze, judged by the catalogue line's own eligibility. */
  eligible: boolean
  /** An active booking, or the same person as a booked guest. */
  booked: boolean
  /** In one of the client's qualified stages (quoted and after). */
  qualifiedStage: boolean
  /** An end customer: not the client's own staff, not trade. */
  retail: boolean
  /** Every address on record for this guest, lower case. */
  emails: readonly string[]
  /** The guest's own name and the names staff sign with: a name after "thanks" is still courtesy. */
  names: readonly string[]
  /** What this client sells, as staff writes it in notes (client config). */
  offers?: readonly string[]
  /** When a person (not the system) last took the guest back from the AI. */
  staffTookBackAt: string | null
  /** The guest's whole record. */
  touches: readonly HandbackTouch[]
  /** Mails the CRM itself sent (send log), to tell them from staff's own mails. */
  crmSendTimes: readonly string[]
  /** touch id → summary of that call. */
  callSummaries?: ReadonlyMap<string, string>
  /** touch id → whole mail text, for mails the sync only kept the start of. */
  fullText?: ReadonlyMap<string, string>
}

export interface HandbackConfig { quietDays: number }
export const DEFAULT_HANDBACK_CONFIG: HandbackConfig = { quietDays: 7 }

export type HandbackDecision =
  | { to: 'ai'; rule: HandbackRule; lastActivityAt: string; why: string }
  | { to: 'staff'; hold: HandbackHold }

const DAY_MS = 86_400_000
const FORMS: ReadonlySet<string> = new Set(['meta_lead_form', 'web_form'])
const CHATS: ReadonlySet<string> = new Set(['whatsapp', 'messenger'])
/** A talk this long that nobody wrote down needs a person, whatever its summary says. */
const LONG_TALK_SECONDS = 120

const hold = (h: HandbackHold): HandbackDecision => ({ to: 'staff', hold: h })
const subjectOf = (t: HandbackTouch): string | null => (typeof t.metadata?.subject === 'string' ? t.metadata.subject : null)
/** One mail thread = one subject, reply marks aside. */
const threadOf = (t: HandbackTouch): string => (subjectOf(t) ?? '').toLowerCase().replace(/^(?:\s*(?:re|fw|fwd|回复|答复)\s*[:：])+/i, '').replace(/\s+/g, ' ').trim()

interface Reading {
  /** Last thing either side did. */
  activity: number
  /** Last thing the guest did (wrote, filled a form, rang, talked). */
  guestAt: number
  /** Written guest items, in time order. */
  written: Array<{ t: HandbackTouch; at: number; kind: 'courtesy' | 'question' | 'form' }>
  answers: Array<{ t: HandbackTouch; at: number }>
  notes: Array<{ at: number; kind: 'plain' | 'asks_mail' }>
  longTalks: number[]
  mailedAt: number
  callbackAt: number
  talked: boolean
  /** What we said is still to come, with the thread it was said in. */
  promises: Array<{ t: HandbackTouch; at: number }>
  /** Our last written word of any kind, letters released from the CRM included. */
  ours: { at: number; asks: boolean } | null
}

/** Read the whole record; the first item that is not known to be harmless decides. */
function readRecord(input: HandbackInput): Reading | HandbackHold {
  const r: Reading = { activity: -Infinity, guestAt: -Infinity, written: [], answers: [], notes: [], longTalks: [], mailedAt: -Infinity, callbackAt: -Infinity, talked: false, promises: [], ours: null }
  const known = new Set(input.emails.map((e) => e.trim().toLowerCase()))
  const at = (t: HandbackTouch): number => Date.parse(t.occurred_at)
  if (input.touches.some((t) => Number.isNaN(at(t)) || at(t) > input.now.getTime() + 5 * 60_000)) return 'unreadable'
  const year = input.now.getUTCFullYear()
  const crmIds = crmLetterIds(input.touches.filter((t) => t.channel === 'email' && t.direction === 'outbound' && !isAutomatedTouch(t.source, t.metadata)).map((t) => ({ id: t.id, at: at(t) })), input.crmSendTimes)

  for (const t of [...input.touches].sort((a, b) => at(a) - at(b))) {
    if (t.source === 'mailchimp') continue
    const when = at(t)
    const like = buildTouchpointLike({ contact_id: '', channel: t.channel, direction: t.direction, occurred_at: t.occurred_at, source: t.source, raw: t.raw, metadata: t.metadata })
    if (like.engagement || like.action) continue
    const text = trimQuotedReply(input.fullText?.get(t.id) ?? t.raw ?? '', Number.MAX_SAFE_INTEGER)
    const cut = t.channel === 'email' && (input.fullText?.has(t.id) ? text.endsWith('…') : mayBeTruncatedPreview(t.raw))
    const automated = isAutomatedTouch(t.source, t.metadata)
    if (like.outcome === 'not_interested' || like.outcome === 'not_interested_now' || like.callStance) return 'declined'
    if (like.callbackAt) r.callbackAt = Math.max(r.callbackAt, Date.parse(like.callbackAt))

    if (t.channel === 'email' && t.direction === 'outbound') {
      if (isBounce(subjectOf(t), text)) return 'bounced'
      if (mayQuote(`${subjectOf(t) ?? ''}\n${text}`)) return 'quoted'
      const crm = crmIds.has(t.id)
      if (cut && !crm) return 'mail_unread'
      if (automated) continue
      r.mailedAt = Math.max(r.mailedAt, when)
      r.ours = { at: when, asks: cut || asksOrOffers(text) }
      const to = typeof t.metadata?.counterparty === 'string' ? t.metadata.counterparty.trim().toLowerCase() : null
      if (!crm && isStaffPersonalMail(t) && to !== null && known.has(to)) {
        r.answers.push({ t, at: when })
        if (mayPromise(text)) r.promises.push({ t, at: when })
      }
      r.activity = Math.max(r.activity, when)
      continue
    }
    if (automated) continue
    r.activity = Math.max(r.activity, when)

    if (FORMS.has(t.channel)) {
      // A bare lead form is an enquiry; words typed into a form are something the guest wrote to us.
      if (text !== '' && classifyGuestText(text, input.names) === 'unsure') return 'guest_unsure'
      r.written.push({ t, at: when, kind: 'form' })
      r.guestAt = Math.max(r.guestAt, when)
    } else if (t.channel === 'phone' && isSystemCall(t.source)) {
      const reach = callReach(t.metadata)
      if (reach === 'not_reached') {
        // The guest rang and nobody spoke with them: they are waiting for us.
        if (t.direction === 'inbound') { r.written.push({ t, at: when, kind: 'form' }); r.guestAt = Math.max(r.guestAt, when) }
        continue
      }
      const call = classifyCall(input.callSummaries?.get(t.id) ?? '')
      if (call === 'unsure') return 'call_unsure'
      if (call === 'nobody') {
        // Voicemail: neither an answer nor the guest talking. If the guest rang, they are still waiting.
        if (t.direction === 'inbound') { r.written.push({ t, at: when, kind: 'form' }); r.guestAt = Math.max(r.guestAt, when) }
        continue
      }
      if (Number(t.metadata?.talk_seconds) >= LONG_TALK_SECONDS) r.longTalks.push(when)
      r.answers.push({ t, at: when })
      r.guestAt = Math.max(r.guestAt, when)
      r.talked = true
    } else if (t.channel === 'phone') {
      if (t.direction === 'inbound') return 'note_unsure'
      if (like.outcome === 'no_answer' && (text === '' || /^(?:left (?:a |the )?(?:voice ?)?(?:message|mail)|voice ?mail|no answer)[.\s]*$/i.test(text))) continue
      const kind = classifyNote(text, year, input.offers)
      if (kind === 'unsure') return 'note_unsure'
      r.notes.push({ at: when, kind })
    } else if (t.channel === 'email' || CHATS.has(t.channel)) {
      if (text === '' || cut) return 'mail_unread'
      if (t.direction === 'inbound') {
        // Our own quote under their reply (perhaps never filed), or words typed below the quoted part.
        if (t.channel === 'email' && (mayQuote(t.raw ?? '') || writesBelowQuote(t.raw ?? ''))) return 'guest_unsure'
        const kind = classifyGuestText(text, input.names)
        if (kind === 'unsure') return 'guest_unsure'
        r.written.push({ t, at: when, kind })
        r.guestAt = Math.max(r.guestAt, when)
        r.talked = true
      } else {
        if (mayQuote(text)) return 'quoted'
        if (mayPromise(text)) r.promises.push({ t, at: when })
        r.ours = { at: when, asks: asksOrOffers(text) }
        r.answers.push({ t, at: when })
      }
    } else {
      return 'unreadable'
    }
  }
  return r
}

/** `a` replies to `w`: a chat or call always can, a mail only in the same (named) thread. */
function repliesTo(a: HandbackTouch, w: HandbackTouch): boolean {
  if (a.channel !== 'email' || w.channel !== 'email') return true
  return threadOf(a) !== '' && threadOf(a) === threadOf(w)
}

export function decideHandback(input: HandbackInput, cfg: HandbackConfig = DEFAULT_HANDBACK_CONFIG): HandbackDecision {
  if (input.booked) return hold('booked')
  if (!input.eligible) return hold('not_eligible')
  if (!input.retail) return hold('not_retail')
  if (input.emails.length === 0) return hold('no_email')
  if (input.qualifiedStage) return hold('quoted')

  const r = readRecord(input)
  if (typeof r === 'string') return hold(r)
  if (!r.talked) return hold('never_talked')
  const ask = r.notes.filter((n) => n.kind === 'asks_mail').pop()
  const owed = r.promises.some((p) => !r.answers.some((a) => a.at > p.at && repliesTo(a.t, p.t)))
  if (owed || (ask !== undefined && r.mailedAt <= ask.at)) return hold('we_owe')
  if (r.longTalks.some((at) => !r.notes.some((n) => Math.abs(n.at - at) < DAY_MS))) return hold('call_unsure')
  const lastAnswer = r.answers.length > 0 ? r.answers[r.answers.length - 1] : null
  if (r.callbackAt > (lastAnswer?.at ?? -Infinity)) return hold('callback')
  // Taken back by a person: only something new from the guest puts the AI back in the picture.
  if (input.staffTookBackAt !== null && !(Date.parse(input.staffTookBackAt) < r.guestAt)) return hold('staff_kept')

  /** Something the guest wrote is answered by a later chat or call, or by a later mail in the same thread. */
  const open = r.written.filter((w) => w.kind !== 'courtesy' && !r.answers.some((a) => a.at > w.at && repliesTo(a.t, w.t)))
  if (open.length > 0) return hold('waiting_staff')
  const answered = lastAnswer !== null && !r.written.some((w) => w.at >= lastAnswer.at)
  // Courtesy after a question of ours ("Shall I hold two seats?" – "Great, thanks") is a yes, not courtesy.
  if (!answered && r.ours?.asks) return hold('guest_unsure')
  if (input.now.getTime() - r.activity < cfg.quietDays * DAY_MS) return hold('too_soon')

  const lastActivityAt = new Date(r.activity).toISOString()
  return answered
    ? { to: 'ai', rule: 'staff_replied_quiet', lastActivityAt, why: `员工回过客人，之后双方 ${cfg.quietDays} 天没有动静，转回 AI 跟进；客人一回复会自动转回员工。` }
    : { to: 'ai', rule: 'courtesy_unanswered', lastActivityAt, why: `客人最后只是道谢或说收到，${cfg.quietDays} 天没有新动静，转回 AI 跟进；客人一回复会自动转回员工。` }
}
