/**
 * "Follow up today" — a section of the daily enquiry email (PM 2026-12-11: staff did not follow up guests after one
 * unanswered call or after emailing a quote; "也在每天早上给 CTS 发送的邮件内做好提示"). Read-only.
 *
 * Four short lists, all judged by the same rules as the CRM worklist (`segmentContact`), never by a second set:
 *   · firstCall    — came in through a Facebook lead form in the last 48 hours and nobody has reached out yet
 *                    (PM 2026-12-13: the email only listed yesterday's enquiries, so a guest missed for one day fell
 *                    off it). The worklist decides "nobody has reached out" (`new_untouched`, or a returning guest's
 *                    new form); this file only adds the 48-hour window and the form channel.
 *   · secondCall   — rang once or more through the phone system, never reached, nobody else has reached them since
 *   · emailNoReply — our last personal email (a quote, an itinerary, an answer) got no reply for 3+ days
 *   · aiChanges    — guests handed to the AI follow-up, or back to staff, yesterday (contact_automation_events)
 * Guests the AI is already following up are left out of the first two (they are not staff's to chase today).
 * Names only, never an email address or phone number (same rule as the rest of the digest).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { buildContactModel, type ContactRowLike, type StageMetaLike, type TouchpointRowLike } from './contact-model'
import { digestName } from './digest-shared'
import { isMarketingAction, stageSuppressesWorklist } from './pipeline'
import { segmentContact } from './segments'

export interface FollowupRow {
  contactId: string
  name: string
  /** Last time we tried (the unanswered call, or our email). */
  sinceMs: number
  /** How many unanswered calls (secondCall only). */
  calls: number
}

export interface AiChangeRow {
  contactId: string
  name: string
  toAi: boolean
  atMs: number
}

export interface FirstCallRow {
  contactId: string
  name: string
  /** When the latest Facebook form came in. */
  sinceMs: number
  /** Enquired before and has now filled in a new form (the worklist's "returning" guest). */
  returning: boolean
}

export interface FollowupsToday {
  firstCall: FirstCallRow[]
  secondCall: FollowupRow[]
  emailNoReply: FollowupRow[]
  /** How many more guests our personal email got no reply from, emailed longer ago than the email lists by name
   *  (within the activity window). One line with the number: names stay on the CRM list. Absent = not counted. */
  emailNoReplyOlder?: number
  aiChanges: AiChangeRow[]
}

/** Activity window: a guest with no touch in this long is not a "today" follow-up. */
export const FOLLOWUP_LOOKBACK_DAYS = 30
/** The email only lists emails from the last two weeks (3rd to 14th day); older ones stay on the CRM list. A first
 *  dry run on CTS data listed 203 guests, some emailed 200 days ago: a list that long is not read. */
export const EMAIL_NO_REPLY_EMAIL_DAYS = 14
/** A new ad enquiry stays in the email's "not phoned yet" list this long (PM 2026-12-13: 48 hours). */
export const FIRST_CALL_HOURS = 48
/** The channel an ad enquiry arrives on. */
const AD_FORM_CHANNEL = 'meta_lead_form'
const DAY_MS = 86_400_000
const IN_CHUNK = 100

type Contact = ContactRowLike & { ai_takeover_since?: string | null }

function lastMs(rows: readonly TouchpointRowLike[], pick: (t: TouchpointRowLike) => boolean): number {
  return Math.max(0, ...rows.filter(pick).map((t) => Date.parse(t.occurred_at)).filter((v) => !Number.isNaN(v)))
}

/** Pure: who needs a second call / a nudge after our email, by the worklist's own rules. Oldest first. */
export function followupsToday(
  contacts: readonly Contact[],
  touches: readonly TouchpointRowLike[],
  stageMeta: Map<string, StageMetaLike>,
  now: Date,
): Pick<FollowupsToday, 'firstCall' | 'secondCall' | 'emailNoReply' | 'emailNoReplyOlder'> {
  const byContact = new Map<string, TouchpointRowLike[]>()
  for (const t of touches) byContact.set(t.contact_id, [...(byContact.get(t.contact_id) ?? []), t])
  const firstCall: FirstCallRow[] = []
  const secondCall: FollowupRow[] = []
  const emailNoReply: FollowupRow[] = []
  let emailNoReplyOlder = 0
  for (const c of contacts) {
    if (c.ai_takeover_since) continue
    const own = byContact.get(c.id) ?? []
    const seg = segmentContact(buildContactModel(c, own, stageMeta), now)
    const formMs = lastMs(own, (t) => t.channel === AD_FORM_CHANNEL && t.direction === 'inbound')
    const untouched = seg.followUp === undefined && (seg.segment === 'new_untouched' || (seg.segment === 'replied' && Boolean(seg.returning)))
    if (untouched && formMs > 0 && formMs <= now.getTime() && now.getTime() - formMs <= FIRST_CALL_HOURS * 3_600_000) {
      firstCall.push({ contactId: c.id, name: digestName(c.display_name), sinceMs: formMs, returning: seg.segment === 'replied' })
    }
    if (seg.followUp === 'second_call') {
      const calls = own.filter((t) => t.channel === 'phone' && t.direction === 'outbound')
      const n = Number(/打过 (\d+) 通/.exec(seg.reason)?.[1] ?? calls.length)
      secondCall.push({ contactId: c.id, name: digestName(c.display_name), sinceMs: lastMs(calls, () => true), calls: n })
    } else if (seg.followUp === 'email_no_reply') {
      const lastMail = own.filter((t) => t.channel === 'email' && t.direction === 'outbound')
        .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0]
      // Only a letter staff wrote in the shared mailbox (synced rows carry the other party), e.g. a quote. Letters the
      // CRM sent from a template or an AI draft are follow-ups themselves; the dry run listed dozens of those.
      if (lastMail === undefined || typeof lastMail.metadata?.counterparty !== 'string') continue
      const sinceMs = Date.parse(lastMail.occurred_at)
      if (now.getTime() - sinceMs > EMAIL_NO_REPLY_EMAIL_DAYS * DAY_MS) {
        emailNoReplyOlder += 1
        continue
      }
      emailNoReply.push({ contactId: c.id, name: digestName(c.display_name), sinceMs, calls: 0 })
    }
  }
  const byOldest = (a: FollowupRow, b: FollowupRow) => a.sinceMs - b.sinceMs || a.name.localeCompare(b.name)
  firstCall.sort((a, b) => a.sinceMs - b.sinceMs || a.name.localeCompare(b.name))
  return { firstCall, secondCall: secondCall.sort(byOldest), emailNoReply: emailNoReply.sort(byOldest), emailNoReplyOlder }
}

type RawTouch = Omit<TouchpointRowLike, 'direction'> & { direction: string | null }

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
        supabase.from('contact_touchpoints').select('contact_id, channel, direction, occurred_at, source, raw, metadata')
          .eq('client_id', clientId).in('contact_id', part).order('id', { ascending: true }).range(from, to)),
    ])
    contacts.push(...c)
    for (const row of t) if (row.direction === 'inbound' || row.direction === 'outbound') touches.push({ ...row, direction: row.direction })
  }
  const stages = await fetchAll<{ stage_key: string; label: string | null; marketing_action: string | null; is_terminal: boolean | null }>((from, to) =>
    supabase.from('client_pipeline_stages').select('stage_key, label, marketing_action, is_terminal')
      .eq('client_id', clientId).order('stage_key', { ascending: true }).range(from, to))
  const stageMeta = new Map<string, StageMetaLike>()
  // Same reading as the worklist: an action the code does not know is treated as "stop marketing".
  for (const s of stages) stageMeta.set(s.stage_key, { label: s.label ?? s.stage_key, suppressed: stageSuppressesWorklist(isMarketingAction(s.marketing_action) ? s.marketing_action : 'suppress', s.is_terminal) })

  const events = await fetchAll<{ contact_id: string; kind: string; created_at: string }>((from, to) =>
    supabase.from('contact_automation_events').select('contact_id, kind, created_at').eq('client_id', clientId)
      .in('kind', ['ai_takeover_on', 'ai_takeover_off'])
      .gte('created_at', new Date(yesterday.startMs).toISOString()).lt('created_at', new Date(yesterday.endMs).toISOString())
      .order('created_at', { ascending: true }).range(from, to))
  const names = new Map(contacts.map((c) => [c.id, c.display_name]))
  const missing = Array.from(new Set(events.map((e) => e.contact_id))).filter((id) => !names.has(id))
  for (let i = 0; i < missing.length; i += IN_CHUNK) {
    const { data, error } = await supabase.from('contacts').select('id, display_name').eq('client_id', clientId).in('id', missing.slice(i, i + IN_CHUNK))
    if (error) throw new Error(`contacts: ${error.message}`)
    for (const r of (data ?? []) as Array<{ id: string; display_name: string | null }>) names.set(r.id, r.display_name)
  }
  const aiChanges = events.map((e) => ({ contactId: e.contact_id, name: digestName(names.get(e.contact_id) ?? null), toAi: e.kind === 'ai_takeover_on', atMs: Date.parse(e.created_at) }))
  return { ...followupsToday(contacts, touches, stageMeta, now), aiChanges }
}
