/**
 * Daily "who follows this guest up now": read the guests we lately had contact with, let the fixed facts decide
 * (handback.ts), have a small model read the whole record of the rest (handback-record.ts, handback-judge.ts), and mark
 * the AI takeover on for those the AI should follow up again. Knocked by the dispatcher after the stop line
 * (app/api/cron/crm-ai-handback/route.ts).
 *
 * Switch, per client: leads_config.ai_handback (handback-config.ts). Env CRM_AI_HANDBACK=off stops every client.
 * Nobody is judged while the client's mailbox has not synced lately: silence would only mean we did not look. A reply
 * that lands after the mark but was written before it is caught by the stop line (it also reads by arrival time).
 *
 * Every verdict with its one-sentence reason goes into the receipt (`judged`), which is the list staff reads, and the
 * next run's memory: a guest is only read again after something new happened. Money: at most `ai_daily_usd` per client
 * in 23 hours, counted from the receipts; a run that left no receipt counts as having spent all of it, and a run whose own
 * log row cannot be found spends nothing (an overlapping run could not see it).
 *
 * The only write is the takeover event log + its mirror (store.ts), actor `system:ai-handback`, one event per silence
 * (source_ref = guest + last activity + last take-back). Just before writing, the guest is read again and nothing may
 * have changed. No email, no stage change.
 */

import { createHash, randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { engagementFromMetadata } from '@/lib/crm/segments'
import { isDoNotContact } from '@/lib/crm/dnc'
import { judgeEligibility } from '@/lib/crm/catalogue-line/eligibility'
import { contactKindOf, readDomainRules } from '@/lib/crm/contact-kind'
import { fetchFullEmailBody } from '@/lib/crm/email-full-body'
import { sameAsBookedGuest, type PersonRow } from '@/lib/crm/followup-progress/booked-identity'
import { MICROSOFT_MAIL_PROVIDER } from '@/lib/microsoft/mail-oauth'
import type { MailSyncResult } from '@/lib/microsoft/mail-ingest'
import { CONNECTION_STATUS } from '@/lib/platform-oauth/vocabulary'
import { loadBookedPeople, loadSendTimesFromLog } from '@/lib/crm/followup-progress/letter-list-prod'
import { HANDBACK_ACTOR, dayIn, readHandbackSettings, type HandbackSettings } from './handback-config'
import { gateHandback, type HandbackGate, type HandbackHold, type HandbackTouch, type Outcome, type Verdict } from './handback'
import { Budget, JUDGE_VERSION, judgeRecord, type AskModel } from './handback-judge'
import { isCutMail, renderRecord, type CallAnalysis, type ChatLine } from './handback-record'
import { clientFacts } from './pickup-run'
import { createTakeoverStore } from './prod'
import { takeoverState, type TakeoverEvent } from './state'
import { recordTakeover, type TakeoverStoreDeps } from './store'

export const HANDBACK_JOB = 'crm-ai-handback'
/** The hourly job that also syncs the mailboxes (app/api/cron/messenger-sync-hourly). */
const MAIL_SYNC_JOB = 'messenger-sync-hourly'
const WINDOW_DAYS = 60
const CHUNK = 100
/** Whole texts are fetched for this many of a guest's latest personal mails; the reader is told about the others. */
const MAX_FULL_READS = 6
/** Guests read by the model in one run (the rest wait for the next one) and at the same time. */
const MAX_JUDGED_PER_RUN = 150
const PARALLEL = 6
/** No new guest is started this long after the run began, all clients together: the receipt must still get written. */
const JUDGE_MS = 180_000
const READ_MAIL_MS = 15_000
const DAY_MS = 86_400_000
/** Receipts this old can still save reading a guest again. */
const MEMORY_DAYS = 14
const SPEND_WINDOW_MS = 23 * 3_600_000
/** "Later" without a date: after this much silence somebody should look again. */
const LATER_DAYS = 30
/** A date further away than this is a slip of the reader ("9999-12-31"), not a plan: treated as no date. */
const LATER_MAX_DAYS = 550
/** The mailbox syncs every hour; older than this and "quiet" cannot be trusted. */
const MAIL_SYNC_MAX_AGE_MS = 3 * 3_600_000
const CHANNELS = ['email', 'whatsapp', 'messenger', 'phone', 'web_form']
/** Mail reads at the same time, all guests together: one mailbox serves them all. */
const MAIL_READS = 3

/** One guest's verdict. `key` = a fingerprint of what it was judged on: same key, same verdict, no second reading. */
export interface JudgedGuest { contact_id: string; key: string; outcome: Outcome; reason: string; until: string | null; last_activity_at: string; guest_last_at: string | null }

export interface HandbackGuestResult {
  contact_id: string
  last_activity_at: string
  /** would = dry run; waiting = over today's cap; skipped = something changed since the read; failed = not written. */
  write: 'written' | 'already' | 'would' | 'waiting' | 'skipped' | 'failed'
}

export interface HandbackClientReceipt {
  client_id: string
  dry_run: boolean
  /** Guests with a mail, chat or call in the last `window_days`; the others are not looked at. */
  read: number
  window_days: number
  handed: HandbackGuestResult[]
  /** Why the others stay with staff without being read, in guests. */
  held: Partial<Record<HandbackHold, number>>
  judged: JudgedGuest[]
  /** `not_judged`: guests left for the next run (budget, time, or no usable answer). */
  ai: { calls: number; usd: number; limit_usd: number; reused: number; not_judged: number }
  error: string | null
}

export interface HandbackReceipt {
  request_id: string
  checked_at: string
  no_publish: true
  status: 'ok' | 'partial'
  clients: HandbackClientReceipt[]
}

export type ReadMail = (clientId: string, messageId: string) => Promise<string | null>

interface ContactRow extends PersonRow { do_not_contact: boolean | null; stage: string | null; snooze_until: string | null; ai_takeover_since: string | null }
interface TouchRow extends HandbackTouch { contact_id: string; source_ref: string | null }
interface EventRow { contact_id: string; kind: TakeoverEvent['kind']; actor: string; created_at: string }

async function inChunks<T>(ids: readonly string[], read: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) out.push(...await read(ids.slice(i, i + CHUNK)))
  return out
}

function group<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r])
  return m
}

/** Guests with any mail, chat, call or web form in the window, and those we wait for or whose date has come (`later`); the rule itself sorts out who counts. */
async function recentGuests(sb: SupabaseClient, clientId: string, now: Date, later: readonly string[]): Promise<string[]> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString()
  const rows = await fetchAll<{ contact_id: string; source: string | null }>((from, to) =>
    sb.from('contact_touchpoints').select('contact_id, source').eq('client_id', clientId).in('channel', CHANNELS)
      .gte('occurred_at', since).order('id', { ascending: true }).range(from, to))
  return [...new Set(rows.filter((r) => r.source !== 'mailchimp').map((r) => r.contact_id).concat(later))]
}

/** Messenger / WhatsApp messages per guest: their touch rows do not keep the text. */
async function loadChats(sb: SupabaseClient, clientId: string, ids: readonly string[]): Promise<Map<string, ChatLine[]>> {
  const convos = await inChunks(ids, (part) => fetchAll<{ id: string; contact_id: string; channel: string }>((from, to) =>
    sb.from('conversations').select('id, contact_id, channel').eq('client_id', clientId).in('contact_id', part).in('channel', ['messenger', 'whatsapp'])
      .order('id', { ascending: true }).range(from, to)))
  const rows = await inChunks(convos.map((c) => c.id), (part) => fetchAll<{ id: string; conversation_id: string; direction: string; body: string | null; sent_at: string | null; created_at: string }>((from, to) =>
    sb.from('conversation_messages').select('id, conversation_id, direction, body, sent_at, created_at').in('conversation_id', part).order('id', { ascending: true }).range(from, to)))
  const byConvo = new Map(convos.map((c) => [c.id, c]))
  const out = new Map<string, ChatLine[]>()
  for (const m of rows) {
    const c = byConvo.get(m.conversation_id)
    if (c) out.set(c.contact_id, [...(out.get(c.contact_id) ?? []), { at: m.sent_at ?? m.created_at, from: m.direction === 'inbound' ? 'guest' : 'us', channel: c.channel, text: m.body ?? '' }])
  }
  return out
}

async function loadGuests(sb: SupabaseClient, clientId: string, ids: readonly string[]) {
  const contacts = (await inChunks(ids, (part) => fetchAll<ContactRow>((from, to) =>
    sb.from('contacts').select('id, display_name, primary_email, primary_phone, do_not_contact, stage, snooze_until, ai_takeover_since')
      .eq('client_id', clientId).in('id', part).order('id', { ascending: true }).range(from, to)))).filter((c) => c.ai_takeover_since === null)
  const own = contacts.map((c) => c.id)
  const [touches, events, emails, bookings, sendTimes, chatOf] = await Promise.all([
    inChunks(own, (part) => fetchAll<TouchRow>((from, to) =>
      sb.from('contact_touchpoints').select('id, contact_id, channel, direction, occurred_at, summary, raw, metadata, source, source_ref')
        .eq('client_id', clientId).in('contact_id', part).order('occurred_at', { ascending: true }).order('id', { ascending: true }).range(from, to))),
    inChunks(own, (part) => fetchAll<EventRow>((from, to) =>
      sb.from('contact_automation_events').select('contact_id, kind, actor, created_at').eq('client_id', clientId).in('contact_id', part)
        .order('id', { ascending: true }).range(from, to))),
    inChunks(own, (part) => fetchAll<{ contact_id: string; value: string | null }>((from, to) =>
      sb.from('contact_identities').select('contact_id, value').eq('client_id', clientId).eq('kind', 'email').in('contact_id', part)
        .order('id', { ascending: true }).range(from, to))),
    inChunks(own, (part) => fetchAll<{ contact_id: string }>((from, to) =>
      sb.from('crm_bookings').select('contact_id').eq('client_id', clientId).eq('status', 'active').in('contact_id', part)
        .order('id', { ascending: true }).range(from, to))),
    loadSendTimesFromLog(sb, clientId, own),
    loadChats(sb, clientId, own),
  ])
  const callIds = touches.map((t) => t.metadata?.call_analysis_id).filter((v): v is string => typeof v === 'string' && v !== '')
  const analyses = await inChunks([...new Set(callIds)], (part) => fetchAll<{ id: string; summary: string | null; facts: unknown }>((from, to) =>
    sb.from('telephony_call_analyses').select('id, summary, facts').eq('client_id', clientId).neq('review_status', 'rejected').in('id', part).order('id', { ascending: true }).range(from, to)))
  return {
    contacts,
    touchesOf: group(touches, (t) => t.contact_id),
    eventsOf: group(events, (e) => e.contact_id),
    emailsOf: group(emails, (e) => e.contact_id),
    booked: new Set(bookings.map((b) => b.contact_id)),
    sendTimes,
    chatOf,
    analysisOf: new Map<string, CallAnalysis>(analyses.map((a) => [a.id, a])),
  }
}

type Guests = Awaited<ReturnType<typeof loadGuests>>

/**
 * The mailbox sync's own receipt, not platform_oauth_connections.last_synced_at: that one is stamped by a token refresh,
 * so it stays fresh while mail has not been stored for days. Every mailbox that was not disconnected on purpose must
 * have been read to the end, without an error, in one recent run.
 */
async function assertMailFresh(sb: SupabaseClient, clientId: string, now: Date): Promise<void> {
  const boxes = await fetchAll<{ id: string; account_id: string | null; status: string }>((from, to) =>
    sb.from('platform_oauth_connections').select('id, account_id, status').eq('client_id', clientId).eq('provider', MICROSOFT_MAIL_PROVIDER)
      .neq('status', CONNECTION_STATUS.REVOKED).order('id', { ascending: true }).range(from, to))
  const runs = await fetchAll<{ id: string; summary: { mailbox?: { results?: unknown } } | null }>((from, to) =>
    sb.from('cron_run_logs').select('id, summary').eq('job_name', MAIL_SYNC_JOB)
      .gte('started_at', new Date(now.getTime() - MAIL_SYNC_MAX_AGE_MS).toISOString()).order('id', { ascending: true }).range(from, to))
  const results = runs.flatMap((r) => (Array.isArray(r.summary?.mailbox?.results) ? r.summary.mailbox.results : [])) as Array<Partial<MailSyncResult>>
  const read = (box: string | null) => results.some((r) => r.clientId === clientId && r.mailbox === box && !r.error && !r.stoppedEarly && r.truncated === false)
  if (boxes.length === 0 || boxes.some((b) => b.status !== CONNECTION_STATUS.ACTIVE || !read(b.account_id))) {
    throw new Error('邮箱没有连上，或近 3 小时没有一次完整同步，不能判断客人有没有回信，这一轮没有处理')
  }
}

async function loadClient(sb: SupabaseClient, clientId: string, leadsConfig: unknown) {
  const [stages, facts, bookedPeople] = await Promise.all([
    fetchAll<{ stage_key: string; marketing_action: string | null; is_terminal: boolean | null }>((from, to) =>
      sb.from('client_pipeline_stages').select('stage_key, marketing_action, is_terminal').eq('client_id', clientId)
        .order('stage_key', { ascending: true }).range(from, to)),
    clientFacts(sb, clientId),
    loadBookedPeople(sb, clientId),
  ])
  return {
    stages: stages.map((s) => ({ stageKey: s.stage_key, marketingAction: s.marketing_action, isTerminal: s.is_terminal })),
    qualifiedKeys: facts.qualifiedKeys, bookedPeople, rules: readDomainRules(leadsConfig),
  }
}

type ClientFacts = Awaited<ReturnType<typeof loadClient>>

/** When a person last took this guest back from the AI, if that is how things stand. */
function tookBackAt(events: readonly EventRow[]): string | null {
  const s = takeoverState(events.map((e) => ({ kind: e.kind, createdAt: e.created_at, actor: e.actor })))
  return !s.on && s.actor !== null && !s.actor.startsWith('system:') ? s.offAt : null
}

function gateOne(c: ContactRow, g: Guests, f: ClientFacts, now: Date, s: HandbackSettings): HandbackGate {
  const touches = g.touchesOf.get(c.id) ?? []
  const emails = [c.primary_email, ...(g.emailsOf.get(c.id) ?? []).map((e) => e.value)].filter((e): e is string => typeof e === 'string' && e.trim() !== '')
  const doNotContact = isDoNotContact(c.do_not_contact === true, touches.map((t) => ({
    outcome: typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null,
    flagged: t.metadata?.do_not_contact === true,
    occurredAt: t.occurred_at,
  })))
  return gateHandback({
    now, doNotContact,
    eligible: judgeEligibility({ doNotContact, stage: c.stage, snoozeUntil: c.snooze_until }, f.stages, now).ok,
    booked: g.booked.has(c.id) || sameAsBookedGuest(c, f.bookedPeople),
    qualifiedStage: c.stage !== null && f.qualifiedKeys.has(c.stage),
    retail: contactKindOf(emails, f.rules) === 'retail',
    hasEmail: emails.length > 0,
    staffTookBackAt: tookBackAt(g.eventsOf.get(c.id) ?? []),
    touches,
  }, { quietDays: s.quietDays, waitingHours: s.waitingHours })
}

/** null when it fails or takes too long; the reader is then told the text is cut. */
async function inTime(read: Promise<string | null>): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), READ_MAIL_MS) })
  return Promise.race([read.catch(() => null), late]).finally(() => clearTimeout(timer))
}

/** At most MAIL_READS at a time, none after JUDGE_MS; the time limit starts when a read does. */
function fewAtATime(read: ReadMail, startedMs: number): ReadMail {
  let running = 0
  const queue: Array<() => void> = []
  return async (clientId, messageId) => {
    if (running >= MAIL_READS) await new Promise<void>((go) => { queue.push(go) })
    else running++
    try { return Date.now() - startedMs > JUDGE_MS ? null : await inTime(read(clientId, messageId)) } finally { const next = queue.shift(); if (next) next(); else running-- }
  }
}

/** `whole` = every mail text we asked for came back; otherwise the verdict is good for this run only. */
async function recordOf(clientId: string, c: ContactRow, g: Guests, readMail: ReadMail): Promise<{ text: string; whole: boolean }> {
  const touches = g.touchesOf.get(c.id) ?? []
  const cut = touches.filter((t) => isCutMail(t) && t.source_ref).slice(-MAX_FULL_READS)
  const fullText = new Map<string, string>()
  const texts = await Promise.all(cut.map((t) => readMail(clientId, t.source_ref as string)))
  cut.forEach((t, i) => {
    if (texts[i] !== null && texts[i]?.trim() !== '') fullText.set(t.id, texts[i] as string)
  })
  const calls = new Map(touches.flatMap((t) => { const a = g.analysisOf.get(String(t.metadata?.call_analysis_id ?? '')); return a ? [[t.id, a] as const] : [] }))
  return { text: renderRecord({ touches, fullText, calls, chat: g.chatOf.get(c.id) ?? [], crmSendTimes: g.sendTimes.get(c.id) ?? [] }), whole: fullText.size === cut.length }
}

interface PastReceipt { judged?: JudgedGuest[]; ai?: { usd?: unknown }; client_id?: string }

/** What earlier runs of this job judged, and what they spent in the last 23 hours. `runId` = this run's own log row. */
async function loadMemory(sb: SupabaseClient, clientId: string, limitUsd: number, now: Date, runId: string | null) {
  const all = await fetchAll<{ id: string; started_at: string; summary: { status?: string; clients?: PastReceipt[] } | null }>((from, to) =>
    sb.from('cron_run_logs').select('id, started_at, summary').eq('job_name', HANDBACK_JOB)
      .gte('started_at', new Date(now.getTime() - MEMORY_DAYS * DAY_MS).toISOString()).order('id', { ascending: true }).range(from, to))
  if (runId === null || !all.some((r) => r.id === runId)) throw new Error('这一轮自己的运行记录没有写进去，别的运行看不见它花的钱，所以没有让 AI 读')
  const rows = all.filter((r) => r.id !== runId).sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at))
  const judged = new Map<string, JudgedGuest>()
  let spent = 0
  for (const r of rows) {
    const mine = (r.summary?.clients ?? []).filter((c) => c.client_id === clientId)
    for (const j of mine.flatMap((c) => c.judged ?? [])) judged.set(j.contact_id, j)
    if (now.getTime() - Date.parse(r.started_at) >= SPEND_WINDOW_MS) continue
    // Still running, or it died without a receipt: nobody knows what it spent.
    spent += r.summary === null ? limitUsd : mine.reduce((n, c) => n + (typeof c.ai?.usd === 'number' && c.ai.usd >= 0 ? c.ai.usd : limitUsd), 0)
  }
  return { judged, spent }
}

type Memory = Awaited<ReturnType<typeof loadMemory>>
type Asked = Extract<HandbackGate, { ask: string }>

/** Changes when anything the verdict rests on changes: a late mail, an edited note, a chat message, a call analysis that came in. Not with newsletters. */
function keyOf(a: Asked, contactId: string, g: Guests): string {
  const seen = (g.touchesOf.get(contactId) ?? []).filter((t) => t.source !== 'mailchimp' && engagementFromMetadata(t.metadata) === null).map((t) => {
    const m = t.metadata ?? {}
    return [t.id, t.occurred_at, t.direction, t.raw, t.summary, m.subject, m.outcome, m.callback_at, m.customer_spoke, m.automated, m.staff_sender, g.analysisOf.get(String(m.call_analysis_id ?? '')) ?? null]
  })
  return `${JUDGE_VERSION}:${a.ask}:${createHash('sha256').update(JSON.stringify([seen, g.chatOf.get(contactId) ?? []])).digest('hex').slice(0, 20)}`
}

/** "Later" is over: the date has come, or no date was given and it has been quiet for a month. */
function laterIsOver(j: JudgedGuest, now: Date, today: string): JudgedGuest {
  if (j.outcome !== 'later') return j
  const farthest = new Date(now.getTime() + LATER_MAX_DAYS * DAY_MS).toISOString().slice(0, 10)
  if (j.until !== null && j.until <= farthest) return j.until > today ? j : { ...j, outcome: 'staff', reason: `和客人说好的时间（${j.until}）已经到了，该联系了。` }
  return now.getTime() - Date.parse(j.last_activity_at) < LATER_DAYS * DAY_MS ? j
    : { ...j, outcome: 'staff', reason: '客人说以后再联系，没说时间，已经一个多月没有动静，该问一声了。' }
}

/** The reason is kept in the receipt: no mail address, phone number or name of the guest, whatever the model wrote. */
function withoutPerson(reason: string, name: string | null): string {
  const names = (name ?? '').split(/\s+/).filter((w) => w.length >= 2 && !/^[a-z]+$/.test(w) || /^[\u4e00-\u9fff]{2,}$/.test(w))
  return names.reduce((s, w) => s.replace(new RegExp(`(?<![A-Za-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z])`, 'gi'), '客人'), reason
    .replace(/[^\s@，。]+@[^\s@，。]+/g, '[邮箱]')
    .replace(/\+?\d[\d\s()-]{6,}\d/g, (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '[电话]')))
}

async function markOne(
  sb: SupabaseClient, clientId: string, j: JudgedGuest, f: ClientFacts,
  o: { now: Date; s: HandbackSettings; store: TakeoverStoreDeps },
): Promise<HandbackGuestResult['write']> {
  const contactId = j.contact_id
  let offAt = 0
  try {
    const state = takeoverState(await o.store.loadEvents(clientId, contactId))
    if (state.on) {
      // The log says AI but the mirror does not (a half-written click): bring it in line, like the stop line does.
      await o.store.setMirror(clientId, contactId, state.since)
      return 'skipped'
    }
    offAt = state.offAt === null ? 0 : Date.parse(state.offAt)
    const again = await loadGuests(sb, clientId, [contactId])
    const c = again.contacts[0]
    if (c === undefined) return 'skipped'
    const now = gateOne(c, again, f, o.now, o.s)
    if (!('ask' in now) || keyOf(now, contactId, again) !== j.key) return 'skipped'
  } catch {
    return 'failed'
  }
  const res = await recordTakeover({
    clientId, contactId, kind: 'ai_takeover_on', actor: HANDBACK_ACTOR, reason: j.reason, catalogVersion: null,
    sourceRef: `handback:${contactId}:${Date.parse(j.last_activity_at)}:${offAt}`,
  }, o.store)
  if (!res.ok || res.since === null) return 'failed'
  return res.inserted ? 'written' : 'already'
}

/** Marks of this job in the last 20 hours: a second run on the same day does not get a second allowance. */
async function markedToday(sb: SupabaseClient, clientId: string, now: Date): Promise<number> {
  const rows = await fetchAll<{ id: string }>((from, to) =>
    sb.from('contact_automation_events').select('id').eq('client_id', clientId).eq('kind', 'ai_takeover_on').eq('actor', HANDBACK_ACTOR)
      .gte('created_at', new Date(now.getTime() - 20 * 3_600_000).toISOString()).order('id', { ascending: true }).range(from, to))
  return rows.length
}

/** Run `work` over the items, a few at a time, in order. */
async function pool<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (next < items.length) await work(items[next++]) }))
}

interface RunDeps { now: Date; store: TakeoverStoreDeps; readMail: ReadMail; askModel?: AskModel; runId: string | null; startedMs: number }

/** Read everyone the fixed facts leave open: guests waiting for us first, then the most recently active. */
async function judgeAll(clientId: string, open: ReadonlyArray<{ c: ContactRow; a: Asked }>, g: Guests, memory: Memory, s: HandbackSettings, o: RunDeps) {
  const budget = new Budget(s.aiDailyUsd - memory.spent)
  const judged: JudgedGuest[] = []
  const today = dayIn(s.timeZone, o.now)
  const fresh: Array<{ c: ContactRow; a: Asked }> = []
  for (const x of open) {
    const known = memory.judged.get(x.c.id)
    if (known !== undefined && known.key === keyOf(x.a, x.c.id, g)) judged.push(laterIsOver(known, o.now, today))
    else fresh.push(x)
  }
  const reused = judged.length
  const waits = (a: Asked) => (a.guestLastAt !== null && a.guestLastAt === a.lastActivityAt ? 0 : 1)
  fresh.sort((p, q) => waits(p.a) - waits(q.a) || Date.parse(q.a.lastActivityAt) - Date.parse(p.a.lastActivityAt))
  await pool(fresh.slice(0, MAX_JUDGED_PER_RUN), async ({ c, a }) => {
    if (Date.now() - o.startedMs > JUDGE_MS) return
    let record: Awaited<ReturnType<typeof recordOf>>
    let v: Verdict | null
    try {
      record = await recordOf(clientId, c, g, o.readMail)
      if (Date.now() - o.startedMs > JUDGE_MS) return // the mailbox was slow: no model call that cannot be written down
      v = await judgeRecord({ ask: a.ask, record: record.text, today }, budget, o.askModel)
    } catch { return } // one guest's bad data must not cost the others their verdicts, nor hide what was spent
    if (v !== null) judged.push(laterIsOver({ contact_id: c.id, key: `${keyOf(a, c.id, g)}${record.whole ? '' : ':cut'}`, outcome: v.outcome, reason: withoutPerson(v.reason, c.display_name), until: v.until, last_activity_at: a.lastActivityAt, guest_last_at: a.guestLastAt }, o.now, today))
  })
  return { judged, ai: { calls: budget.calls, usd: Number(budget.usd.toFixed(6)), limit_usd: s.aiDailyUsd, reused, not_judged: open.length - judged.length } }
}

async function checkClient(sb: SupabaseClient, clientId: string, leadsConfig: unknown, s: HandbackSettings, o: RunDeps): Promise<HandbackClientReceipt> {
  const base = { client_id: clientId, dry_run: s.mode !== 'live', window_days: WINDOW_DAYS }
  let done: Awaited<ReturnType<typeof judgeAll>> = { judged: [], ai: { calls: 0, usd: 0, limit_usd: s.aiDailyUsd, reused: 0, not_judged: 0 } }
  try {
    await assertMailFresh(sb, clientId, o.now)
    const memory = await loadMemory(sb, clientId, s.aiDailyUsd, o.now, o.runId)
    const f = await loadClient(sb, clientId, leadsConfig)
    const g = await loadGuests(sb, clientId, await recentGuests(sb, clientId, o.now, [...memory.judged.values()].filter((j) => j.outcome === 'later' || j.until !== null).map((j) => j.contact_id)))
    const held: Partial<Record<HandbackHold, number>> = {}
    const open: Array<{ c: ContactRow; a: Asked }> = []
    for (const c of g.contacts) {
      const a = gateOne(c, g, f, o.now, s)
      if ('ask' in a) open.push({ c, a })
      else held[a.hold] = (held[a.hold] ?? 0) + 1
    }
    done = await judgeAll(clientId, open, g, memory, s, o)
    const due = done.judged.filter((j) => j.outcome === 'ai').sort((a, b) => Date.parse(a.last_activity_at) - Date.parse(b.last_activity_at))
    const handed: HandbackGuestResult[] = []
    let marked = s.mode === 'live' ? await markedToday(sb, clientId, o.now) : 0
    for (const j of due) {
      const row = { contact_id: j.contact_id, last_activity_at: j.last_activity_at }
      if (s.mode === 'live' && marked >= s.dailyMax) { handed.push({ ...row, write: 'waiting' }); continue }
      const write = s.mode === 'live' ? await markOne(sb, clientId, j, f, { ...o, s }) : 'would'
      if (write === 'written' || write === 'already') marked++
      handed.push({ ...row, write })
    }
    return { ...base, read: g.contacts.length, handed, held, ...done, error: null }
  } catch (err) {
    // Whatever was judged is kept: it has been paid for.
    return { ...base, read: 0, handed: [], held: {}, ...done, error: err instanceof Error ? err.message : String(err) }
  }
}

/** `forceDryRun` decides only, whatever the client's switch says. */
export async function runAiHandback(
  sb: SupabaseClient,
  opts: { forceDryRun?: boolean; now?: Date; store?: TakeoverStoreDeps; readMail?: ReadMail; askModel?: AskModel; runId?: string } = {},
): Promise<HandbackReceipt> {
  const startedMs = Date.now()
  const now = opts.now ?? new Date()
  const store = opts.store ?? createTakeoverStore(sb)
  const readMail = fewAtATime(opts.readMail ?? fetchFullEmailBody, startedMs)
  const rows = await fetchAll<{ id: string; leads_config: unknown }>((from, to) =>
    sb.from('clients').select('id, leads_config').not('leads_config->ai_handback', 'is', null).order('id', { ascending: true }).range(from, to))
  const clients: HandbackClientReceipt[] = []
  for (const r of rows) {
    const s = readHandbackSettings(r.leads_config)
    if (s === null) {
      clients.push({ client_id: r.id, dry_run: true, window_days: WINDOW_DAYS, read: 0, handed: [], held: {}, judged: [], ai: { calls: 0, usd: 0, limit_usd: 0, reused: 0, not_judged: 0 }, error: '「转回 AI」的开关写得不对，这个客户没有处理' })
      continue
    }
    clients.push(await checkClient(sb, r.id, r.leads_config, opts.forceDryRun ? { ...s, mode: 'dry_run' } : s, { now, store, readMail, askModel: opts.askModel, runId: opts.runId ?? null, startedMs }))
  }
  const bad = clients.some((c) => c.error !== null || c.handed.some((h) => h.write === 'failed'))
  return { request_id: randomUUID(), checked_at: now.toISOString(), no_publish: true, status: bad ? 'partial' : 'ok', clients }
}
