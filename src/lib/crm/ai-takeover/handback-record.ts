/**
 * One guest's record as plain text for the reader (handback-judge.ts): mail, chat, calls, staff notes, forms and
 * newsletters in time order, each line saying who said it. Pure.
 */

import { asFacts } from '@/lib/crm/call-analysis-facts'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { PREVIEW_LIMIT, trimQuotedReply } from '@/lib/crm/email-full-body'
import { humanizeFormSummary } from '@/lib/crm/returning-lead'
import { engagementFromMetadata } from '@/lib/crm/segments'
import { crmLetterIds, isStaffPersonalMail } from '@/lib/crm/staff-personal-mail'
import { callReach, isSystemCall } from './call-reach'
import { isColleagueMail, isMachineMail, type HandbackTouch } from './handback'

export interface CallAnalysis { summary: string | null; facts: unknown; review_status?: string }
export interface ChatLine { at: string; from: 'guest' | 'us'; channel: string; text: string }

export interface RecordInput {
  touches: readonly HandbackTouch[]
  /** touch id → whole mail text, where the sync only kept the start. */
  fullText: ReadonlyMap<string, string>
  /** touch id → the analysis of that call. */
  calls: ReadonlyMap<string, CallAnalysis>
  /** Messenger / WhatsApp messages: the touch rows do not keep their text. */
  chat: readonly ChatLine[]
  crmSendTimes: readonly string[]
  /** For the letter writer: call notes no person has checked are marked, mail to somebody else is left out. */
  forLetter?: boolean
}

const MAX_ITEMS = 60
const MAX_NEWS = 10
const ITEM_CHARS = 1500
const LINE_CHARS = 3000
export const RECORD_CHARS = 24_000

const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').replace(/"{2,}/g, '"').trim()
const clip = (s: string) => (s.length > ITEM_CHARS ? `${s.slice(0, ITEM_CHARS)} [the rest is cut]` : s)

/**
 * Did the mailbox sync keep only the start of what this person wrote? It keeps 255 characters; when the quoted old mail
 * already begins inside them, their own words are whole. Letters the CRM filed itself are kept whole.
 */
export function isCutMail(t: HandbackTouch): boolean {
  const raw = (t.raw ?? '').trim()
  return t.channel === 'email' && t.source === 'microsoft_mail' && raw.length >= PREVIEW_LIMIT && raw.length <= PREVIEW_LIMIT + 10
    && trimQuotedReply(raw, Number.MAX_SAFE_INTEGER).length === raw.length
}

const FORWARDED = 'STAFF mail forwarded to somebody else'

/** Who a mail is from. The sync marks auto-replies AND mails a colleague sent from another address as `automated`. */
function mailFrom(t: HandbackTouch, letters: ReadonlySet<string>): string {
  if (isMachineMail(t)) return 'AUTO-REPLY OR BOUNCE'
  if (isColleagueMail(t)) return 'STAFF mail (a colleague)'
  if (isAutomatedTouch(t.source, t.metadata)) return t.direction === 'inbound' ? 'AUTOMATIC MAIL from the guest\'s address' : 'OUR AUTOMATIC LETTER'
  if (t.direction === 'inbound') return 'GUEST mail'
  if (isStaffPersonalMail(t)) return letters.has(t.id) ? 'OUR LETTER sent from the CRM' : 'STAFF mail'
  return typeof t.metadata?.counterparty === 'string' ? FORWARDED : 'OUR LETTER sent from the CRM'
}

/** Answers typed between the lines of the quoted mail ("> …"): `trimQuotedReply` drops them with the quote. */
function betweenQuotes(raw: string): string {
  const lines = raw.split(/\r?\n/)
  const first = lines.findIndex((l) => l.startsWith('>'))
  return first < 0 ? '' : clean(lines.slice(first).filter((l) => !l.startsWith('>')).join(' '))
}

/** What staff's note form recorded next to the text; the call-back date is read from the note by a machine. */
function noteExtras(t: HandbackTouch): string {
  const outcome = clean(typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : '')
  const back = clean(typeof t.metadata?.callback_at === 'string' ? t.metadata.callback_at.slice(0, 10) : '')
  return `${outcome ? ` [result: ${outcome}]` : ''}${back ? ` [call-back date taken from this note by a machine, may be wrong: ${back}]` : ''}`
}

function mailLine(t: HandbackTouch, input: RecordInput, letters: ReadonlySet<string>): string {
  const subject = clean(typeof t.metadata?.subject === 'string' ? t.metadata.subject : t.summary)
  const full = input.fullText.get(t.id)
  const text = clean(trimQuotedReply(full ?? t.raw ?? '', Number.MAX_SAFE_INTEGER))
  const cut = full === undefined && isCutMail(t) ? ' [only the start was kept]' : ''
  const between = betweenQuotes(t.raw ?? '')
  return `${mailFrom(t, letters)}, subject "${subject}": ${clip(text) || '(no text kept)'}${cut}${between ? ` [typed between the lines of the quoted mail: ${clip(between)}]` : ''}`
}

export const UNCHECKED_CALL = '[machine notes, UNCONFIRMED]'

function callLine(t: HandbackTouch, a: CallAnalysis | undefined, forLetter: boolean): string {
  const dir = `${t.direction === 'inbound' ? 'guest rang us' : 'we rang'}${forLetter && a !== undefined && a.review_status !== 'confirmed' ? `; ${UNCHECKED_CALL}` : ''}`
  if (callReach(t.metadata) === 'not_reached') return `CALL (${dir}): nobody talked, voicemail or no answer. ${clean(a?.summary)}`
  if (a === undefined) return `CALL (${dir}): they may have talked, what was said is not on record.`
  const facts = asFacts(a.facts).map((f) => `${f.speaker === 'customer' ? 'guest' : f.speaker === 'employee' ? 'staff' : 'someone'} said "${clean(f.quote)}" (${f.key}: ${clean(f.value)})`)
  return `CALL (${dir}): ${clean(a.summary)} ${facts.join('; ')}`
}

function line(t: HandbackTouch, input: RecordInput, letters: ReadonlySet<string>): string | null {
  const engagement = engagementFromMetadata(t.metadata)
  if (t.source === 'mailchimp' || engagement !== null) {
    const title = clean(typeof t.metadata?.subject === 'string' ? t.metadata.subject : t.summary)
    return t.direction === 'outbound' && engagement === null ? `NEWSLETTER sent to many people: ${title}` : `NEWSLETTER ${engagement === 'click' ? 'link clicked' : 'opened'} by the guest: ${title}`
  }
  if (t.channel === 'email') return input.forLetter && mailFrom(t, letters) === FORWARDED ? null : mailLine(t, input, letters)
  if (t.channel === 'phone') return isSystemCall(t.source) ? callLine(t, input.calls.get(t.id), input.forLetter === true) : `STAFF NOTE: ${clip(clean(t.raw ?? t.summary)) || '(empty)'}${noteExtras(t)}`
  if (t.channel === 'messenger' || t.channel === 'whatsapp') return input.chat.some((c) => c.channel === t.channel) ? null : `${t.direction === 'inbound' ? 'GUEST' : 'OUR'} ${t.channel} message, text not kept`
  if (t.channel === 'meta_lead_form' || t.channel === 'web_form') return `GUEST FORM: ${clip(clean(t.raw) || clean(humanizeFormSummary(t.summary)))}`
  return `OTHER (${t.channel}, ${t.direction}): ${clip(clean(t.raw ?? t.summary))}`
}

const isNews = (t: HandbackTouch) => t.source === 'mailchimp' || engagementFromMetadata(t.metadata) !== null

/** Newest items win when there are too many (newsletters are left out first); the text says so. */
export function renderRecord(input: RecordInput): string {
  const letters = crmLetterIds(input.touches.filter((t) => isStaffPersonalMail(t)).map((t) => ({ id: t.id, at: Date.parse(t.occurred_at) })), input.crmSendTimes)
  const items = [
    ...input.touches.flatMap((t) => { const l = line(t, input, letters); return l === null ? [] : [{ at: Date.parse(t.occurred_at), l, news: isNews(t) }] }),
    ...input.chat.map((c) => ({ at: Date.parse(c.at), l: `${c.from === 'guest' ? 'GUEST' : 'OUR'} ${c.channel} message: ${clip(clean(c.text)) || '(no text, maybe a picture)'}`, news: false })),
  ].sort((a, b) => a.at - b.at)
  const kept = new Set<(typeof items)[number]>()
  let size = 0
  for (const i of [...items.filter((x) => !x.news).slice(-MAX_ITEMS).reverse(), ...items.filter((x) => x.news).slice(-MAX_NEWS).reverse()]) {
    i.l = `[${new Date(i.at).toISOString().slice(0, 16).replace('T', ' ')} UTC] ${i.l.slice(0, LINE_CHARS)}`
    if (size + i.l.length > RECORD_CHARS) break
    kept.add(i); size += i.l.length + 1
  }
  const lost = items.filter((x) => !x.news && !kept.has(x)).length
  return `${lost > 0 ? `(${lost} older items left out)\n` : ''}${items.filter((x) => kept.has(x)).map((x) => x.l).join('\n')}`
}
