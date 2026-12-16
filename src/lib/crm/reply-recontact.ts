/**
 * Customer says "contact me later" -> snooze the contact until then (pure decision logic).
 *
 * Guardrail background: on 2026-11-15 an AI note parser invented callback dates from staff notes
 * (25 of 35 wrong, see note-callback-grounding.ts). So here the model is only a QUOTE FINDER:
 *   1. it must return the customer's own words verbatim;
 *   2. a deterministic check proves the quote is in the customer's NEW text (not the quoted
 *      history of earlier mail) and holds an explicit month token (and a year token if the model
 *      claims a year);
 *   3. the date is computed here from those tokens, never taken from the model;
 *   4. anything unsure -> no action.
 *
 * No network, no database: everything here is a pure function so it can be unit tested.
 */

import { z } from 'zod'
import { localCalendarDate, localWallToInstant } from './callback-pick'
import { MAX_SNOOZE_DAYS } from './snooze'

const DAY_MS = 86_400_000

/** A snooze shorter than this is not worth a note (and a "tomorrow" snooze is more likely a misread). */
export const MIN_SNOOZE_AHEAD_DAYS = 14
export const DEFAULT_LEAD_MONTHS = 6
export const DEFAULT_TIME_ZONE = 'Pacific/Auckland'
export const CONFIG_KEY = 'crm_reply_recontact'

// ---------------------------------------------------------------------------
// Per-client switch (leads_config.crm_reply_recontact). Default OFF. No new column.
// ---------------------------------------------------------------------------

export interface ReplyRecontactConfig {
  enabled: boolean
  /** Months before a stated travel month at which the contact comes back (industry/client config). */
  leadMonths: number
  timeZone: string
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

/** Enabled only when `enabled` is exactly true. Bad lead/time zone values fall back to the defaults. */
export function readReplyRecontactConfig(leadsConfig: unknown): ReplyRecontactConfig {
  const block = isRecord(leadsConfig) ? leadsConfig[CONFIG_KEY] : null
  if (!isRecord(block) || block.enabled !== true) {
    return { enabled: false, leadMonths: DEFAULT_LEAD_MONTHS, timeZone: DEFAULT_TIME_ZONE }
  }
  const lead = block.lead_months
  const leadMonths =
    typeof lead === 'number' && Number.isInteger(lead) && lead >= 0 && lead <= 12 ? lead : DEFAULT_LEAD_MONTHS
  const tz = block.time_zone
  const timeZone = typeof tz === 'string' && isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE
  return { enabled: true, leadMonths, timeZone }
}

// ---------------------------------------------------------------------------
// Text hygiene
// ---------------------------------------------------------------------------

/** Cut the earlier-mail history ("On ... wrote:", "From:", "> ...") so only the customer's new text remains. */
export function stripQuotedHistory(body: string): string {
  const text = body.replace(/\r\n?/g, '\n')
  const markers = [
    /^\s*on .{5,200}wrote:/im,
    /^\s*on .{5,120}$\n\s*.{0,120}wrote:/im,
    /^\s*-{2,}\s*original message\s*-{2,}/im,
    /^\s*-{2,}\s*forwarded message\s*-{2,}/im,
    /^\s*from:\s.+/im,
    /^\s*sent:\s.+/im,
    /^\s*>/m,
    /^\s*_{5,}\s*$/m,
  ]
  let cut = text.length
  for (const re of markers) {
    const m = re.exec(text)
    if (m && m.index < cut) cut = m.index
  }
  return text.slice(0, cut).trim()
}

const AUTO_REPLY_RE =
  /\b(out of (the )?office|automatic reply|auto[- ]?reply|autoreply|away from (my )?(desk|email)|do not reply|no[- ]?reply|undeliverable|delivery (status )?notification|on (annual )?leave until|currently on leave)\b/i

/** Requests that need an answer NOW; a deferral next to one of these is not "leave me alone until X". */
const ASK_NOW_RE =
  /\b(can|could|would|will) (you|we|i)\b|\bplease (send|call|ring|email|confirm|book|quote|advise|let me know|reply)\b|\bhow much\b|\bwhat('s| is| are) (the|your)\b|\bsend (me|us)\b|\b(call|ring|phone) (me|us)\b|\bquote\b|\binvoice\b|\bdeposit\b|\b(book|reserve) (me|us|it|this|the)\b|\b(ready|want|wish|like|keen) to book\b|\bi('d| would) like (a|to)\b/i

/** The customer is already committing / paying: they want action now, not silence until a later month. */
const COMMIT_NOW_RE = /\b(confirm(ed|ing)?|go(ing)? ahead|proceed|paid|paying|payment|transfer(red)?|let'?s book|booked)\b/i

/**
 * The stored email text is Graph's `bodyPreview` (about 255 chars). When nothing was cut off as quoted
 * history and the text fills the preview, the end of the reply is probably missing (a question or
 * a "but please call me" could sit in the lost part), so we do nothing.
 */
export function looksTruncated(rawBody: string, cleaned: string): boolean {
  return rawBody.trim().length >= 240 && cleaned.length >= rawBody.trim().length - 2
}

const DECLINE_RE = /\b(not interested|unsubscribe|remove me|stop (emailing|contacting|sending)|do not contact|don'?t contact|take me off)\b/i

/** Short-circuit before spending a model call. Returns a skip reason, or null to proceed. */
export function prefilterReply(cleaned: string): string | null {
  if (!cleaned) return 'empty_body'
  if (AUTO_REPLY_RE.test(cleaned)) return 'auto_reply'
  if (DECLINE_RE.test(cleaned)) return 'declines_contact'
  if (cleaned.includes('?')) return 'asks_question'
  if (ASK_NOW_RE.test(cleaned)) return 'asks_now'
  if (COMMIT_NOW_RE.test(cleaned)) return 'commits_now'
  if (findMonthTokens(cleaned).length === 0) return 'no_date_token'
  return null
}

// ---------------------------------------------------------------------------
// Month / year tokens
// ---------------------------------------------------------------------------

const MONTHS: ReadonlyArray<readonly [string, number]> = [
  ['january', 1], ['jan', 1], ['february', 2], ['feb', 2], ['march', 3], ['mar', 3], ['april', 4], ['apr', 4],
  ['june', 6], ['jun', 6], ['july', 7], ['jul', 7], ['august', 8], ['aug', 8],
  ['september', 9], ['sept', 9], ['sep', 9], ['october', 10], ['oct', 10], ['november', 11], ['nov', 11],
  ['december', 12], ['dec', 12],
]
const MONTH_RE = new RegExp(`\\b(${MONTHS.map(([n]) => n).join('|')})\\b`, 'gi')
/** "may" is also a verb: count it only as a capitalised month after a preposition ("in May"). */
const MAY_RE = /\b(?:in|during|for|until|around|by|early|of|next|this)\s+May\b/g
const MONTH_NUM = new Map<string, number>(MONTHS)
const YEAR_RE = /\b(20[2-3]\d)\b/g

/** Month numbers (1-12) named in the text, in order of appearance (duplicates kept). */
export function findMonthTokens(text: string): number[] {
  const found: Array<{ at: number; month: number }> = []
  for (const m of text.matchAll(MONTH_RE)) {
    const n = MONTH_NUM.get(m[1].toLowerCase())
    if (n && m.index !== undefined) found.push({ at: m.index, month: n })
  }
  for (const m of text.matchAll(MAY_RE)) {
    if (m.index !== undefined) found.push({ at: m.index, month: 5 })
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.month)
}

export function findYearTokens(text: string): number[] {
  return [...text.matchAll(YEAR_RE)].map((m) => Number(m[1]))
}

/** Qualifiers that move the meaning off "the start of that month" -> unsure -> no action. */
const QUALIFIER_RE = /\b(after|before|end of|late|mid|middle of|second half|towards|toward|around the end)\b/i

const PAST_OR_REJECTING_RE =
  /\b(was|were|did|had|has|have|been|went|preferred|prefer|booked|already|last|ago|instead|rather|but|however|unfortunately|cannot|can't|won't|not)\b/i

const RECONTACT_CUE_RE =
  /\b(touch base|get back to me|get in touch|in touch|contact me|reach out|follow[- ]?up|call me|ring me|email me|come back|come back to|speak|talk|chat|revisit|remind me|be in contact|catch up|reconnect|check in)\b/i
const TRAVEL_CUE_RE =
  /\b(keen|plan|planning|planned|travel|travelling|traveling|trip|tour|holiday|vacation|go|going|visit|visiting|join|looking|interested|aim|aiming|hope|hoping|want|wish)\b/i

// ---------------------------------------------------------------------------
// Model output contract + verification
// ---------------------------------------------------------------------------

export const ExtractionSchema = z.object({
  kind: z.enum(['recontact', 'travel_window', 'none']),
  /** Verbatim words from the customer's message. Empty when kind is none. */
  quote: z.string().max(300),
  month: z.number().int().min(1).max(12).nullable(),
  year: z.number().int().min(2026).max(2040).nullable(),
})
export type Extraction = z.infer<typeof ExtractionSchema>

function normaliseForMatch(s: string): string {
  return s
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

export interface ReplyRecontactDecision {
  action: 'snooze'
  kind: 'recontact' | 'travel_window'
  /** ISO instant: start of the target day in the client's time zone. */
  until: string
  quote: string
  targetMonth: number
  targetYear: number
  /** Only for travel_window: the travel month start and the lead used. */
  travelStart: string | null
  leadMonths: number | null
}

export type ReplyRecontactResult = ReplyRecontactDecision | { action: 'skip'; reason: string }

export interface DecideInput {
  /** The customer's new text, already cleaned with stripQuotedHistory. */
  cleanedBody: string
  /** The stored text before quoted history was cut (enables the truncation check). */
  rawBody?: string
  extraction: Extraction
  config: ReplyRecontactConfig
  now: Date
  /** Existing contacts.snooze_until, if any. A later one is never shortened. */
  existingSnoozeUntil: string | null
}

const skip = (reason: string): { action: 'skip'; reason: string } => ({ action: 'skip', reason })

/** Month arithmetic on (year, month) pairs: month is 1-12, delta may be negative. */
function shiftMonth(year: number, month: number, delta: number): { y: number; m: number } {
  const idx = year * 12 + (month - 1) + delta
  return { y: Math.floor(idx / 12), m: (idx % 12) + 1 }
}

export function decideReplyRecontact(input: DecideInput): ReplyRecontactResult {
  const { cleanedBody, extraction, config, now } = input
  if (!config.enabled) return skip('switch_off')

  if (input.rawBody !== undefined && looksTruncated(input.rawBody, cleanedBody)) return skip('preview_truncated')
  const pre = prefilterReply(cleanedBody)
  if (pre) return skip(pre)
  if (extraction.kind === 'none') return skip('model_found_nothing')

  // --- the quote must be the customer's own words, in the NEW text ---------------------------
  const quote = extraction.quote.trim().replace(/^["'“‘]+|["'”’]+$/g, '').trim()
  if (quote.length < 8) return skip('quote_too_short')
  if (!normaliseForMatch(cleanedBody).includes(normaliseForMatch(quote))) return skip('quote_not_in_customer_text')
  if (QUALIFIER_RE.test(quote)) return skip('qualifier_unsure')
  // A month the customer talks about in the past tense ("we preferred Japan in August") is a trip
  // they already chose elsewhere, not a time to come back.
  if (PAST_OR_REJECTING_RE.test(quote)) return skip('past_or_rejected_time')

  // --- explicit tokens inside the quote ------------------------------------------------------
  const months = [...new Set(findMonthTokens(quote))]
  if (months.length !== 1) return skip(months.length === 0 ? 'quote_has_no_month' : 'quote_has_several_months')
  const quotedMonth = months[0]
  if (extraction.month !== quotedMonth) return skip('model_month_disagrees_with_quote')

  const years = [...new Set(findYearTokens(quote))]
  if (years.length > 1) return skip('quote_has_several_years')

  const today = localCalendarDate(now, config.timeZone)
  let targetYear: number
  if (years.length === 1) {
    targetYear = years[0]
    if (extraction.year !== null && extraction.year !== targetYear) return skip('model_year_disagrees_with_quote')
  } else {
    // No year written: the next occurrence of that month. The current month is ambiguous -> no action.
    if (quotedMonth === today.m) return skip('current_month_ambiguous')
    targetYear = quotedMonth > today.m ? today.y : today.y + 1
    if (extraction.year !== null && extraction.year !== targetYear) return skip('model_year_disagrees_with_inferred')
  }

  // --- which case ----------------------------------------------------------------------------
  let target = { y: targetYear, m: quotedMonth }
  let travelStart: string | null = null
  let leadMonths: number | null = null
  if (extraction.kind === 'recontact') {
    if (!RECONTACT_CUE_RE.test(quote)) return skip('recontact_without_cue')
  } else {
    if (!TRAVEL_CUE_RE.test(quote)) return skip('travel_window_without_cue')
    leadMonths = config.leadMonths
    travelStart = `${targetYear}-${String(quotedMonth).padStart(2, '0')}-01`
    target = shiftMonth(targetYear, quotedMonth, -leadMonths)
  }

  const untilDate = localWallToInstant(target.y, target.m, 1, 0, 0, config.timeZone)
  const aheadDays = (untilDate.getTime() - now.getTime()) / DAY_MS
  if (aheadDays < MIN_SNOOZE_AHEAD_DAYS) return skip('less_than_14_days_away')
  if (aheadDays > MAX_SNOOZE_DAYS) return skip('beyond_365_day_cap')

  const existing = input.existingSnoozeUntil ? new Date(input.existingSnoozeUntil).getTime() : NaN
  if (!Number.isNaN(existing) && existing >= untilDate.getTime()) return skip('existing_snooze_is_later_or_equal')

  return {
    action: 'snooze',
    kind: extraction.kind,
    until: untilDate.toISOString(),
    quote,
    targetMonth: quotedMonth,
    targetYear,
    travelStart,
    leadMonths,
  }
}

/** Staff-facing note (Chinese), quoting the customer's own words. */
export function buildStaffNote(d: ReplyRecontactDecision, untilLabel: string): string {
  if (d.kind === 'recontact') {
    return `客人回信说："${d.quote}"，系统自动放到 ${untilLabel} 再联系（不对可在客人页取消推迟）`
  }
  return `客人回信说："${d.quote}"，旅行在 ${d.targetYear}/${d.targetMonth}，按提前 ${d.leadMonths} 个月提醒，系统自动放到 ${untilLabel} 再联系（不对可在客人页取消推迟）`
}
