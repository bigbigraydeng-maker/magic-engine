/**
 * "Is this guest already booked under another record?" Asked before a template or an AI-drafted letter goes out
 * (PM 2026-11-30). A guest who enquired with one e-mail address and paid from another sits on two records; the send
 * checks only ever looked at the record being written to, and a guest who had paid a deposit got a "pick your dates"
 * letter.
 *
 * Booked = an active booking, a stage whose marketing action is won / postsale, or one of the platform's paid stages
 * (booking-overview-reads PAID_STAGES: a guest marked "deposit paid" often has no order row yet).
 * Same person (leaning to "stop and let a person look"): the same phone number, the same e-mail address, or the same
 * family name with first names that match or shorten one another (Pete / Peter). Titles and accents are ignored;
 * placeholder names ("Facebook User") match nobody.
 * A guest with their own booking is not this check's business: letters to booked guests are normal.
 * Human-written mails (no template, no AI draft) are never checked: staff answer whoever writes to them.
 * A failed read refuses the send.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { PAID_STAGES } from '@/lib/crm/booking-overview-reads'
import { normalisePhone } from '@/lib/crm/identity'
import { fetchAll } from '@/lib/supabase-paginate'

export interface PersonKeys {
  contactId: string
  name: string | null
  phones: readonly string[]
  emails: readonly string[]
}

export type MatchReason = 'phone' | 'email' | 'name'

export interface BookedMatch {
  contactId: string
  name: string | null
  reason: MatchReason
}

const BOOKED_ACTIONS = ['won', 'postsale']
const MIN_SHORT_NAME = 3
const TITLES: ReadonlySet<string> = new Set(['mr', 'mrs', 'ms', 'miss', 'mx', 'dr', 'prof', 'sir', 'madam', 'jr', 'sr'])
const PLACEHOLDERS: ReadonlySet<string> = new Set(['user', 'guest', 'customer', 'unknown', 'test', 'client', 'visitor', 'anonymous', 'whatsapp', 'facebook', 'instagram'])

/** The whole number with its country, so an Australian and a New Zealand mobile with the same digits stay two people. */
function phoneKey(p: string): string {
  const n = normalisePhone(p, 'NZ')
  return n === null || /^\+\d{0,4}0{6,}$/.test(n) ? '' : n
}

/** [first, family]; null when the record does not carry both (an e-mail address or a single word proves nothing). */
function nameParts(name: string | null): [string, string] | null {
  if (!name || name.includes('@')) return null
  const plain = name.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘`]/g, "'").toLowerCase().replace(/[（(][^）)]*[）)]/g, ' ')
  // "Jordan, Peter" is Peter Jordan.
  const comma = plain.split(',')
  const ordered = comma.length === 2 ? `${comma[1]} ${comma[0]}` : plain
  const words = ordered.replace(/[^\p{L}' -]/gu, ' ').split(/\s+/).filter((w) => w !== '' && !TITLES.has(w))
  if (words.length < 2 || words.some((w) => PLACEHOLDERS.has(w))) return null
  return [words[0], words[words.length - 1]]
}

function sameName(a: string | null, b: string | null): boolean {
  const x = nameParts(a)
  const y = nameParts(b)
  if (x === null || y === null || x[1] !== y[1]) return false
  const [short, long] = x[0].length <= y[0].length ? [x[0], y[0]] : [y[0], x[0]]
  return short === long || (short.length >= MIN_SHORT_NAME && long.startsWith(short))
}

export function matchBookedElsewhere(guest: PersonKeys, booked: readonly PersonKeys[]): BookedMatch | null {
  if (booked.some((b) => b.contactId === guest.contactId)) return null
  const phones = new Set(guest.phones.map(phoneKey).filter(Boolean))
  const emails = new Set(guest.emails.map((e) => e.trim().toLowerCase()).filter(Boolean))
  const found = (reason: MatchReason, test: (b: PersonKeys) => boolean): BookedMatch | null => {
    const hit = booked.find(test)
    return hit === undefined ? null : { contactId: hit.contactId, name: hit.name, reason }
  }
  return (
    found('email', (b) => b.emails.some((e) => emails.has(e.trim().toLowerCase()))) ??
    found('phone', (b) => b.phones.some((p) => phones.has(phoneKey(p)))) ??
    found('name', (b) => sameName(guest.name, b.name))
  )
}

interface ContactKeysRow {
  id: string
  display_name: string | null
  primary_phone: string | null
  primary_email: string | null
}

interface IdentityRow {
  contact_id: string
  kind: string
  value: string
}

const CHUNK = 100

async function bookedIds(db: SupabaseClient, clientId: string): Promise<string[]> {
  const bookings = await fetchAll<{ contact_id: string }>((from, to) =>
    db.from('crm_bookings').select('contact_id').eq('client_id', clientId).eq('status', 'active').order('id', { ascending: true }).range(from, to))
  const stages = await db.from('client_pipeline_stages').select('stage_key').eq('client_id', clientId).in('marketing_action', BOOKED_ACTIONS)
  if (stages.error) throw new Error(`client_pipeline_stages: ${stages.error.message}`)
  const keys = [...new Set([...PAID_STAGES, ...((stages.data ?? []) as Array<{ stage_key: string }>).map((s) => s.stage_key)])]
  const staged = await fetchAll<{ id: string }>((from, to) =>
    db.from('contacts').select('id').eq('client_id', clientId).in('stage', keys).order('id', { ascending: true }).range(from, to))
  return [...new Set([...bookings.map((b) => b.contact_id), ...staged.map((s) => s.id)])]
}

async function personKeys(db: SupabaseClient, clientId: string, ids: readonly string[]): Promise<PersonKeys[]> {
  const out: PersonKeys[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK)
    const contacts = await db.from('contacts').select('id, display_name, primary_phone, primary_email').eq('client_id', clientId).in('id', part)
    if (contacts.error) throw new Error(`contacts: ${contacts.error.message}`)
    const identities = await fetchAll<IdentityRow>((from, to) =>
      db.from('contact_identities').select('contact_id, kind, value').eq('client_id', clientId).in('contact_id', part).order('id', { ascending: true }).range(from, to))
    for (const c of (contacts.data ?? []) as ContactKeysRow[]) {
      const own = identities.filter((x) => x.contact_id === c.id)
      const values = (kind: string, primary: string | null) => [primary, ...own.filter((x) => x.kind === kind).map((x) => x.value)].filter((v): v is string => !!v)
      out.push({ contactId: c.id, name: c.display_name, phones: values('phone', c.primary_phone), emails: values('email', c.primary_email) })
    }
  }
  return out
}

/** The booked record this guest seems to be, or null. Throws when it cannot read. */
export async function findBookedElsewhere(db: SupabaseClient, clientId: string, contactId: string): Promise<BookedMatch | null> {
  const ids = await bookedIds(db, clientId)
  if (ids.length === 0 || ids.includes(contactId)) return null
  const [guest] = await personKeys(db, clientId, [contactId])
  // An unknown contact is refused by the send itself, with its own message.
  if (guest === undefined) return null
  return matchBookedElsewhere(guest, await personKeys(db, clientId, ids))
}
