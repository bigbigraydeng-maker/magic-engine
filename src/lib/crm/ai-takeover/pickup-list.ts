/**
 * The "交给 AI 跟进" page's list: the guests the AI pickup rules would take today, in the order they would go.
 * Read-only. The page sends each ticked guest through the existing "发送 2027 目录" route, which sends first and
 * marks "AI 跟进中" only after a confirmed send — so nobody leaves the staff list until their catalogue is out.
 *
 * Per guest, in order (oldest enquiry first):
 *   tomorrow     — contacted today already (any outbound call / email / message today, client's time zone): one touch a
 *                  day is enough, the guest moves to tomorrow's list
 *   cannot_send  — the mail check says no (no usable email, mailbox not connected, …), with its message
 *   ready        — can go today; at most `dailyMax` minus the catalogues already sent today (the client mailbox's daily
 *                  room, and the guests leave the staff list once sent) — so a refresh after a batch adds nobody
 * Guests whose staff note asks for the catalogue (catalogue-ask.ts) come first, the same day the note is written
 * (no "tomorrow" for them: the note IS today's contact), and stay with staff after the send (`keepWithStaff`) — unless
 * the client hands them to the AI too (`cfg.catalogueAskToAi`, PM 2026-12-09 for CTS: staff did not mail 56% of them).
 * A guest the pickup rules take whose note asks for it comes next, ahead of the rest of that queue (it keeps the rule).
 * A guest at the weekly mail limit is listed as cannot_send with the date, and does not use a place.
 *   queued       — over today's room, or past the mail-check budget (2 × dailyMax checks per list, so a mailbox that
 *                  refuses everyone cannot make the list time out): on a later day's list
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ComposePreview } from '@/lib/microsoft/mail-send-new'
import { todayInZone } from '@/lib/crm/email-templates/send-gates'
import { askAll, DEFAULT_ASK_WORDS } from './catalogue-ask'
import { isSystemCall } from './call-reach'
import { DEFAULT_PICKUP_CONFIG, type PickupConfig, type PickupRule } from './pickup'
import { decideAll, latestEnquiries, loadInputs, type PickupInputs } from './pickup-run'

export type PickupListStatus = 'ready' | 'tomorrow' | 'cannot_send' | 'queued'

export interface PickupListRow {
  contactId: string
  name: string
  rule: PickupRule | 'catalogue_asked'
  /** true = send the catalogue only; the guest stays on the staff list (no "AI 跟进中"). */
  keepWithStaff: boolean
  why: string
  leadAt: string
  /** Staff dial-outs through the phone system since the enquiry. */
  dials: number
  lastCallAt: string | null
  /** The latest staff note since the enquiry, trimmed. */
  lastNote: string | null
  status: PickupListStatus
  /** When this guest joined the group: the staff note (catalogue asked), the last unanswered call (not reached),
   *  the enquiry plus the no-call wait (never called). */
  triggerAt: string
  /** ready / queued: who it goes to; cannot_send: why not. */
  recipient: string | null
  sentLast7Days: number | null
  message: string | null
}

export interface PickupListDeps {
  compose(contactId: string): Promise<ComposePreview>
  timeZone: string
  loadNames(ids: string[]): Promise<Map<string, string>>
  /** Catalogues this client already sent (or may have sent) today, in the client's time zone. */
  sentToday(today: string): Promise<number>
  /** Of these guests, the ones the catalogue send would refuse as "already has it" (the send's own gate). Throws on a read error. */
  hasCatalogue(ids: string[]): Promise<Set<string>>
  /** The send's own weekly mail limit for this guest (bulk mails included). Null = cannot be told here; the send still checks. */
  weekly(contactId: string): Promise<WeeklyMail | null>
}

export interface WeeklyMail {
  /** Mails counted in the window. */
  count: number
  max: number
  /** Set when the limit is reached: when the next mail may go, already formatted for staff. */
  blockedUntil: string | null
}

/** Stop starting new mail checks after this long: the route has 120 s, and a page that times out shows nothing. */
const CHECK_TIME_BUDGET_MS = 75_000

/** How many mail checks run at once. */
const PARALLEL_CHECKS = 8

const ASK_KEEP_WHY = '员工留言要发目录。发出后客人仍留在员工名单上，不交给 AI。'
const ASK_TO_AI_WHY = '员工留言要发目录，交给 AI 发目录并接着跟进；客人回信、回电或发消息会自动转回员工。'

const NOTE_SOURCES: ReadonlySet<string> = new Set(['me_manual', 'sheet_followup', 'manual'])

function facts(inputs: PickupInputs, contactId: string, leadAt: string, today: string, zone: string) {
  const after = inputs.touches.filter((t) => t.contact_id === contactId && Date.parse(t.occurred_at) > Date.parse(leadAt))
  const dials = after.filter((t) => t.channel === 'phone' && t.direction === 'outbound' && isSystemCall(t.source))
  const notes = after.filter((t) => t.channel === 'phone' && t.source !== null && NOTE_SOURCES.has(t.source))
  const lastNote = notes.length === 0 ? null : (notes[notes.length - 1].raw ?? notes[notes.length - 1].summary ?? '').replace(/\s+/g, ' ').trim().slice(0, 140) || null
  const outToday = after.filter((t) => t.direction === 'outbound' && todayInZone(new Date(t.occurred_at), zone) === today)
  const contactedToday = outToday.length > 0
  // Calls and the notes staff write about them: the unanswered call IS what the not-reached letter answers.
  const messagedToday = outToday.some((t) => t.channel !== 'phone')
  return { dials: dials.length, lastCallAt: dials.length === 0 ? null : dials[dials.length - 1].occurred_at, lastNote, contactedToday, messagedToday }
}

type MailCheck = Pick<PickupListRow, 'status' | 'recipient' | 'sentLast7Days' | 'message'>

async function mailCheck(deps: PickupListDeps, contactId: string): Promise<MailCheck> {
  const c = await deps.compose(contactId)
  if (!c.canCompose) return { status: 'cannot_send', recipient: null, sentLast7Days: null, message: c.message }
  const w = await deps.weekly(contactId)
  if (w !== null && w.blockedUntil !== null) {
    return { status: 'cannot_send', recipient: c.recipient, sentLast7Days: w.count, message: `近 7 天已收到 ${w.count} 封（含群发，上限 ${w.max}），${w.blockedUntil} 起可再发。` }
  }
  return { status: 'ready', recipient: c.recipient, sentLast7Days: w?.count ?? c.sentToContactLast7Days, message: null }
}

export async function loadPickupList(
  sb: SupabaseClient,
  clientId: string,
  deps: PickupListDeps,
  opts: {
    now?: Date
    dailyMax: number
    cfg?: PickupConfig
    askWords?: readonly string[]
    checkTimeBudgetMs?: number
    /** Unattended send (auto-send.ts, PM 2026-12-08): a not-reached guest may go the same day, once the wait after the
     *  last call is over; an unanswered call today does not push them to tomorrow (any other message today still does). */
    sameDayAfterCall?: boolean
    /** Unattended send: only guests who joined their group at or after this time (the switch-on). The backlog
     *  before it is left out entirely, before any place or mail check is used (PM 12-08: no backfill by default). */
    triggeredSince?: string
  },
): Promise<PickupListRow[]> {
  const now = opts.now ?? new Date()
  const leads = await latestEnquiries(sb, clientId, now)
  const inputs = await loadInputs(sb, clientId, [...leads.keys()])
  const picks = decideAll(inputs, leads, now, opts.cfg ?? DEFAULT_PICKUP_CONFIG)
  // A guest the pickup rules take keeps that rule (rang, never reached: the AI follows up, PM 11-16) — including one
  // they will take once the wait after the last call is over, so the same guest never goes one way at 10:30 and the
  // other at 11:30.
  const cfg = opts.cfg ?? DEFAULT_PICKUP_CONFIG
  const taken = new Set(decideAll(inputs, leads, now, { ...cfg, afterLastCallMinutes: 0 }).map((p) => p.contactId))
  const allAsks = askAll(inputs, leads, now, opts.askWords ?? DEFAULT_ASK_WORDS)
  const asks = allAsks.filter((a) => !taken.has(a.contactId))
  const askedByStaff = new Set(allAsks.map((a) => a.contactId))
  const names = await deps.loadNames([...asks.map((a) => a.contactId), ...picks.map((p) => p.contactId)])
  const today = todayInZone(now, deps.timeZone)
  const room = Math.max(0, opts.dailyMax - (await deps.sentToday(today)))
  const checkBudget = opts.dailyMax * 2
  const askToAi = cfg.catalogueAskToAi === true
  const askRows: PickupListRow[] = asks.map((a) => {
    const f = facts(inputs, a.contactId, a.leadAt, today, deps.timeZone)
    return { contactId: a.contactId, name: names.get(a.contactId) ?? '（没名字）', rule: 'catalogue_asked', keepWithStaff: !askToAi,
      why: askToAi ? ASK_TO_AI_WHY : ASK_KEEP_WHY, leadAt: a.leadAt,
      dials: f.dials, lastCallAt: f.lastCallAt, lastNote: a.note, recipient: null, sentLast7Days: null, message: null, status: 'queued',
      triggerAt: a.noteAt }
  })
  const pickRows: PickupListRow[] = picks.map((p) => {
    const f = facts(inputs, p.contactId, p.leadAt, today, deps.timeZone)
    return { contactId: p.contactId, name: names.get(p.contactId) ?? '（没名字）', rule: p.rule, keepWithStaff: false, why: p.why, leadAt: p.leadAt,
      dials: f.dials, lastCallAt: f.lastCallAt, lastNote: f.lastNote, recipient: null, sentLast7Days: null, message: null,
      status: (opts.sameDayAfterCall === true && p.rule === 'not_reached' ? f.messagedToday : f.contactedToday) ? 'tomorrow' : 'queued',
      triggerAt: p.rule === 'not_reached' ? (f.lastCallAt ?? p.leadAt) : new Date(Date.parse(p.leadAt) + cfg.neverCalledDays * 86_400_000).toISOString() }
  })
  // Staff asked for these too: they must not wait behind the whole queue (stable sort keeps oldest first).
  pickRows.sort((a, b) => Number(askedByStaff.has(b.contactId)) - Number(askedByStaff.has(a.contactId)))
  const since = opts.triggeredSince === undefined ? Number.NEGATIVE_INFINITY : Date.parse(opts.triggeredSince)
  const rows = [...askRows, ...pickRows].filter((r) => Date.parse(r.triggerAt) >= since)
  // The send refuses a guest who already has the catalogue (an earlier enquiry, sent without the AI mark): say so here
  // instead of offering a row that can never go, and do not let it use a place.
  const has = await deps.hasCatalogue(rows.map((r) => r.contactId))
  for (const r of rows) if (has.has(r.contactId)) r.status = 'cannot_send'
  for (const r of rows) r.message = r.status === 'cannot_send' ? '这位客人已经发过目录了，不再发第二份。' : r.status === 'tomorrow' ? '今天已经联系过，明天再发。' : '今天的名额满了，排到后面几天。'
  // Mail checks run a few at a time (each is a dozen reads; one by one took over a minute in production), in list
  // order, never more at once than the room left, so the oldest enquiries still get the places.
  const open = rows.filter((r) => r.status === 'queued')
  let ready = 0
  let checks = 0
  let i = 0
  const stopAt = Date.now() + (opts.checkTimeBudgetMs ?? CHECK_TIME_BUDGET_MS)
  while (i < open.length && ready < room && checks < checkBudget && Date.now() < stopAt) {
    const batch = open.slice(i, i + Math.min(PARALLEL_CHECKS, room - ready, checkBudget - checks))
    i += batch.length
    checks += batch.length
    const results = await Promise.all(batch.map((r) => mailCheck(deps, r.contactId)))
    batch.forEach((r, k) => {
      Object.assign(r, results[k])
      if (r.status === 'ready') ready++
    })
  }
  return rows
}
