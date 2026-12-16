/**
 * The real reads behind `judgePostCallDraft`, for one phone call. Read-only. Any read error throws: the caller then
 * writes no draft and releases nothing (an unreadable guest is never "fine to mail").
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { judgeEligibility } from '@/lib/crm/catalogue-line/eligibility'
import { SYSTEM_CALL_SOURCES } from '@/lib/crm/email-templates/call-evidence'
import { sameAsBookedGuest } from '@/lib/crm/followup-progress/booked-identity'
import { loadBookedPeople, loadSendTimesFromLog } from '@/lib/crm/followup-progress/letter-list-prod'
import { engagementFromMetadata } from '@/lib/crm/segments'
import { CUSTOMER_SPOKE_VALUES, type CustomerSpokeVerdict } from '@/lib/telephony/transcribe/customer-spoke'
import { readPostCallDraftConfig, type PostCallDraftConfig } from './config'
import type { PostCallFact, PostCallInput } from './eligibility'

export interface PostCallCall {
  id: string
  clientId: string
  contactId: string | null
  startedAt: string
  direction: string
}

export interface PostCallFacts {
  call: PostCallCall
  config: PostCallDraftConfig
  /** Everything `judgePostCallDraft` reads except `mode`. */
  input: Omit<PostCallInput, 'mode'>
  /** The call's points for the release page (key, value, the quoted words). Empty when there is no usable analysis. */
  points: Array<{ key: string; value: string; quote: string }>
}

interface TouchRow { id: string; channel: string; direction: string; occurred_at: string; source: string | null; metadata: Record<string, unknown> | null }

function must<T>(res: { data: T | null; error: { message: string } | null }, what: string): T | null {
  if (res.error) throw new Error(`post-call read ${what}: ${res.error.message}`)
  return res.data
}

function spokeOf(metadata: Record<string, unknown> | null | undefined): CustomerSpokeVerdict | null {
  const v = metadata?.customer_spoke
  return typeof v === 'string' && (CUSTOMER_SPOKE_VALUES as readonly string[]).includes(v) ? (v as CustomerSpokeVerdict) : null
}

function factsOf(raw: unknown): Array<{ key: string; value: string; quote: string }> {
  if (!Array.isArray(raw)) return []
  const out: Array<{ key: string; value: string; quote: string }> = []
  for (const f of raw) {
    if (typeof f !== 'object' || f === null) continue
    const r = f as Record<string, unknown>
    if (typeof r.key === 'string' && typeof r.value === 'string') out.push({ key: r.key, value: r.value, quote: typeof r.quote === 'string' ? r.quote : '' })
  }
  return out
}

/** A staff member's own note about the call is not "someone contacted the guest": the guest received nothing. */
function isStaffNote(t: TouchRow): boolean {
  return t.channel === 'note' || (t.channel === 'phone' && !(t.source !== null && SYSTEM_CALL_SOURCES.includes(t.source)))
}

function isHumanContact(t: TouchRow): boolean {
  if (isAutomatedTouch(t.source, t.metadata)) return false
  if (engagementFromMetadata(t.metadata) !== null) return false
  const action = t.metadata?.action
  return action !== 'snooze' && action !== 'unsnooze'
}

async function loadAfterCall(db: SupabaseClient, call: PostCallCall, ownTouchpointId: string | null): Promise<{ newerCall: boolean; contacted: boolean }> {
  const contactId = call.contactId as string
  const touches = (must(
    await db.from('contact_touchpoints').select('id, channel, direction, occurred_at, source, metadata')
      .eq('client_id', call.clientId).eq('contact_id', contactId).gt('occurred_at', call.startedAt).limit(200),
    'touchpoints',
  ) ?? []) as TouchRow[]
  const later = touches.filter((t) => t.id !== ownTouchpointId)
  const laterCalls = (must(
    await db.from('telephony_calls').select('id').eq('client_id', call.clientId).eq('contact_id', contactId)
      .gt('started_at', call.startedAt).neq('id', call.id).limit(1),
    'later calls',
  ) ?? []) as Array<{ id: string }>
  const newerCall = laterCalls.length > 0 || later.some((t) => t.channel === 'phone' && !isStaffNote(t))
  const touched = later.some((t) => !isStaffNote(t) && t.channel !== 'phone' && isHumanContact(t))

  const convos = (must(
    await db.from('conversations').select('id').eq('client_id', call.clientId).eq('contact_id', contactId).limit(50),
    'conversations',
  ) ?? []) as Array<{ id: string }>
  let messaged = false
  if (convos.length > 0) {
    const msgs = (must(
      await db.from('conversation_messages').select('id').in('conversation_id', convos.map((c) => c.id)).gt('sent_at', call.startedAt).limit(1),
      'messages',
    ) ?? []) as Array<{ id: string }>
    messaged = msgs.length > 0
  }
  const sends = (await loadSendTimesFromLog(db, call.clientId, [contactId])).get(contactId) ?? []
  const sentSince = sends.some((at) => Date.parse(at) >= Date.parse(call.startedAt))
  return { newerCall, contacted: touched || messaged || sentSince }
}

/** null = no such call for this client. */
export async function loadPostCallFacts(db: SupabaseClient, clientId: string, callId: string, now: Date, shared: { booked?: Awaited<ReturnType<typeof loadBookedPeople>> } = {}): Promise<PostCallFacts | null> {
  const row = must(
    await db.from('telephony_calls').select('id, client_id, contact_id, match_status, started_at, direction, touchpoint_id')
      .eq('client_id', clientId).eq('id', callId).maybeSingle(),
    'call',
  ) as { id: string; client_id: string; contact_id: string | null; match_status: string | null; started_at: string; direction: string; touchpoint_id: string | null } | null
  if (row === null) return null
  const call: PostCallCall = { id: row.id, clientId: row.client_id, contactId: row.contact_id, startedAt: row.started_at, direction: row.direction }

  const client = must(await db.from('clients').select('leads_config').eq('id', clientId).maybeSingle(), 'client') as { leads_config: unknown } | null
  const config = readPostCallDraftConfig(client?.leads_config)
  const matched = row.contact_id !== null && row.match_status === 'matched'
  const off: Omit<PostCallInput, 'mode'> = {
    switchOn: config.enabled, matchedToContact: matched, customerSpoke: null, analysis: null,
    contact: { doNotContact: false, email: null }, stage: 'open', booked: false, sameAsBooked: false,
    newerCall: false, contactedSinceCall: false, alreadyDrafted: false,
  }
  // Nothing about the guest is read for a client that did not switch this on, or a call tied to nobody.
  if (!config.enabled || !matched) return { call, config, input: off, points: [] }
  const contactId = row.contact_id as string

  const [touch, analyses, contactRes, stagesRes, existing] = await Promise.all([
    row.touchpoint_id === null
      ? Promise.resolve({ data: null, error: null })
      : db.from('contact_touchpoints').select('metadata').eq('client_id', clientId).eq('id', row.touchpoint_id).maybeSingle(),
    db.from('telephony_call_analyses').select('review_status, facts, created_at').eq('client_id', clientId).eq('call_id', callId)
      .order('created_at', { ascending: false }).limit(1),
    db.from('contacts').select('id, display_name, primary_email, primary_phone, do_not_contact, stage, snooze_until')
      .eq('client_id', clientId).eq('id', contactId).maybeSingle(),
    db.from('client_pipeline_stages').select('stage_key, marketing_action, is_terminal').eq('client_id', clientId),
    db.from('crm_ai_letters').select('id').eq('client_id', clientId).eq('source_call_id', callId).limit(1),
  ])
  const meta = (must(touch, 'call touchpoint') as { metadata: Record<string, unknown> | null } | null)?.metadata ?? null
  const latest = ((must(analyses, 'analysis') ?? []) as Array<{ review_status: string; facts: unknown }>)[0] ?? null
  const contact = must(contactRes, 'contact') as { id: string; display_name: string | null; primary_email: string | null; primary_phone: string | null; do_not_contact: boolean | null; stage: string | null; snooze_until: string | null } | null
  if (contact === null) return { call, config, input: { ...off, matchedToContact: false }, points: [] }
  const stages = ((must(stagesRes, 'stages') ?? []) as Array<{ stage_key: string; marketing_action: string | null; is_terminal: boolean | null }>)
    .map((s) => ({ stageKey: s.stage_key, marketingAction: s.marketing_action, isTerminal: s.is_terminal }))
  const drafted = ((must(existing, 'existing draft') ?? []) as Array<{ id: string }>).length > 0

  const eligibility = judgeEligibility({ doNotContact: contact.do_not_contact === true, stage: contact.stage, snoozeUntil: contact.snooze_until }, stages, now)
  const stage: PostCallInput['stage'] = eligibility.ok || eligibility.reason === 'do_not_contact' ? 'open' : eligibility.reason === 'snoozed' ? 'snoozed' : 'closed'
  const booked = shared.booked ?? (await loadBookedPeople(db, clientId))
  const after = await loadAfterCall(db, call, row.touchpoint_id)
  const points = latest === null ? [] : factsOf(latest.facts)
  const facts: PostCallFact[] = points.map((p) => ({ key: p.key, value: p.value }))

  return {
    call,
    config,
    points,
    input: {
      switchOn: true,
      matchedToContact: true,
      customerSpoke: spokeOf(meta),
      analysis: latest === null ? null : { rejected: latest.review_status === 'rejected', facts },
      contact: { doNotContact: contact.do_not_contact === true, email: contact.primary_email },
      stage,
      booked: booked.ids.has(contact.id),
      sameAsBooked: sameAsBookedGuest(contact, booked),
      newerCall: after.newerCall,
      contactedSinceCall: after.contacted,
      alreadyDrafted: drafted,
    },
  }
}
