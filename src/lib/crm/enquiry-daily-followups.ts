/**
 * Daily enquiry digest — action lists staff should run today. Read-only.
 *
 *   · replyFirst     — guest was last on email / WhatsApp / SMS (never Messenger thread counts)
 *   · firstCall      — Facebook lead form in the last 48 h, nobody reached out yet
 *   · secondCall     — rang, no answer, due a second try
 *   · linkClickers   — clicked a tracked mail / itinerary link recently, nobody followed up since
 *   · aiHandledYesterday — distinct guests who got an actual automatic / AI follow-up send yesterday
 *
 * Names only in the email; no addresses or phone numbers.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { buildContactModel, type ContactRowLike, type StageMetaLike, type TouchpointRowLike } from './contact-model'
import { digestName } from './digest-shared'
import { isHumanFollowup } from './lead-followup-due'
import { isAutoReply } from '@/lib/microsoft/auto-reply'
import { isAutomatedTouch } from './automated-touch'
import { isMarketingAction, stageSuppressesWorklist } from './pipeline'
import { engagementFromMetadata, segmentContact } from './segments'

export interface FollowupRow {
  contactId: string
  name: string
  sinceMs: number
  calls: number
}

export interface FirstCallRow {
  contactId: string
  name: string
  sinceMs: number
  returning: boolean
}

export interface ReplyFirstRow {
  contactId: string
  name: string
  channel: string
  /** When the guest's last waiting message arrived. */
  sinceMs: number
  summary: string
}

export interface LinkClickRow {
  contactId: string
  name: string
  sinceMs: number
}

export interface FollowupsToday {
  replyFirst: ReplyFirstRow[]
  firstCall: FirstCallRow[]
  secondCall: FollowupRow[]
  linkClickers: LinkClickRow[]
  aiHandledYesterday: number
}

export const FOLLOWUP_LOOKBACK_DAYS = 30
export const FIRST_CALL_HOURS = 48
/** Max rows shown per block in the email (extras are folded to a count). */
export const REPLY_FIRST_SHOWN = 5
export const FIRST_CALL_SHOWN = 8
export const SECOND_CALL_SHOWN = 5
export const LINK_CLICK_SHOWN = 5

const AD_FORM_CHANNEL = 'meta_lead_form'
const TEXT_WAIT_CHANNELS: ReadonlySet<string> = new Set(['email', 'whatsapp', 'sms'])
const DAY_MS = 86_400_000
const IN_CHUNK = 100

type Contact = ContactRowLike & { ai_takeover_since?: string | null }

function lastMs(rows: readonly TouchpointRowLike[], pick: (t: TouchpointRowLike) => boolean): number {
  return Math.max(0, ...rows.filter(pick).map((t) => Date.parse(t.occurred_at)).filter((v) => !Number.isNaN(v)))
}

function subjectOf(t: TouchpointRowLike): string | null {
  const s = t.metadata?.subject
  return typeof s === 'string' ? s : t.raw
}

function snippetOf(t: TouchpointRowLike): string {
  const raw = (t.raw ?? t.summary ?? '').trim()
  if (raw.length <= 120) return raw
  return `${raw.slice(0, 117)}…`
}

function isGuestTextWaiting(t: TouchpointRowLike): boolean {
  if (t.direction !== 'inbound' || !TEXT_WAIT_CHANNELS.has(t.channel)) return false
  if (isAutomatedTouch(t.source, t.metadata)) return false
  if (t.channel === 'email' && isAutoReply(subjectOf(t))) return false
  return true
}

function isStaffTextReply(t: TouchpointRowLike): boolean {
  if (t.direction !== 'outbound' || !TEXT_WAIT_CHANNELS.has(t.channel)) return false
  if (isAutomatedTouch(t.source, t.metadata)) return false
  return isHumanFollowup({
    channel: t.channel,
    direction: t.direction,
    occurredAt: t.occurred_at,
    source: t.source,
    metadata: t.metadata,
  })
}

/** Pure: guests waiting on a reply on email / WhatsApp / SMS. Longest wait first. */
export function replyFirstToday(
  contacts: readonly Contact[],
  touches: readonly TouchpointRowLike[],
  stageMeta: Map<string, StageMetaLike>,
  now: Date,
): ReplyFirstRow[] {
  const byContact = new Map<string, TouchpointRowLike[]>()
  for (const t of touches) byContact.set(t.contact_id, [...(byContact.get(t.contact_id) ?? []), t])
  const out: ReplyFirstRow[] = []
  for (const c of contacts) {
    if (c.do_not_contact) continue
    const stage = c.stage ? stageMeta.get(c.stage) : undefined
    if (stage?.suppressed) continue
    const own = byContact.get(c.id) ?? []
    const guestAt = lastMs(own, isGuestTextWaiting)
    const staffAt = lastMs(own, isStaffTextReply)
    if (guestAt <= 0 || guestAt <= staffAt) continue
    const last = [...own].filter(isGuestTextWaiting).sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0]
    if (last === undefined) continue
    out.push({
      contactId: c.id,
      name: digestName(c.display_name),
      channel: last.channel,
      sinceMs: guestAt,
      summary: snippetOf(last),
    })
  }
  return out.sort((a, b) => a.sinceMs - b.sinceMs || a.name.localeCompare(b.name))
}

/** Pure: who needs calls / link follow-up, by the worklist rules. */
export function followupsToday(
  contacts: readonly Contact[],
  touches: readonly TouchpointRowLike[],
  stageMeta: Map<string, StageMetaLike>,
  lastClicks: ReadonlyMap<string, string>,
  now: Date,
): Pick<FollowupsToday, 'firstCall' | 'secondCall' | 'linkClickers'> {
  const byContact = new Map<string, TouchpointRowLike[]>()
  for (const t of touches) byContact.set(t.contact_id, [...(byContact.get(t.contact_id) ?? []), t])
  const firstCall: FirstCallRow[] = []
  const secondCall: FollowupRow[] = []
  const linkClickers: LinkClickRow[] = []
  for (const c of contacts) {
    if (c.ai_takeover_since) continue
    const own = byContact.get(c.id) ?? []
    const model = buildContactModel(c, own, stageMeta)
    const clickAt = lastClicks.get(c.id)
    // Same shape attachLastClicks gives: no tours / brochure visits, just the click. A bare { lastClickAt } crashed isReadingSite.
    if (clickAt !== undefined) model.siteReading = { tours: [], brochureVisits: 0, lastAt: clickAt, lastClickAt: clickAt }
    const seg = segmentContact(model, now)
    const formMs = lastMs(own, (t) => t.channel === AD_FORM_CHANNEL && t.direction === 'inbound')
    const untouched = seg.followUp === undefined && (seg.segment === 'new_untouched' || (seg.segment === 'replied' && Boolean(seg.returning)))
    if (untouched && formMs > 0 && formMs <= now.getTime() && now.getTime() - formMs <= FIRST_CALL_HOURS * 3_600_000) {
      firstCall.push({ contactId: c.id, name: digestName(c.display_name), sinceMs: formMs, returning: seg.segment === 'replied' })
    }
    if (seg.followUp === 'second_call') {
      const calls = own.filter((t) => t.channel === 'phone' && t.direction === 'outbound')
      const n = Number(/打过 (\d+) 通/.exec(seg.reason)?.[1] ?? calls.length)
      secondCall.push({ contactId: c.id, name: digestName(c.display_name), sinceMs: lastMs(calls, () => true), calls: n })
    } else if (seg.segment === 'clicked_link') {
      const sinceMs = Math.max(
        lastMs(own, (t) => engagementFromMetadata(t.metadata) === 'click'),
        clickAt ? Date.parse(clickAt) : 0,
      )
      if (sinceMs > 0) linkClickers.push({ contactId: c.id, name: digestName(c.display_name), sinceMs })
    }
  }
  const byOldest = (a: { sinceMs: number; name: string }, b: { sinceMs: number; name: string }) => a.sinceMs - b.sinceMs || a.name.localeCompare(b.name)
  firstCall.sort(byOldest)
  linkClickers.sort(byOldest)
  return { firstCall, secondCall: secondCall.sort(byOldest), linkClickers }
}

export function aiHandledGuestCount(
  receipts: readonly { contact_id: string; request_id: string | null; actor_email: string | null }[],
  aiLetterRequestIds: ReadonlySet<string>,
): number {
  const ids = new Set<string>()
  for (const r of receipts) {
    const system = typeof r.actor_email === 'string' && r.actor_email.startsWith('system:')
    const aiLetter = r.request_id !== null && aiLetterRequestIds.has(r.request_id)
    if (system || aiLetter) ids.add(r.contact_id)
  }
  return ids.size
}

export function digestTodoCounts(
  followups: FollowupsToday | null,
  callbacks: readonly { contactId: string }[] | null,
): { replies: number; calls: number } {
  if (followups === null) return { replies: 0, calls: callbacks?.length ?? 0 }
  const calls =
    followups.firstCall.length + followups.secondCall.length + followups.linkClickers.length + (callbacks?.length ?? 0)
  return { replies: followups.replyFirst.length, calls }
}

type RawTouch = Omit<TouchpointRowLike, 'direction'> & { direction: string | null }

async function loadLastClicks(supabase: SupabaseClient, clientId: string, now: Date): Promise<Map<string, string>> {
  const since = new Date(now.getTime() - 60 * DAY_MS).toISOString()
  const rows = await fetchAll<{ contact_id: string; occurred_at: string }>((from, to) =>
    supabase.from('crm_email_link_clicks').select('contact_id, occurred_at').eq('client_id', clientId).eq('counts_as_human', true)
      .gte('occurred_at', since).order('id', { ascending: true }).range(from, to))
  const out = new Map<string, string>()
  for (const r of rows) {
    const prev = out.get(r.contact_id)
    if (prev === undefined || Date.parse(r.occurred_at) > Date.parse(prev)) out.set(r.contact_id, r.occurred_at)
  }
  return out
}

async function loadAiHandledGuestCount(
  supabase: SupabaseClient,
  clientId: string,
  yesterday: { startMs: number; endMs: number },
): Promise<number> {
  const start = new Date(yesterday.startMs).toISOString()
  const end = new Date(yesterday.endMs).toISOString()
  const [receipts, letters] = await Promise.all([
    fetchAll<{ contact_id: string; request_id: string | null; actor_email: string | null }>((from, to) =>
      supabase.from('crm_email_send_receipts').select('contact_id, request_id, actor_email').eq('client_id', clientId).eq('outcome', 'sent')
        .gte('created_at', start).lt('created_at', end).order('id', { ascending: true }).range(from, to)),
    fetchAll<{ request_id: string }>((from, to) =>
      supabase.from('crm_ai_letters').select('request_id').eq('client_id', clientId).not('request_id', 'is', null)
        .order('id', { ascending: true }).range(from, to)),
  ])
  const letterIds = new Set(letters.map((r) => r.request_id))
  return aiHandledGuestCount(receipts, letterIds)
}

export async function loadFollowupsToday(
  supabase: SupabaseClient,
  clientId: string,
  now: Date,
  yesterday: { startMs: number; endMs: number },
): Promise<FollowupsToday> {
  const sinceIso = new Date(now.getTime() - FOLLOWUP_LOOKBACK_DAYS * DAY_MS).toISOString()
  const recent = await fetchAll<{ contact_id: string }>((from, to) =>
    supabase.from('contact_touchpoints').select('contact_id').eq('client_id', clientId).gte('occurred_at', sinceIso)
      .order('id', { ascending: true }).range(from, to))
  const ids = Array.from(new Set(recent.map((r) => r.contact_id)))
  const contacts: Contact[] = []
  const touches: TouchpointRowLike[] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK)
    const [c, t] = await Promise.all([
      fetchAll<Contact>((from, to) =>
        supabase.from('contacts').select('id, display_name, primary_phone, primary_email, do_not_contact, snooze_until, stage, ai_takeover_since')
          .eq('client_id', clientId).in('id', part).order('id', { ascending: true }).range(from, to)),
      fetchAll<RawTouch>((from, to) =>
        supabase.from('contact_touchpoints').select('contact_id, channel, direction, occurred_at, source, raw, summary, metadata')
          .eq('client_id', clientId).in('contact_id', part).order('id', { ascending: true }).range(from, to)),
    ])
    contacts.push(...c)
    for (const row of t) if (row.direction === 'inbound' || row.direction === 'outbound') touches.push({ ...row, direction: row.direction })
  }
  const stages = await fetchAll<{ stage_key: string; label: string | null; marketing_action: string | null; is_terminal: boolean | null }>((from, to) =>
    supabase.from('client_pipeline_stages').select('stage_key, label, marketing_action, is_terminal')
      .eq('client_id', clientId).order('stage_key', { ascending: true }).range(from, to))
  const stageMeta = new Map<string, StageMetaLike>()
  for (const s of stages) stageMeta.set(s.stage_key, { label: s.label ?? s.stage_key, suppressed: stageSuppressesWorklist(isMarketingAction(s.marketing_action) ? s.marketing_action : 'suppress', s.is_terminal) })

  const [lastClicks, aiHandledYesterday] = await Promise.all([
    loadLastClicks(supabase, clientId, now),
    loadAiHandledGuestCount(supabase, clientId, yesterday),
  ])
  const replyFirst = replyFirstToday(contacts, touches, stageMeta, now)
  return { replyFirst, ...followupsToday(contacts, touches, stageMeta, lastClicks, now), aiHandledYesterday }
}