/**
 * Staff → AI: should the AI follow this guest up again after staff had them? Pure.
 *
 * PM 2026-12-23: a guest who replies goes to staff (stop-line.ts); once staff has answered and nothing happened on
 * either side for N days, the guest goes back to the AI. A guest who was quoted always stays with staff.
 * PM 2026-12-24 ("转"): a guest staff never answered also goes back after N days, but only when the guest's last words
 * are mere courtesy ("thanks, received"). A question or a request stays with staff, who are chased.
 *
 * Every doubt keeps the guest with staff: an unreadable time, a mail we only have the start of, words we cannot class.
 * A staff note asking for a mail that never went out ('we_owe') is a debt to the guest, not silence.
 * `touches` must be in time order.
 * Mail opens, bounces, auto-replies and machine sends are not activity of either side; a letter released from the CRM
 * is activity (it restarts the quiet days) but is not staff answering the guest.
 */

import { buildTouchpointLike } from '@/lib/crm/contact-model'
import { REENGAGE_EXTRA_STOP } from '@/lib/crm/dnc-reengage'
import { mayBeTruncatedPreview, trimQuotedReply } from '@/lib/crm/email-full-body'
import { ourMovePromised, QUOTE } from '@/lib/crm/email-compose/staff-mail-basis'
import { classifyRefusalScope } from '@/lib/crm/refusal-scope'
import { isStaffPersonalMail, sentByCrm } from '@/lib/crm/staff-personal-mail'
import { customerCameBack, toReengageTouchRow, type CameBackRow } from './came-back'
import { customerSpokeOf } from '@/lib/crm/customer-spoke'
import { callReach, isSystemCall, noteSaysReached } from './call-reach'

export type HandbackRule = 'staff_replied_quiet' | 'courtesy_unanswered'

export type HandbackHold =
  | 'not_eligible' | 'booked' | 'quoted' | 'not_retail' | 'no_email' | 'declined' | 'later' | 'callback'
  | 'staff_kept' | 'we_owe' | 'waiting_staff' | 'too_soon' | 'never_talked' | 'mail_unread' | 'note_unsure' | 'unreadable_time'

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
  hasEmail: boolean
  /** When a person (not the system) last took the guest back from the AI. */
  staffTookBackAt: string | null
  touches: readonly HandbackTouch[]
  /** Mails the CRM itself sent (send log), to tell them from staff's own mails. */
  crmSendTimes: readonly string[]
  /** Summaries of the calls with this guest (call analysis), when there are any. */
  callSummaries?: readonly string[]
  /** touch id → whole mail text, for mails the sync only kept the start of. */
  fullText?: ReadonlyMap<string, string>
}

export interface HandbackConfig { quietDays: number }
export const DEFAULT_HANDBACK_CONFIG: HandbackConfig = { quietDays: 7 }

export type HandbackDecision =
  | { to: 'ai'; rule: HandbackRule; lastActivityAt: string; why: string }
  | { to: 'staff'; hold: HandbackHold }

const DAY_MS = 86_400_000
const LONG_TALK_SECONDS = 120
const EPOCH = '1970-01-01T00:00:00.000Z'

/** Talk of a quote without a figure ("quotation attached"), in staff's mails and notes. */
const QUOTE_WORDS = /\b(quot(?:e|es|ed|ation|ations|ing)|invoice|deposit)\b|报价|报了价|定金/i
/** "Later": the guest named their own time. */
const LATER = /\b(next year|later (?:in|this|on)|get back to you|come back to you|be in touch|contact you|let you know|not (?:right )?now|at (?:this|the) (?:stage|moment)|in the future|on hold|down the track|think about it|still (?:deciding|thinking)|not ready)\b|以后|过段时间|考虑一下|再说|再联系/i

const COURTESY = [
  /\bsent from my \w+(?: \w+)?\b/gi, /\bget outlook for \w+\b/gi,
  /\b(?:kia ora|ngā mihi|nga mihi|hello|hi|hey|dear|good (?:morning|afternoon|evening))\b/gi,
  /\b(?:thank you|thankyou|thanks|many thanks|thx|cheers|much appreciated|appreciate it|appreciated)\b/gi,
  /\b(?:(?:kind|warm|best|kindest|warmest) )?(?:regards|wishes)\b/gi,
  /\b(?:have a (?:great|good|lovely|nice) (?:day|week|weekend|evening|christmas)|(?:merry|happy) (?:christmas|new year|holidays))\b/gi,
  /\b(?:received|got (?:it|this|that)|noted|ok|okay|great|perfect|lovely|wonderful|awesome|all good|no worries|you too|same to you)\b/gi,
  /\b(?:for (?:the|your)|email|e-?mail|information|info|brochure|catalogue|catalog|itinerary|reply|help|prompt|quick|response|so much|very much|again|and|the|your|that|this|too|to|you|it|a lot|sending|all)\b/gi,
  /谢谢|多谢|感谢|收到|好的|您好|你好|圣诞快乐|新年快乐|辛苦了/g,
]

/** A staff note that asks for something to be sent or done: still owed until a mail goes out after it. */
const NOTE_ASKS = /\b(follow(?:ing)?[\s-]?u[po]p?|send|email (?:her|him|them)|will email)\b|跟进|发送|下一步/i
/** The guest named their own time in a staff note, or a travel year that is not the coming one. */
const NOTE_LATER = /\b(call(?:ing)? (?:us )?back|get back|next year|after (?:christmas|new year)|won'?t travel|20(?:2[89]|3\d)|1[28] months|months)\b|明年|年后|以后/i
/** Notes that say plainly the talk ended with "I'll look at your mail" or "just looking". Any other note needs a person. */
const NOTE_PLAIN = /\b(check (?:our|the|her|his) (?:e-?mail|details)|check (?:the details in )?(?:our|the) e-?mail|have a look|look first|just (?:looking|browsing)|no questions|will consider|sent (?:through )?an e-?mail|prefers e-?mail)\b/i
/** …unless it also says something a letter must not walk into. */
const NOTE_TROUBLE = /\b(hang|hung|wrong number|no need|not aware|complain\w*|consent|recorded|hospital|sick|passed away|already (?:booked|been)|only|airfare|visa|don'?t|doesn'?t)\b|投诉|挂断|不需要/i

/** A call summary that says more than "will look at the mail": a price asked, a call promised, a no, someone else's plan. */
const CALL_NEEDS_PERSON = /价格|报价|费用|多少钱|回电给|会回电|约定|点(?:左右)?可以|WhatsApp|Messenger|不需要|不去|不感兴趣|没兴趣|不考虑|投诉|客人不在|孙女|女儿|儿子|\b(?:price|cost|not interested|call back)\b/i

/** Nothing but courtesy: no question, no figure, and at most a name left over. Anything else is not courtesy. */
export function isMereCourtesy(text: string | null | undefined): boolean {
  const t = trimQuotedReply(text ?? '').trim()
  if (t === '' || t.length > 300 || /[?？\d$]/.test(t)) return false
  const rest = COURTESY.reduce((s, re) => s.replace(re, ' '), t).replace(/[\s\p{P}\p{S}]+/gu, ' ').trim()
  if (rest === '') return rest !== t
  const words = rest.split(' ')
  return rest !== t && words.length <= 3 && words.every((w) => /^\p{Lu}[\p{L}'’-]*$/u.test(w))
}

function ms(v: string | null): number {
  return v === null ? Number.NaN : Date.parse(v)
}

const hold = (h: HandbackHold): HandbackDecision => ({ to: 'staff', hold: h })

export function decideHandback(input: HandbackInput, cfg: HandbackConfig = DEFAULT_HANDBACK_CONFIG): HandbackDecision {
  if (input.booked) return hold('booked')
  if (!input.eligible) return hold('not_eligible')
  if (!input.retail) return hold('not_retail')
  if (!input.hasEmail) return hold('no_email')
  if (input.qualifiedStage) return hold('quoted')
  if (input.touches.some((t) => Number.isNaN(ms(t.occurred_at)) || ms(t.occurred_at) > input.now.getTime() + 5 * 60_000)) return hold('unreadable_time')

  const textOf = (t: HandbackTouch): string => trimQuotedReply(input.fullText?.get(t.id) ?? t.raw ?? t.summary ?? '')
  const isCut = (t: HandbackTouch): boolean => t.channel === 'email' && !input.fullText?.has(t.id) && mayBeTruncatedPreview(t.raw)
  const phone = input.touches.filter((t) => t.channel === 'phone').map((t) => ({ source: t.source, occurredAt: t.occurred_at, metadata: t.metadata }))

  let activity = Number.NaN
  let guest: HandbackTouch | null = null
  let reply: HandbackTouch | null = null
  let guestSpoke = false
  let callback = Number.NaN
  const ours: HandbackTouch[] = []
  const notes: HandbackTouch[] = []
  const longTalks: number[] = []
  let mailedAt = Number.NEGATIVE_INFINITY
  const later = (a: HandbackTouch | null, b: HandbackTouch): HandbackTouch => (a === null || ms(b.occurred_at) >= ms(a.occurred_at) ? b : a)

  for (const t of input.touches) {
    const like = buildTouchpointLike({ contact_id: '', channel: t.channel, direction: t.direction, occurred_at: t.occurred_at, source: t.source, raw: t.raw, metadata: t.metadata })
    if (like.automated || like.engagement || like.action) continue
    const at = ms(t.occurred_at)
    if (like.callbackAt && !(ms(like.callbackAt) <= callback)) callback = ms(like.callbackAt)
    // 'unclear' (a pick-up of a few seconds, a voicemail) is not a talk here: those guests are the pickup rule's.
    const reachedCall = isSystemCall(t.source) && callReach(t.metadata) === 'reached' && customerSpokeOf(t.metadata ?? {}) !== 'unclear'
    if (reachedCall && Number(t.metadata?.talk_seconds) >= LONG_TALK_SECONDS) longTalks.push(at)
    if (t.direction === 'inbound') {
      if (like.outcome === 'not_interested' || like.outcome === 'not_interested_now' || (!isSystemCall(t.source) && (REENGAGE_EXTRA_STOP.test(textOf(t)) || classifyRefusalScope(textOf(t)) !== 'none'))) return hold('declined')
      if (reachedCall) { reply = later(reply, t); guestSpoke = true; activity = Math.max(at, activity || at); if (like.callStance) return hold('later'); continue }
      const kind = customerCameBack([toReengageTouchRow(t)], EPOCH, input.now)?.kind
      if (kind === undefined) continue
      if (kind !== 'form' && kind !== 'web_form') guestSpoke = true
      guest = later(guest, t)
    } else {
      if (like.outcome === 'not_interested' || like.outcome === 'not_interested_now' || like.callStance) return hold('declined')
      if (!isSystemCall(t.source)) ours.push(t)
      if (t.channel === 'phone' && !isSystemCall(t.source)) notes.push(t)
      if (t.channel === 'email') mailedAt = Math.max(mailedAt, at)
      const mail = isStaffPersonalMail(t) && !sentByCrm(at, input.crmSendTimes)
      const chat = t.channel === 'whatsapp' || t.channel === 'messenger'
      const note = t.source === 'me_manual' && t.channel === 'phone' && noteSaysReached({ source: t.source, occurredAt: t.occurred_at, metadata: t.metadata }, phone)
      if (reachedCall || note) guestSpoke = true
      if (mail || chat || reachedCall || note) reply = later(reply, t)
    }
    activity = Math.max(at, activity || at)
  }

  if (!guestSpoke) return hold('never_talked')
  if (ours.some((t) => QUOTE.test(textOf(t)) || QUOTE_WORDS.test(textOf(t)))) return hold('quoted')
  if (guest !== null && LATER.test(textOf(guest))) return hold('later')
  const latestAsk = notes.filter((t) => NOTE_ASKS.test(textOf(t))).pop()
  if (latestAsk !== undefined && mailedAt < ms(latestAsk.occurred_at)) return hold('we_owe')
  if (notes.some((t) => NOTE_LATER.test(textOf(t)))) return hold('later')
  const unsure = (t: HandbackTouch): boolean => NOTE_TROUBLE.test(textOf(t)) || !(NOTE_PLAIN.test(textOf(t)) || NOTE_ASKS.test(textOf(t)))
  if (notes.some((t) => t.source === 'me_manual' && textOf(t) !== '' && unsure(t))) return hold('note_unsure')
  // A chat we only know took place, since the latest enquiry: nobody can tell what was said.
  const formAt = Math.max(Number.NEGATIVE_INFINITY, ...input.touches.filter((t) => t.direction === 'inbound' && (t.channel === 'meta_lead_form' || t.channel === 'web_form')).map((t) => ms(t.occurred_at)))
  if (input.touches.some((t) => (t.channel === 'whatsapp' || t.channel === 'messenger') && (t.raw ?? '').trim() === '' && ms(t.occurred_at) > formAt)) return hold('mail_unread')
  if ((input.callSummaries ?? []).some((x) => CALL_NEEDS_PERSON.test(x))) return hold('note_unsure')
  // A real conversation nobody wrote down.
  if (longTalks.some((at) => !notes.some((n) => Math.abs(ms(n.occurred_at) - at) < DAY_MS))) return hold('note_unsure')
  if (!Number.isNaN(callback) && !(reply !== null && ms(reply.occurred_at) > callback)) return hold('callback')
  if (input.staffTookBackAt !== null && !(ms(input.staffTookBackAt) < activity)) return hold('staff_kept')

  const answered = reply !== null && (guest === null || ms(reply.occurred_at) >= ms(guest.occurred_at))
  const courtesy = guest !== null && !isCut(guest) && isMereCourtesy(textOf(guest))
  if (!answered && !courtesy) return hold('waiting_staff')
  if (input.now.getTime() - activity < cfg.quietDays * DAY_MS) return hold('too_soon')
  if (reply !== null && ourMovePromised(textOf(reply)) !== null) return hold('we_owe')
  // Prices or "I'll decide later" may sit in the part of a mail we do not have.
  const crmLetter = (t: HandbackTouch): boolean => t.channel === 'email' && sentByCrm(ms(t.occurred_at), input.crmSendTimes)
  if (ours.some((t) => isCut(t) && !crmLetter(t)) || (guest !== null && isCut(guest))) return hold('mail_unread')

  const lastActivityAt = new Date(activity).toISOString()
  return answered
    ? { to: 'ai', rule: 'staff_replied_quiet', lastActivityAt, why: `员工回过客人，之后双方 ${cfg.quietDays} 天没有动静，转回 AI 跟进；客人一回复会自动转回员工。` }
    : { to: 'ai', rule: 'courtesy_unanswered', lastActivityAt, why: `客人最后只是道谢或说收到，${cfg.quietDays} 天没有新动静，转回 AI 跟进；客人一回复会自动转回员工。` }
}
