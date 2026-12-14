/**
 * "Calls booked for today" — the first section of the daily enquiry email (PM 2026-12-01: staff do not look at the
 * CRM calendar yet). Read-only.
 *
 * A guest is listed when the latest callback anybody booked for them falls today (the client's calendar day) and is
 * still standing by the same rules as the worklist (segments `openDueCallback`: not already made, not withdrawn by a
 * later "not going" note, not a time the note itself contradicts). "Do not contact" guests are never listed; "do not
 * phone" guests are listed as an e-mail follow-up.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { buildContactModel, type ContactRowLike, type TouchpointRowLike } from './contact-model'
import { localDayStartMs } from './day-list'
import { digestName, scrubContactDetails } from './digest-shared'
import { isDoNotCall } from './dnc'
import { openDueCallback } from './segments'

export interface CallbackToday {
  contactId: string
  name: string
  atMs: number
  /** What staff wrote when booking it (contact details removed, shortened). */
  note: string | null
  /** When that note was made. */
  bookedAtMs: number
  /** The guest asked not to be phoned: follow up by e-mail. */
  emailOnly: boolean
}

const NOTE_MAX = 200
const IN_CHUNK = 100

export function todayWindow(now: Date, timeZone: string): { startMs: number; endMs: number } {
  const startMs = localDayStartMs(now, timeZone)
  // 36 hours on is always inside tomorrow, also on the 23- and 25-hour days.
  return { startMs, endMs: localDayStartMs(new Date(startMs + 36 * 3_600_000), timeZone) }
}

type Row = TouchpointRowLike & { id: string; summary: string | null }

/** Pure: which of these guests have a call booked today that still stands. Earliest first. */
export function callbacksToday(
  contacts: readonly ContactRowLike[],
  touches: readonly Row[],
  window: { startMs: number; endMs: number },
): CallbackToday[] {
  const byContact = new Map<string, Row[]>()
  for (const t of touches) byContact.set(t.contact_id, [...(byContact.get(t.contact_id) ?? []), t])
  const out: CallbackToday[] = []
  for (const c of contacts) {
    const own = byContact.get(c.id) ?? []
    const booked = own
      .filter((t) => typeof t.metadata?.callback_at === 'string')
      .sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at))[0]
    if (booked === undefined) continue
    const atMs = Date.parse(String(booked.metadata?.callback_at))
    if (!(atMs >= window.startMs && atMs < window.endMs)) continue
    const model = buildContactModel(c, own, new Map())
    if (model.doNotContact) continue
    const open = openDueCallback(model.touchpoints, window.endMs - 1)
    if (open === null || Date.parse(open) !== atMs) continue
    const text = scrubContactDetails((booked.raw ?? booked.summary ?? '').replace(/\s+/g, ' ').trim())
    const emailOnly = isDoNotCall(c.do_not_contact === true, own.map((t) => ({
      outcome: typeof t.metadata?.outcome === 'string' ? t.metadata.outcome : null,
      flagged: t.metadata?.do_not_contact === true,
      occurredAt: t.occurred_at,
    })))
    out.push({
      contactId: c.id,
      name: digestName(c.display_name),
      atMs,
      note: text === '' ? null : text.length > NOTE_MAX ? `${text.slice(0, NOTE_MAX)}…` : text,
      bookedAtMs: Date.parse(booked.occurred_at),
      emailOnly,
    })
  }
  return out.sort((a, b) => a.atMs - b.atMs || a.name.localeCompare(b.name))
}

export async function loadCallbacksToday(
  supabase: SupabaseClient,
  clientId: string,
  window: { startMs: number; endMs: number },
): Promise<CallbackToday[]> {
  const booked = await fetchAll<{ contact_id: string; metadata: { callback_at?: unknown } | null }>((from, to) =>
    supabase
      .from('contact_touchpoints')
      .select('contact_id, metadata')
      .eq('client_id', clientId)
      .not('metadata->>callback_at', 'is', null)
      .order('id', { ascending: true })
      .range(from, to))
  const ids = Array.from(new Set(booked.filter((r) => {
    const at = Date.parse(String(r.metadata?.callback_at))
    return at >= window.startMs && at < window.endMs
  }).map((r) => r.contact_id)))
  const contacts: ContactRowLike[] = []
  const touches: Row[] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK)
    const { data, error } = await supabase
      .from('contacts')
      .select('id, display_name, primary_phone, primary_email, do_not_contact, snooze_until, stage')
      .eq('client_id', clientId)
      .in('id', part)
    if (error) throw new Error(`contacts: ${error.message}`)
    contacts.push(...((data ?? []) as ContactRowLike[]))
    touches.push(...(await fetchAll<Row>((from, to) =>
      supabase
        .from('contact_touchpoints')
        .select('id, contact_id, channel, direction, occurred_at, source, raw, summary, metadata')
        .eq('client_id', clientId)
        .in('contact_id', part)
        .order('id', { ascending: true })
        .range(from, to))))
  }
  return callbacksToday(contacts, touches, window)
}
