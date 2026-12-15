/**
 * The "跟进信" page's list: guests in the "still opening our emails" group who are due one personal follow-up letter
 * today, and the re-check of one guest at the moment a letter is released. Read-only. The page drafts each letter
 * with the existing AI follow-up writer; a person releases it; the send goes through the existing send path, where
 * every send check still runs.
 *
 * ## Who does what (PM 2026-11-28: "确保 AI 和 human 可以分工合作好")
 *
 * The staff's own list decides first. Every guest is put through the same judgement as "今天先联系" (`segmentContact`):
 * a guest that list gives to staff today — replied, a callback due, a new lead, clicked a link, reading the site —
 * is staff's, and so is a guest it has parked or excluded (says "later", said no, bad number). The AI may draft only
 * for the quiet ones: a conversation that went silent, and guests that list has handed to "the system keeps in touch".
 * (On the quiet conversations the staff list still says "pick the longest-waiting and write a line": staff may do
 * that too. Whoever moves first wins — a staff contact takes the guest off this page, a released letter greys the
 * guest on theirs.)
 *
 * On top of that, the AI stays out when:
 *   a callback is set (in the future, or in the last `quietDays` days: the staff member is on it);
 *   the guest said no, or "not now", and has not come back since;
 *   anything human happened in the last `quietDays` days, on either side and on any channel — a call even if nobody
 *   answered, a personal mail, a WhatsApp or Messenger message, a staff note;
 *   the sales mailbox wrote to the guest in the last `onePerDays` days, whoever wrote;
 *   `maxUnanswered` letters have gone out since the guest last wrote, rang or filled a form, with no answer;
 *   the guest already got `weeklyMax` mails in 7 days, bulk mails included (the client's own cap).
 * And at most `dailyMax` letters a day leave the sales mailbox from "write it yourself" letters.
 *
 * ## A second way in: our own letter got no answer (PM 2026-12-15 「加」)
 *
 * Staff wrote the guest a personal mail (a quote, an itinerary, an answer) and nothing has happened since, on either
 * side, for `staffMailDays` days: the guest is due a short follow-up draft here, without waiting the `quietDays`, and
 * whether or not they still open our mails (the groups "warm", "cold" and "qualified"). Only up to `staffMailMaxDays`
 * days after that mail: older ones are not brought up by this rule (the backlog is not PM's ask), and from then on the
 * ordinary rule above applies. Everything else is the same judgement: staff's list first, callback, said no, one per
 * 30 days counted from sends AFTER that mail, two unanswered, weekly cap, same person as a booked guest, daily cap.
 * "A personal mail of ours" is read the way the morning mail reads it: an outbound e-mail that is not machine-sent
 * and that the mailbox sync stored with the other party (`metadata.counterparty`), i.e. written in the mailbox itself.
 * Two things that look like one and are not:
 *   · a letter the CRM sent (a template, a released AI draft) whose own record was lost, so the sync stored it like a
 *     mailbox mail: the send log has a row at that moment (`SAME_MAIL_SLACK_MS` either side) — not a staff mail, and
 *     the ordinary "one per 30 days" stops a second letter;
 *   · a forward in the guest's thread (to a hotel, an airline): the sync files it under the guest — a subject that
 *     starts with FW / Fwd is never the mail a guest is waiting on.
 * Known limits: a personal mail written in the CRM's own compose box carries no other party and does not start this
 * rule; rows imported from a follow-up sheet are dated by the enquiry, so a call noted there after the mail is not
 * seen (no client's sheet has synced since 2026-10).
 *
 * A person releases — every letter is read, checked and ticked by a person. Nothing is sent unticked.
 * Back to staff — the moment the guest answers, the grouping moves them to "waiting for a reply": staff's list.
 *
 * The list is only a snapshot. `checkLetterRelease` runs the whole judgement again for the one guest at the moment
 * of release, so a call made an hour after the page was opened stops the letter. What it cannot see: a mail written
 * in the mailbox itself that has not been synced in yet, and a second send started in the same few seconds (the send
 * path's own lock and weekly cap are the backstop there; the daily cap can be passed by one in that window).
 *
 * Every read throws on error: this list decides who is written to, so a half read is no list at all.
 */

import type { ComposePreview } from '@/lib/microsoft/mail-send-new'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { buildContactModel, type ContactRowLike, type StageMetaLike, type TouchpointRowLike } from '@/lib/crm/contact-model'
import { localDayStartMs } from '@/lib/crm/day-list'
import { contactCardTitle } from '@/lib/crm/display-name'
import { segmentContact, type Segment, type SiteReading, type TouchpointLike } from '@/lib/crm/segments'
import { uuidFromSeed } from '@/lib/crm/stable-uuid'
import { sameAsBookedGuest, type BookedIdentity } from './booked-identity'
import type { FollowupProgressDetail } from './load'

export interface LetterRules {
  quietDays: number
  onePerDays: number
  maxUnanswered: number
  weeklyMax: number
  dailyMax: number
  /** Days of silence after a personal mail of ours before a follow-up is drafted. */
  staffMailDays: number
  /** After this many days the "our mail got no answer" rule no longer brings the guest up. */
  staffMailMaxDays: number
}

export const DEFAULT_LETTER_RULES: LetterRules = { quietDays: 14, onePerDays: 30, maxUnanswered: 2, weeklyMax: 2, dailyMax: 10, staffMailDays: 5, staffMailMaxDays: 14 }

/** Why a guest is on the list: the long quiet, or a personal mail of ours that got no answer. */
export type LetterReason = 'quiet' | 'staff_mail'

/** A send-log row this close to a "staff mail", either side, means that mail is the CRM's own letter (see the header). */
const SAME_MAIL_SLACK_MS = 30 * 60 * 1000
/** …and a row up to this long BEFORE it too: a send that timed out can leave the outbox late. Costs only a listing. */
const SAME_MAIL_BEFORE_MS = 6 * 60 * 60 * 1000

export type LetterStatus =
  | 'due'
  | 'staff_today'      // the staff's own list gives this guest to staff today
  | 'parked'           // that list has parked or excluded the guest
  | 'callback_set'
  | 'declined'
  | 'recent_activity'
  | 'already_written'
  | 'no_reply_stop'
  | 'weekly_limit'
  | 'same_as_booked'   // the same person as a guest who already booked (a second record)

/**
 * Segments of the staff's list where nobody is expected to ring today: a conversation that went quiet, and a guest
 * the list has handed to "the system keeps in touch". The only ones the AI may draft for. "Rang once, no answer"
 * is not here: that list asks staff to ring again.
 */
const AI_MAY_WRITE: ReadonlySet<Segment> = new Set<Segment>(['stale_conversation', 'handoff_sop'])
/** Segments that list has set aside: nobody acts now, the AI included. */
const PARKED: ReadonlySet<Segment> = new Set<Segment>(['nurture_future', 'excluded', 'not_enquiry_suspect'])
const NEGATIVE_OUTCOMES: ReadonlySet<string> = new Set(['not_interested', 'not_interested_now'])

const DAY_MS = 86_400_000

function ms(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null
  const n = Date.parse(iso)
  return Number.isFinite(n) ? n : null
}

export interface LetterFacts {
  segment: Segment
  /** Latest thing a person did or the guest did, on any channel (machine sends and mail opens are not it). */
  lastActivityAt: string | null
  /** The callback time on the latest record that set one. */
  callbackAt: string | null
  /** The guest said no or "not now" and has not come back since. */
  declined: boolean
  /** Every send to this guest from the sales mailbox on record (pending or sent). */
  sendTimes: readonly string[]
  /** Last time the guest wrote, rang or filled a form. */
  lastGuestSignalAt: string | null
  /** Bulk mails in the last 7 days that the mailbox's own count cannot see. */
  bulkLast7Days: number
  /** The latest personal mail staff wrote this guest from the mailbox; null / absent = none on record. */
  staffMailAt?: string | null
  /** Outbound e-mails to this guest on record in the last 7 days, whoever sent them; absent = not counted. */
  mailsLast7Days?: number
}

/**
 * Is the guest waiting on a personal mail of ours: it is the latest human thing on either side, and it is
 * `staffMailDays`..`staffMailMaxDays` days old, and the send log has no row at that moment. A date that cannot be
 * read is "no".
 */
export function staffMailWaiting(f: Pick<LetterFacts, 'staffMailAt' | 'lastActivityAt'> & { sendTimes?: readonly string[] }, now: Date, rules: LetterRules = DEFAULT_LETTER_RULES): boolean {
  const mail = ms(f.staffMailAt)
  const activity = ms(f.lastActivityAt)
  if (mail === null || activity === null || activity > mail) return false
  // The send log knows this mail (or cannot be read): it is the CRM's own letter, not one staff wrote in the mailbox.
  if ((f.sendTimes ?? []).some((s) => { const d = (ms(s) ?? mail) - mail; return d <= SAME_MAIL_SLACK_MS && d >= -SAME_MAIL_BEFORE_MS })) return false
  const age = now.getTime() - mail
  return age >= rules.staffMailDays * DAY_MS && age <= rules.staffMailMaxDays * DAY_MS
}

/** One guest of the group: due a letter, or why not. Pure. A date that cannot be read counts as "just now" (stay away). */
export function letterStatus(f: LetterFacts, now: Date, rules: LetterRules = DEFAULT_LETTER_RULES): LetterStatus {
  const t = now.getTime()
  const at = (iso: string | null): number | null => (iso === null ? null : (ms(iso) ?? t))
  if (PARKED.has(f.segment)) return 'parked'
  if (!AI_MAY_WRITE.has(f.segment)) return 'staff_today'
  if (f.declined) return 'declined'
  const callback = at(f.callbackAt)
  if (callback !== null && (callback > t || t - callback < rules.quietDays * DAY_MS)) return 'callback_set'
  const waiting = staffMailWaiting(f, now, rules)
  const activity = at(f.lastActivityAt)
  if (!waiting && activity !== null && t - activity < rules.quietDays * DAY_MS) return 'recent_activity'
  const sends = f.sendTimes.map((s) => ms(s) ?? t)
  // Waiting on staff's own mail: a letter from before that mail does not hold the follow-up back; one after it does.
  const mailAt = waiting ? (ms(f.staffMailAt) ?? t) : Number.NEGATIVE_INFINITY
  if (sends.some((s) => t - s < rules.onePerDays * DAY_MS && s > mailAt)) return 'already_written'
  const signal = at(f.lastGuestSignalAt) ?? 0
  if (sends.filter((s) => s > signal).length >= rules.maxUnanswered) return 'no_reply_stop'
  // The staff mail itself counts in the mailbox's 7-day number while it is that young: do not list a guest the send
  // check would refuse (they would take a place on the day's list and could not be released).
  const ownMail = waiting && t - (ms(f.staffMailAt) ?? t) < 7 * DAY_MS ? 1 : 0
  const weekly = waiting ? Math.max(f.bulkLast7Days + ownMail, f.mailsLast7Days ?? 0) : f.bulkLast7Days
  if (weekly >= rules.weeklyMax) return 'weekly_limit'
  return 'due'
}

function isHumanSide(t: TouchpointLike): boolean {
  return !t.automated && !t.engagement && !t.action
}

const FORWARD_SUBJECT = /^\s*(fw|fwd|转发|轉發|轉寄|转寄)\s*[:：]/i

/** The latest personal mail staff wrote from the mailbox (see the file header), or null. Exported for tests. */
export function latestStaffMailAt(rows: readonly TouchpointRowLike[]): string | null {
  let best: string | null = null
  for (const r of rows) {
    if (r.channel !== 'email' || r.direction !== 'outbound') continue
    if (isAutomatedTouch(r.source, r.metadata ?? {}) || typeof r.metadata?.counterparty !== 'string') continue
    if (FORWARD_SUBJECT.test(typeof r.metadata.subject === 'string' ? r.metadata.subject : '')) continue
    const when = ms(r.occurred_at)
    if (when !== null && (best === null || when > (ms(best) ?? 0))) best = r.occurred_at
  }
  return best
}

/** The dated facts the rules read, from the same touch model the staff's list is built on. Exported for tests. */
export function activityFacts(touches: readonly TouchpointLike[]): Pick<LetterFacts, 'lastActivityAt' | 'callbackAt' | 'declined'> {
  let lastActivity: string | null = null
  let callback: { at: string; set: number } | null = null
  let negative = 0
  let lastGuest = 0
  for (const tp of touches) {
    const when = ms(tp.occurredAt) ?? 0
    if (isHumanSide(tp) && (lastActivity === null || when > (ms(lastActivity) ?? 0))) lastActivity = tp.occurredAt
    if (tp.callbackAt && (callback === null || when > callback.set)) callback = { at: tp.callbackAt, set: when }
    if ((tp.outcome && NEGATIVE_OUTCOMES.has(tp.outcome)) || tp.callStance) negative = Math.max(negative, when)
    if (tp.direction === 'inbound' && isHumanSide(tp)) lastGuest = Math.max(lastGuest, when)
  }
  return { lastActivityAt: lastActivity, callbackAt: callback?.at ?? null, declined: negative > 0 && lastGuest <= negative }
}

/**
 * One request id per guest per round. The round is "nothing human has happened since": any new call, message or
 * note changes the id, so a letter drafted before it cannot be released after it.
 */
export function letterRequestId(contactId: string, lastActivityAt: string | null): string {
  return uuidFromSeed(`followup-letter:${contactId}:${lastActivityAt === null ? 'never' : (ms(lastActivityAt) ?? lastActivityAt)}`)
}

export interface GuestRows {
  contacts: ContactRowLike[]
  touches: TouchpointRowLike[]
  stageMeta: Map<string, StageMetaLike>
  siteReading: ReadonlyMap<string, SiteReading>
}

export interface LetterListDeps {
  timeZone: string
  /** The client's own "at most N mails per guest per 7 days"; null = not set, the default applies. */
  weeklyMax: number | null
  /** The whole book, or one guest when an id is given. */
  loadProgress(only: string | null): Promise<FollowupProgressDetail>
  /** Contact rows, every touch (with the note text), the stage list and who is reading the site, for these guests. */
  loadGuestRows(ids: readonly string[]): Promise<GuestRows>
  /** contactId → every send of ours in the CRM send log (pending or sent). Throws on a read error. */
  loadSendTimes(ids: readonly string[]): Promise<Map<string, string[]>>
  /** Everyone of this client who already booked, by email / phone / name. Throws on a read error (no guard, no list). */
  loadBookedIdentity(): Promise<BookedIdentity>
  /** How many "write it yourself" letters left the sales mailbox since this moment (today, client time). */
  countSentSince(sinceIso: string): Promise<number>
  loadNames(ids: string[]): Promise<Map<string, string | null>>
  compose(contactId: string): Promise<ComposePreview>
}

interface Evaluated {
  contactId: string
  status: LetterStatus
  lastEngagedAt: string | null
  lastActivityAt: string | null
  bulkLast7Days: number
  requestId: string
  reason: LetterReason
  staffMailAt: string | null
}

/** Groups the long-quiet rule works in, and the further groups only "our mail got no answer" reaches. */
const QUIET_GROUPS: ReadonlySet<string> = new Set(['warm'])
const STAFF_MAIL_GROUPS: ReadonlySet<string> = new Set(['warm', 'cold', 'qualified'])

function startOfLocalDay(now: Date, timeZone: string): string {
  return new Date(localDayStartMs(now, timeZone)).toISOString()
}

function rulesFor(deps: LetterListDeps, rules: LetterRules): LetterRules {
  return deps.weeklyMax !== null && Number.isFinite(deps.weeklyMax) && deps.weeklyMax > 0 ? { ...rules, weeklyMax: deps.weeklyMax } : rules
}

/** The judgement for every guest of the group (or for one guest). */
async function evaluate(deps: LetterListDeps, now: Date, rules: LetterRules, only: string | null): Promise<Evaluated[]> {
  const detail = await deps.loadProgress(only)
  const ids: string[] = []
  const groupOf = new Map<string, string>()
  const horizon = now.getTime() - (rules.staffMailMaxDays + 1) * DAY_MS
  for (const [id, v] of detail.verdicts) {
    if (!v.inScope || !STAFF_MAIL_GROUPS.has(v.group) || (only !== null && id !== only)) continue
    // Outside the long-quiet group only a guest staff wrote to or rang lately can be waiting on our mail: skip the rest unread.
    if (!QUIET_GROUPS.has(v.group) && (ms(detail.dates.get(id)?.lastStaffAt) ?? 0) < horizon) continue
    groupOf.set(id, v.group)
    ids.push(id)
  }
  if (ids.length === 0) return []
  const [rows, sends, booked] = await Promise.all([deps.loadGuestRows(ids), deps.loadSendTimes(ids), deps.loadBookedIdentity()])
  const rowOf = new Map(rows.contacts.map((c) => [c.id, c]))
  const touchesOf = new Map<string, TouchpointRowLike[]>()
  for (const t of rows.touches) touchesOf.set(t.contact_id, [...(touchesOf.get(t.contact_id) ?? []), t])
  const out: Evaluated[] = []
  for (const id of ids) {
    const row = rowOf.get(id)
    // A guest counted in the group but missing from the row read cannot be judged: left out, never guessed in.
    if (!row) continue
    const model = { ...buildContactModel(row, touchesOf.get(id) ?? [], rows.stageMeta), siteReading: rows.siteReading.get(id) ?? null }
    const d = detail.dates.get(id)
    const act = activityFacts(model.touchpoints)
    const staffMailAt = latestStaffMailAt(touchesOf.get(id) ?? [])
    const waiting = staffMailWaiting({ staffMailAt, lastActivityAt: act.lastActivityAt, sendTimes: sends.get(id) ?? [] }, now, rules)
    // A guest outside the long-quiet group is here for one reason only; without it they are not this page's.
    if (!waiting && !QUIET_GROUPS.has(groupOf.get(id) ?? '')) continue
    const signal = Math.max(ms(d?.lastGuestMessageAt) ?? 0, ms(d?.lastEnquiryAt) ?? 0)
    const status: LetterStatus = sameAsBookedGuest(row, booked) ? 'same_as_booked' : letterStatus({
      segment: segmentContact(model, now).segment, ...act,
      sendTimes: sends.get(id) ?? [],
      lastGuestSignalAt: signal > 0 ? new Date(signal).toISOString() : null,
      bulkLast7Days: d?.bulkLast7Days ?? 0,
      staffMailAt,
      mailsLast7Days: (touchesOf.get(id) ?? []).filter((r) => r.channel === 'email' && r.direction === 'outbound' && now.getTime() - (ms(r.occurred_at) ?? now.getTime()) < 7 * DAY_MS).length,
    }, now, rules)
    out.push({ contactId: id, status, lastEngagedAt: d?.lastEngagedAt ?? null, lastActivityAt: act.lastActivityAt, bulkLast7Days: d?.bulkLast7Days ?? 0, requestId: letterRequestId(id, act.lastActivityAt), reason: waiting ? 'staff_mail' : 'quiet', staffMailAt: waiting ? staffMailAt : null })
  }
  return out
}

export interface LetterRow {
  contactId: string
  name: string
  lastEngagedAt: string | null
  lastActivityAt: string | null
  status: 'ready' | 'cannot_send'
  recipient: string | null
  /** Mails this guest got in the last 7 days: every mail of ours on record plus bulk mails without a send row. */
  sentLast7Days: number | null
  message: string | null
  requestId: string
  /** Why the guest is on today's list. */
  reason: LetterReason
  /** The personal mail of ours that got no answer (reason 'staff_mail' only). */
  staffMailAt: string | null
}

export interface LetterList {
  rows: LetterRow[]
  /** `dueStaffMail`: how many of the due guests are waiting on a personal mail of ours. */
  counts: Record<LetterStatus, number> & { sentToday: number; room: number; dueStaffMail: number }
  rules: LetterRules
}

function emptyCounts(): LetterList['counts'] {
  return { due: 0, staff_today: 0, parked: 0, callback_set: 0, declined: 0, recent_activity: 0, already_written: 0, no_reply_stop: 0, weekly_limit: 0, same_as_booked: 0, sentToday: 0, room: 0, dueStaffMail: 0 }
}

/** The mail check for one guest, with the weekly count that adds bulk mails the mailbox cannot see. */
async function mailCheck(deps: LetterListDeps, contactId: string, bulk: number, rules: LetterRules): Promise<{ ok: true; recipient: string; total: number } | { ok: false; total: number | null; message: string }> {
  const c = await deps.compose(contactId)
  if (!c.canCompose) return { ok: false, total: null, message: c.message }
  const total = c.sentToContactLast7Days + bulk
  if (total >= rules.weeklyMax) return { ok: false, total, message: `近 7 天已经收到 ${total} 封（含群发），这周不再发` }
  return { ok: true, recipient: c.recipient, total }
}

const PARALLEL_CHECKS = 5

/** Today's letters: at most the day's room, most recently engaged first, each with its mail check and request id. */
export async function loadLetterList(deps: LetterListDeps, now: Date = new Date(), baseRules: LetterRules = DEFAULT_LETTER_RULES): Promise<LetterList> {
  const rules = rulesFor(deps, baseRules)
  const [evaluated, sentToday] = await Promise.all([evaluate(deps, now, rules, null), deps.countSentSince(startOfLocalDay(now, deps.timeZone))])
  const counts = emptyCounts()
  for (const e of evaluated) counts[e.status] += 1
  counts.dueStaffMail = evaluated.filter((e) => e.status === 'due' && e.reason === 'staff_mail').length
  counts.sentToday = sentToday
  counts.room = Math.max(0, rules.dailyMax - sentToday)
  const picked = evaluated.filter((e) => e.status === 'due')
    // Guests waiting on our own mail first (their window closes), longest wait first; then the most recently engaged.
    .sort((a, b) => Number(b.reason === 'staff_mail') - Number(a.reason === 'staff_mail')
      || (a.reason === 'staff_mail' ? (ms(a.staffMailAt) ?? 0) - (ms(b.staffMailAt) ?? 0) : 0)
      || (ms(b.lastEngagedAt) ?? 0) - (ms(a.lastEngagedAt) ?? 0) || a.contactId.localeCompare(b.contactId))
    .slice(0, counts.room)
  const names = await deps.loadNames(picked.map((e) => e.contactId))
  const rows: LetterRow[] = []
  for (let i = 0; i < picked.length; i += PARALLEL_CHECKS) {
    const batch = picked.slice(i, i + PARALLEL_CHECKS)
    const checks = await Promise.all(batch.map((e) => mailCheck(deps, e.contactId, e.bulkLast7Days, rules)))
    batch.forEach((e, k) => {
      const c = checks[k]
      rows.push({
        contactId: e.contactId, name: contactCardTitle(names.get(e.contactId)), lastEngagedAt: e.lastEngagedAt, lastActivityAt: e.lastActivityAt,
        status: c.ok ? 'ready' : 'cannot_send', recipient: c.ok ? c.recipient : null, sentLast7Days: c.total, message: c.ok ? null : c.message, requestId: e.requestId,
        reason: e.reason, staffMailAt: e.staffMailAt,
      })
    })
  }
  return { rows, counts, rules }
}

/** Why a letter that was on the list may no longer go, in the words shown to the person releasing it. */
export const RELEASE_REFUSAL: Record<Exclude<LetterStatus, 'due'> | 'not_in_group' | 'changed' | 'daily_cap', string> = {
  not_in_group: '这位客人现在不在这一组了：可能刚回了话、订了团、被员工接走、不再打开邮件，或员工那封信已经过了两周。这封没有发，回名单刷新一下。',
  staff_today: '员工的「今天先联系」名单上现在有他（刚回话、约的回电到了、点了链接…），这封没有发，请员工直接联系。',
  parked: '这位客人现在被放着或排除了（说了以后再说、不感兴趣、号码有问题…），这封没有发。',
  callback_set: '有员工给他约了回电，这封没有发，免得和员工撞上。',
  declined: '他说过暂时不考虑或不感兴趣，之后没有再来过，这封没有发。',
  recent_activity: '名单打开之后有人联系过他，或他自己来过消息，这封没有发。',
  already_written: '销售邮箱最近已经给他发过信了，这封没有发。',
  no_reply_stop: '已经给他写过几封没有回音，系统不再写，这封没有发。',
  weekly_limit: '他这周已经收到太多邮件（含群发），这封没有发。',
  same_as_booked: '他和一位已经订了团的客人是同一个人（同邮箱、同电话或同名），这封没有发。请员工核对后合并这两条记录。',
  changed: '名单打开之后他这边有了新动静（有人联系过他，或他自己来过消息），这封没有发。回名单刷新一下再看。',
  daily_cap: '今天销售邮箱的发信数已经到了这一页每天的上限，这封没有发，明天再放行。',
}

export type ReleaseCheck = { ok: true } | { ok: false; reason: keyof typeof RELEASE_REFUSAL | 'mail_check'; message: string }

/**
 * The whole judgement again, for one guest, at the moment a letter is released. The list was a snapshot; this is now.
 * `requestId` is the one the page got with the list: it changes when anything human happens, so a stale page cannot
 * release over a staff member's call.
 */
export async function checkLetterRelease(deps: LetterListDeps, input: { contactId: string; requestId: string }, now: Date = new Date(), baseRules: LetterRules = DEFAULT_LETTER_RULES): Promise<ReleaseCheck> {
  const rules = rulesFor(deps, baseRules)
  const refuse = (reason: keyof typeof RELEASE_REFUSAL): ReleaseCheck => ({ ok: false, reason, message: RELEASE_REFUSAL[reason] })
  const [evaluated, sentToday] = await Promise.all([evaluate(deps, now, rules, input.contactId), deps.countSentSince(startOfLocalDay(now, deps.timeZone))])
  const e = evaluated.find((x) => x.contactId === input.contactId)
  if (!e) return refuse('not_in_group')
  if (e.status !== 'due') return refuse(e.status)
  if (e.requestId !== input.requestId) return refuse('changed')
  if (sentToday >= rules.dailyMax) return refuse('daily_cap')
  const mail = await mailCheck(deps, e.contactId, e.bulkLast7Days, rules)
  if (!mail.ok) return { ok: false, reason: 'mail_check', message: `${mail.message}。这封没有发。` }
  return { ok: true }
}
