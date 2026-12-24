/**
 * Daily staff → AI hand-back: read the guests staff has talked with lately, decide (handback.ts), and mark the AI
 * takeover on for those the AI should follow up again. Knocked by the dispatcher after the stop line
 * (app/api/cron/crm-ai-handback/route.ts).
 *
 * Switch, per client: clients.leads_config.ai_handback = { "mode": "dry_run" | "live", "quiet_days": 7, "daily_max": 10 }.
 * No entry, or anything unreadable in it = this client is not touched. Env CRM_AI_HANDBACK=off stops every client.
 *
 * The only write is the takeover event log + its mirror (store.ts), actor `system:ai-handback`, one event per silence
 * (source_ref = guest + last activity). Just before writing, the guest is read again and must get the same verdict.
 * No email, no stage change. Whole mails are read from the mailbox only for guests held back by a cut-off copy.
 */

import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { isDoNotContact } from '@/lib/crm/dnc'
import { judgeEligibility } from '@/lib/crm/catalogue-line/eligibility'
import { contactKindOf, readDomainRules } from '@/lib/crm/contact-kind'
import { fetchFullEmailBody, mayBeTruncatedPreview } from '@/lib/crm/email-full-body'
import { sameAsBookedGuest, type PersonRow } from '@/lib/crm/followup-progress/booked-identity'
import { loadBookedPeople, loadSendTimesFromLog } from '@/lib/crm/followup-progress/letter-list-prod'
import { decideHandback, type HandbackDecision, type HandbackHold, type HandbackRule, type HandbackTouch } from './handback'
import { clientFacts } from './pickup-run'
import { createTakeoverStore } from './prod'
import { takeoverState, type TakeoverEvent } from './state'
import { recordTakeover, type TakeoverStoreDeps } from './store'

export const HANDBACK_JOB = 'crm-ai-handback'
export const HANDBACK_ACTOR = 'system:ai-handback'
const WINDOW_DAYS = 60
const CHUNK = 100
/** A guest with more cut-off mails than this stays with staff instead of costing that many mailbox reads. */
const MAX_FULL_READS = 12
const CHANNELS = ['email', 'whatsapp', 'messenger', 'phone']

export interface HandbackSettings { mode: 'dry_run' | 'live'; quietDays: number; dailyMax: number }

function wholeNumber(v: unknown, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

/** The client's own switch. Missing or malformed in any part = null = off. */
export function readHandbackSettings(leadsConfig: unknown): HandbackSettings | null {
  const raw = (leadsConfig as { ai_handback?: unknown } | null)?.ai_handback as Record<string, unknown> | null | undefined
  if (typeof raw !== 'object' || raw === null || (raw.mode !== 'dry_run' && raw.mode !== 'live')) return null
  const quietDays = wholeNumber(raw.quiet_days, 7, 3, 60)
  const dailyMax = wholeNumber(raw.daily_max, 10, 0, 100)
  return quietDays === null || dailyMax === null ? null : { mode: raw.mode, quietDays, dailyMax }
}

export interface HandbackGuestResult {
  contact_id: string
  rule: HandbackRule
  last_activity_at: string
  /** would = dry run; waiting = over today's cap; skipped = something changed since the read; failed = not written. */
  write: 'written' | 'already' | 'would' | 'waiting' | 'skipped' | 'failed'
}

export interface HandbackClientReceipt {
  client_id: string
  dry_run: boolean
  read: number
  handed: HandbackGuestResult[]
  /** Why the others stay with staff, in guests. */
  held: Partial<Record<HandbackHold, number>>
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

/** Guests with any mail, chat or call in the window; the rule itself sorts out who counts. */
async function recentGuests(sb: SupabaseClient, clientId: string, now: Date): Promise<string[]> {
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000).toISOString()
  const rows = await fetchAll<{ contact_id: string; source: string | null }>((from, to) =>
    sb.from('contact_touchpoints').select('contact_id, source').eq('client_id', clientId).in('channel', CHANNELS)
      .gte('occurred_at', since).order('id', { ascending: true }).range(from, to))
  return [...new Set(rows.filter((r) => r.source !== 'mailchimp').map((r) => r.contact_id))]
}

async function loadGuests(sb: SupabaseClient, clientId: string, ids: readonly string[]) {
  const contacts = (await inChunks(ids, (part) => fetchAll<ContactRow>((from, to) =>
    sb.from('contacts').select('id, display_name, primary_email, primary_phone, do_not_contact, stage, snooze_until, ai_takeover_since')
      .eq('client_id', clientId).in('id', part).order('id', { ascending: true }).range(from, to)))).filter((c) => c.ai_takeover_since === null)
  const own = contacts.map((c) => c.id)
  const [touches, events, emails, bookings, sendTimes] = await Promise.all([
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
  ])
  const callIds = touches.map((t) => t.metadata?.call_analysis_id).filter((v): v is string => typeof v === 'string' && v !== '')
  const analyses = await inChunks([...new Set(callIds)], (part) => fetchAll<{ id: string; summary: string | null }>((from, to) =>
    sb.from('telephony_call_analyses').select('id, summary').eq('client_id', clientId).in('id', part).order('id', { ascending: true }).range(from, to)))
  return {
    contacts,
    touchesOf: group(touches, (t) => t.contact_id),
    eventsOf: group(events, (e) => e.contact_id),
    emailsOf: group(emails, (e) => e.contact_id),
    booked: new Set(bookings.map((b) => b.contact_id)),
    sendTimes,
    summaryOf: new Map(analyses.map((a) => [a.id, a.summary ?? ''])),
  }
}

type Guests = Awaited<ReturnType<typeof loadGuests>>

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

function decideOne(c: ContactRow, g: Guests, f: ClientFacts, now: Date, quietDays: number, fullText?: ReadonlyMap<string, string>): HandbackDecision {
  const touches = g.touchesOf.get(c.id) ?? []
  const emails = [c.primary_email, ...(g.emailsOf.get(c.id) ?? []).map((e) => e.value)].filter((e): e is string => typeof e === 'string' && e.trim() !== '')
  const doNotContact = isDoNotContact(c.do_not_contact === true, touches.map((t) => ({
    outcome: typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null,
    flagged: t.metadata?.do_not_contact === true,
    occurredAt: t.occurred_at,
  })))
  return decideHandback({
    now,
    eligible: judgeEligibility({ doNotContact, stage: c.stage, snoozeUntil: c.snooze_until }, f.stages, now).ok,
    booked: g.booked.has(c.id) || sameAsBookedGuest(c, f.bookedPeople),
    qualifiedStage: c.stage !== null && f.qualifiedKeys.has(c.stage),
    retail: contactKindOf(emails, f.rules) === 'retail',
    hasEmail: emails.length > 0,
    staffTookBackAt: tookBackAt(g.eventsOf.get(c.id) ?? []),
    touches,
    crmSendTimes: g.sendTimes.get(c.id) ?? [],
    callSummaries: touches.map((t) => g.summaryOf.get(String(t.metadata?.call_analysis_id ?? ''))).filter((s): s is string => s !== undefined && s !== ''),
    fullText,
  }, { quietDays })
}

/** The verdict, reading whole mails from the mailbox when only a cut-off copy stands in the way. */
async function verdict(clientId: string, c: ContactRow, g: Guests, f: ClientFacts, now: Date, quietDays: number, readMail: ReadMail): Promise<HandbackDecision> {
  const first = decideOne(c, g, f, now, quietDays)
  if (first.to === 'ai' || first.hold !== 'mail_unread') return first
  const cut = (g.touchesOf.get(c.id) ?? []).filter((t) => t.channel === 'email' && t.source !== 'mailchimp' && mayBeTruncatedPreview(t.raw))
  if (cut.length > MAX_FULL_READS) return first
  const full = new Map<string, string>()
  for (const t of cut) {
    const text = t.source_ref ? await readMail(clientId, t.source_ref).catch(() => null) : null
    if (text !== null && text.trim() !== '') full.set(t.id, text)
  }
  return decideOne(c, g, f, now, quietDays, full)
}

async function markOne(
  sb: SupabaseClient, clientId: string, contactId: string, d: Extract<HandbackDecision, { to: 'ai' }>, f: ClientFacts,
  o: { now: Date; quietDays: number; store: TakeoverStoreDeps; readMail: ReadMail },
): Promise<HandbackGuestResult['write']> {
  try {
    const again = await loadGuests(sb, clientId, [contactId])
    const c = again.contacts[0]
    if (c === undefined || takeoverState(await o.store.loadEvents(clientId, contactId)).on) return 'skipped'
    const v = await verdict(clientId, c, again, f, o.now, o.quietDays, o.readMail)
    if (v.to !== 'ai' || v.rule !== d.rule || v.lastActivityAt !== d.lastActivityAt) return 'skipped'
  } catch {
    return 'failed'
  }
  const res = await recordTakeover({
    clientId, contactId, kind: 'ai_takeover_on', actor: HANDBACK_ACTOR, reason: d.why, catalogVersion: null,
    sourceRef: `handback:${contactId}:${Date.parse(d.lastActivityAt)}`,
  }, o.store)
  if (!res.ok || res.since === null) return 'failed'
  return res.inserted ? 'written' : 'already'
}

async function checkClient(
  sb: SupabaseClient, clientId: string, leadsConfig: unknown, s: HandbackSettings,
  o: { now: Date; store: TakeoverStoreDeps; readMail: ReadMail },
): Promise<HandbackClientReceipt> {
  const base = { client_id: clientId, dry_run: s.mode !== 'live' }
  try {
    const f = await loadClient(sb, clientId, leadsConfig)
    const g = await loadGuests(sb, clientId, await recentGuests(sb, clientId, o.now))
    const held: Partial<Record<HandbackHold, number>> = {}
    const due: Array<{ id: string; d: Extract<HandbackDecision, { to: 'ai' }> }> = []
    for (const c of g.contacts) {
      const d = await verdict(clientId, c, g, f, o.now, s.quietDays, o.readMail)
      if (d.to === 'ai') due.push({ id: c.id, d })
      else held[d.hold] = (held[d.hold] ?? 0) + 1
    }
    due.sort((a, b) => Date.parse(a.d.lastActivityAt) - Date.parse(b.d.lastActivityAt))
    const handed: HandbackGuestResult[] = []
    let marked = 0
    for (const { id, d } of due) {
      const row = { contact_id: id, rule: d.rule, last_activity_at: d.lastActivityAt }
      if (s.mode === 'live' && marked >= s.dailyMax) { handed.push({ ...row, write: 'waiting' }); continue }
      const write = s.mode === 'live' ? await markOne(sb, clientId, id, d, f, { ...o, quietDays: s.quietDays }) : 'would'
      if (write === 'written' || write === 'already') marked++
      handed.push({ ...row, write })
    }
    return { ...base, read: g.contacts.length, handed, held, error: null }
  } catch (err) {
    return { ...base, read: 0, handed: [], held: {}, error: err instanceof Error ? err.message : String(err) }
  }
}

/** `forceDryRun` decides only, whatever the client's switch says. */
export async function runAiHandback(
  sb: SupabaseClient,
  opts: { forceDryRun?: boolean; now?: Date; store?: TakeoverStoreDeps; readMail?: ReadMail } = {},
): Promise<HandbackReceipt> {
  const now = opts.now ?? new Date()
  const store = opts.store ?? createTakeoverStore(sb)
  const readMail = opts.readMail ?? fetchFullEmailBody
  const rows = await fetchAll<{ id: string; leads_config: unknown }>((from, to) =>
    sb.from('clients').select('id, leads_config').not('leads_config->ai_handback', 'is', null).order('id', { ascending: true }).range(from, to))
  const clients: HandbackClientReceipt[] = []
  for (const r of rows) {
    const s = readHandbackSettings(r.leads_config)
    if (s === null) {
      clients.push({ client_id: r.id, dry_run: true, read: 0, handed: [], held: {}, error: '「转回 AI」的开关写得不对，这个客户没有处理' })
      continue
    }
    clients.push(await checkClient(sb, r.id, r.leads_config, opts.forceDryRun ? { ...s, mode: 'dry_run' } : s, { now, store, readMail }))
  }
  const bad = clients.some((c) => c.error !== null || c.handed.some((h) => h.write === 'failed'))
  return { request_id: randomUUID(), checked_at: now.toISOString(), no_publish: true, status: bad ? 'partial' : 'ok', clients }
}
