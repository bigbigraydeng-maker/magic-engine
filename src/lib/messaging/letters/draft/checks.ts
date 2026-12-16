/**
 * Auto-draft of countdown letters: the checks a model-written draft must pass before it is stored. Pure.
 *
 * The rule behind every check: the draft may only say what the references (letters a person registered) or the
 * booking facts already say. A draft that fails any check is NOT stored; the receipt gets the problem CODES only
 * (never a piece of the text). Passing does not make a letter sendable: it is stored switched off for a person.
 *
 * Known limits (a person reviewing the draft still has to catch these): a sentence of another group that carries no
 * date, number, link or tour name of its own (e.g. advice that only fits another route) passes; so does a small number
 * reused for something else (a list's "3." as "3 months").
 */

import { toDayNumber } from '../dates'
import type { NzDate } from '../types'
import type { Reference } from './select'

export type DraftProblem =
  | 'empty'
  | 'too_short'
  | 'too_long'
  | 'subject_too_long'
  | 'tour_name_missing'
  | 'other_tour_named'
  | 'placeholder_not_allowed'
  | 'leftover_marker'
  | 'link_not_in_references'
  | 'number_not_in_references'
  | 'number_word_not_in_references'
  | 'phone_not_in_references'
  | 'money_or_promise_not_in_references'
  | 'other_group_date'
  | 'month_not_in_references'

export interface DraftText {
  subject: string
  body: string
}

export interface DraftFacts {
  /** The name a letter uses for the target tour. */
  tourName: string
  /** Names of the client's other tours: the draft must not name them. One-word names are ignored (everyday words). */
  otherTourNames: readonly string[]
  /** The target tour's short code (keys.tourCodeOf): tells this group's own earlier letters from other groups'. */
  tourCode: string
  departOn: NzDate
  sendDate: NzDate
  /** Months left as a number, or null for the weekly letters. */
  monthsLeft: number | null
}

export interface CheckResult {
  ok: boolean
  problems: DraftProblem[]
}

export const BODY_MIN = 400
export const BODY_MAX = 4000
export const SUBJECT_MAX = 120
export const ALLOWED_PLACEHOLDER = '{{first_name}}'

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety', 'hundred', 'thousand', 'half', 'double', 'twice', 'dozen']
/** Words that state a price or a promise. Each may appear only if a reference uses it. */
const MONEY_WORDS = ['dollar', 'dollars', 'yuan', 'bucks', 'nzd', 'aud', 'usd', 'rmb', 'cny', 'free', 'refund', 'refunds', 'refundable', 'discount', 'discounts', 'deposit', 'upgrade', 'upgrades', 'complimentary', 'guarantee', 'guaranteed', 'price', 'prices', 'cost', 'costs', 'fee', 'fees', 'voucher', 'credit', 'payment', 'payments', 'pay', 'paid', 'charge', 'charged', 'balance', 'invoice', 'owing', 'due']

const LINK_RE = /(?:https?:\/\/|www\.)[^\s)>\]"']+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}|\b(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s)>\]"']*)?/gi
const DOUBLE_BRACE_RE = /\{\{[^}]*\}\}/g
/** Fill-me markers, other merge-tag styles, bracketed notes and markdown a model leaves behind. */
const MARKER_RE = /【|】|\[[^\]]{0,60}\]|\b(?:TODO|TBC|TBD|XXX)\b|<[A-Za-z][A-Za-z _-]{0,40}>|\{|\}|\*\||\|\*|_{3,}|\((?:insert|fill in)\b|%[A-Z_]{3,}%|\*\*|^#{1,6}\s/im
const SYMBOL_MONEY_RE = /[$¥€£元]\s?\d[\d,.]*|\d[\d,.]*\s?(?:%\s?off|元)/gi
const PHONE_RE = /\d{3,}(?:[ -]\d{3,})+/g

/** Full-width forms to plain ones, curly quotes to straight: so "９" is 9 and "Xi’an" is "Xi'an". */
export function plain(text: string): string {
  return text.normalize('NFKC').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
}

function stripTrailing(token: string): string {
  return token.replace(/[.,;:!?]+$/, '')
}

/**
 * A link as compared: host in lower case, path, and every query parameter except tracking (`utm_*`), sorted.
 * So the same page with other tracking is the same link; another `?v=` is another link. Not a URL → lower-cased text.
 */
export function linkIdentity(raw: string): string {
  const token = stripTrailing(raw)
  const withScheme = /^https?:\/\//i.test(token) ? token : /^www\./i.test(token) ? `https://${token}` : null
  if (withScheme === null) return token.toLowerCase()
  try {
    const u = new URL(withScheme)
    const kept = Array.from(u.searchParams.entries()).filter(([k]) => !k.toLowerCase().startsWith('utm_')).sort(([a], [b]) => a.localeCompare(b))
    const query = kept.map(([k, v]) => `${k}=${v}`).join('&')
    return `${u.host.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${query === '' ? '' : `?${query}`}${u.hash}`
  } catch {
    return token.toLowerCase()
  }
}

/** Links, bare domains and email addresses in a text. */
export function linksOf(text: string): string[] {
  return (plain(text).match(LINK_RE) ?? []).map(stripTrailing)
}

function withoutLinks(text: string): string {
  return plain(text).replace(LINK_RE, ' ')
}

/** Digit runs outside links, any script's digits read as plain ones. `1,200` counts as `1200`. */
export function numbersOf(text: string): string[] {
  return (withoutLinks(text).match(/\d[\d,]*\d|\d/g) ?? []).map((n) => n.replace(/,/g, ''))
}

function wordsOf(text: string): Set<string> {
  return new Set(withoutLinks(text).toLowerCase().match(/[a-z]+/g) ?? [])
}

function escapeRegex(v: string): string {
  return v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** "Shanghai & Beyond" and "Shanghai and Beyond" are the same name; so are curly and straight quotes. */
function nameForm(text: string): string {
  return plain(text).replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ')
}

/** Does the text carry this name as whole words? */
export function namesIt(text: string, name: string): boolean {
  const wanted = nameForm(name).trim()
  if (wanted === '') return false
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(wanted)}(?![A-Za-z0-9])`).test(nameForm(text))
}

function dayMonth(date: NzDate): string {
  const [, m, d] = date.split('-').map((p) => Number(p))
  return `${d} ${MONTHS[m - 1] ?? ''}`
}

function monthOf(date: NzDate): string {
  return MONTHS[Number(date.split('-')[1]) - 1] ?? ''
}

function sizeProblems(draft: DraftText): DraftProblem[] {
  const body = draft.body.trim()
  if (body === '' || draft.subject.trim() === '') return ['empty']
  const out: DraftProblem[] = []
  if (body.length < BODY_MIN) out.push('too_short')
  if (body.length > BODY_MAX) out.push('too_long')
  if (draft.subject.trim().length > SUBJECT_MAX) out.push('subject_too_long')
  return out
}

function markerProblems(draft: DraftText): DraftProblem[] {
  const out: DraftProblem[] = []
  const inBody = draft.body.match(DOUBLE_BRACE_RE) ?? []
  const greetingOnly = inBody.length === 1 && inBody[0] === ALLOWED_PLACEHOLDER
  if (!greetingOnly || DOUBLE_BRACE_RE.test(draft.subject)) out.push('placeholder_not_allowed')
  DOUBLE_BRACE_RE.lastIndex = 0
  const rest = withoutLinks(`${draft.subject}\n${draft.body}`.split(ALLOWED_PLACEHOLDER).join('x'))
  if (MARKER_RE.test(rest)) out.push('leftover_marker')
  return out
}

function linkProblems(text: string, source: string): DraftProblem[] {
  const known = new Set(linksOf(source).map(linkIdentity))
  return linksOf(text).some((l) => !known.has(linkIdentity(l))) ? ['link_not_in_references'] : []
}

function numberProblems(text: string, source: string, facts: DraftFacts): DraftProblem[] {
  const out: DraftProblem[] = []
  const given = [facts.departOn, facts.sendDate].flatMap((date) => [date.split('-')[0], String(Number(date.split('-')[2]))])
  const knownNumbers = new Set([...numbersOf(source), ...given, ...(facts.monthsLeft === null ? [] : [String(facts.monthsLeft)])])
  if (numbersOf(text).some((n) => !knownNumbers.has(n))) out.push('number_not_in_references')
  const sourceWords = wordsOf(source)
  const stageWord = facts.monthsLeft === null ? null : NUMBER_WORDS[facts.monthsLeft - 1] ?? null
  const words = wordsOf(text)
  if (NUMBER_WORDS.some((w) => words.has(w) && !sourceWords.has(w) && w !== stageWord)) out.push('number_word_not_in_references')
  const knownPhones = new Set((withoutLinks(source).match(PHONE_RE) ?? []).map((p) => p.replace(/\D/g, '')))
  if ((withoutLinks(text).match(PHONE_RE) ?? []).some((p) => !knownPhones.has(p.replace(/\D/g, '')))) out.push('phone_not_in_references')
  return out
}

function moneyProblems(text: string, source: string): DraftProblem[] {
  const sourceWords = wordsOf(source)
  const words = wordsOf(text)
  const newWord = MONEY_WORDS.some((w) => words.has(w) && !sourceWords.has(w))
  const squash = (v: string) => v.replace(/\s/g, '').toLowerCase()
  const knownAmounts = new Set((withoutLinks(source).match(SYMBOL_MONEY_RE) ?? []).map(squash))
  const newAmount = (withoutLinks(text).match(SYMBOL_MONEY_RE) ?? []).some((a) => !knownAmounts.has(squash(a)))
  return newWord || newAmount ? ['money_or_promise_not_in_references'] : []
}

const MONTH_ALT = MONTHS.join('|')
const DAY_FIRST_RE = new RegExp(`(?<!\\d)(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*[–-]\\s*(\\d{1,2})(?:st|nd|rd|th)?)?\\s+(?:of\\s+)?(${MONTH_ALT})\\b`, 'gi')
const MONTH_FIRST_RE = new RegExp(`\\b(${MONTH_ALT})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d°])\\b`, 'gi')

/** Calendar days a text names, as "11 march": "11 March", "12–16 March" (both ends), "March 11", "11th of March". */
export function daysNamed(text: string): string[] {
  const body = withoutLinks(text)
  const out: string[] = []
  for (const m of body.matchAll(DAY_FIRST_RE)) {
    out.push(`${Number(m[1])} ${m[3].toLowerCase()}`)
    if (m[2] !== undefined) out.push(`${Number(m[2])} ${m[3].toLowerCase()}`)
  }
  for (const m of body.matchAll(MONTH_FIRST_RE)) out.push(`${Number(m[2])} ${m[1].toLowerCase()}`)
  return out
}

/** How long after its departure day a group is taken to be travelling: days in that window are its itinerary. */
export const TRIP_WINDOW_DAYS = 30

/** Is "12 march" inside the trip of a group leaving on `departOn` (that year or the next)? */
function insideTrip(day: string, departOn: NzDate): boolean {
  const [d, monthName] = day.split(' ')
  const month = MONTHS.indexOf(monthName) + 1
  const start = toDayNumber(departOn)
  if (start === null || month === 0) return false
  const year = Number(departOn.split('-')[0])
  return [year, year + 1].some((y) => {
    const n = toDayNumber(`${y}-${String(month).padStart(2, '0')}-${d.padStart(2, '0')}`)
    return n !== null && n >= start && n <= start + TRIP_WINDOW_DAYS
  })
}

/**
 * Another group's itinerary must not be carried over. A calendar day in the draft is refused when it lies inside the
 * trip of a reference's group (departure day to TRIP_WINDOW_DAYS later) that is not the target group, unless it is the
 * target's own departure or send day or this group's own earlier letter carries it. A day outside every other
 * group's trip (a festival, a deadline) is the month's shared content and passes. Also refused: a day no reference
 * carries at all, and month names neither the target dates nor a reference carry.
 */
function dateProblems(text: string, source: string, facts: DraftFacts, references: readonly Reference[]): DraftProblem[] {
  const out: DraftProblem[] = []
  const own = new Set([dayMonth(facts.departOn), dayMonth(facts.sendDate)])
  const known = new Set<string>()
  const otherGroups = new Set<NzDate>()
  for (const ref of references) {
    const sameGroup = ref.letter.tourCode === facts.tourCode && ref.letter.departOn === facts.departOn
    for (const day of daysNamed(`${ref.letter.subject}\n${ref.letter.body}`)) (sameGroup ? own : known).add(day)
    if (!sameGroup) otherGroups.add(ref.letter.departOn)
  }
  const foreign = (day: string) => !own.has(day) && (!known.has(day) || Array.from(otherGroups).some((departOn) => insideTrip(day, departOn)))
  if (daysNamed(text).some(foreign)) out.push('other_group_date')
  const body = withoutLinks(text)
  const allowed = new Set([monthOf(facts.departOn), monthOf(facts.sendDate), ...MONTHS.filter((m) => new RegExp(`\\b${m}\\b`, 'i').test(withoutLinks(source)))])
  // "may" and "march" are also everyday words: only the capitalised form next to a day or after "in" counts for "May".
  const used = MONTHS.filter((m) => (m === 'may' ? /\d\s+May\b|\bMay\s+\d|\bin May\b/.test(body) : new RegExp(`\\b${m[0].toUpperCase()}${m.slice(1)}\\b`).test(body)))
  if (used.some((m) => !allowed.has(m))) out.push('month_not_in_references')
  return out
}

function nameProblems(draft: DraftText, facts: DraftFacts): DraftProblem[] {
  const out: DraftProblem[] = []
  const target = nameForm(facts.tourName).trim()
  const text = `${draft.subject}\n${draft.body}`
  // A one-word name is an everyday word ("Highlights this month"); a name inside the target's own name is the target.
  const others = facts.otherTourNames.map((n) => nameForm(n).trim()).filter((n) => n.split(' ').length >= 2 && n !== target && !target.includes(n))
  const longer = others.filter((n) => n.includes(target))
  const withoutLonger = longer.reduce((t, n) => t.split(n).join(' '), nameForm(draft.body))
  if (!namesIt(withoutLonger, facts.tourName)) out.push('tour_name_missing')
  if (others.some((name) => namesIt(text, name))) out.push('other_tour_named')
  return out
}

/** Every check; `ok` only when none fires. */
export function checkDraft(draft: DraftText, facts: DraftFacts, references: readonly Reference[]): CheckResult {
  const size = sizeProblems(draft)
  if (size.includes('empty')) return { ok: false, problems: size }
  const text = `${draft.subject}\n${draft.body}`
  const source = references.map((r) => `${r.letter.subject}\n${r.letter.body}`).join('\n')
  const problems = [
    ...size,
    ...markerProblems(draft),
    ...linkProblems(text, source),
    ...numberProblems(text, source, facts),
    ...moneyProblems(text, source),
    ...dateProblems(text, source, facts, references),
    ...nameProblems(draft, facts),
  ]
  return { ok: problems.length === 0, problems }
}
