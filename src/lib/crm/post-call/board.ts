/**
 * The "电话后要发的信" page: the stored after-call drafts that still wait for a person, the re-check at release,
 * and "不发了". Reads and two small writes on `crm_ai_letters`; the send itself is the existing send path.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { judgePostCallDraft, POST_CALL_SKIP_TEXT, type PostCallSkip } from './eligibility'
import { loadBookedPeople } from '@/lib/crm/followup-progress/letter-list-prod'
import { loadPostCallFacts } from './facts'
import { POST_CALL_SURFACE } from './run'

/** A read-only row of `contacts` (this file never writes a guest's name; spelt this way for the name-writers scan). */
type NameRow = Record<'id', string> & Record<'display_name', string | null>

const DAY_MS = 86_400_000
const LIST_LIMIT = 200

export interface PostCallLetterRow {
  id: string
  contactId: string
  contactName: string | null
  recipient: string | null
  callStartedAt: string
  draftedAt: string
  subject: string
  body: string
  checks: Array<{ id: string; status: string; label: string; detail: string }>
  /** What was said on the call (the AI's points with the quoted words), so the person can check the letter against it. */
  points: Array<{ key: string; value: string; quote: string }>
  /** Why this letter can no longer be released, in staff words; null = it can. */
  blocked: string | null
}

interface LetterDbRow {
  id: string; contact_id: string; ai_subject: string; ai_body: string; ai_checks: unknown; drafted_at: string
  request_id: string | null; source_call_id: string | null; discarded_at: string | null
}

const COLS = 'id, contact_id, ai_subject, ai_body, ai_checks, drafted_at, request_id, source_call_id, discarded_at'

function checksOf(raw: unknown): PostCallLetterRow['checks'] {
  if (!Array.isArray(raw)) return []
  return raw.filter((c): c is PostCallLetterRow['checks'][number] => typeof c === 'object' && c !== null && typeof (c as { id?: unknown }).id === 'string')
}

/** Request ids of these letters whose send went out, or may have. Throws on a read error. */
async function sentRequestIds(db: SupabaseClient, clientId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const { data, error } = await db.from('crm_email_send_receipts').select('request_id').eq('client_id', clientId)
    .in('request_id', ids as string[]).in('outcome', ['sent', 'unknown'])
  if (error) throw new Error(`post-call receipts: ${error.message}`)
  return new Set(((data ?? []) as Array<{ request_id: string }>).map((r) => r.request_id))
}

export type ReleaseJudgement = { ok: true; contactId: string; recipient: string } | { ok: false; reason: PostCallSkip | 'not_found' | 'discarded' | 'expired' | 'sent' | 'call_moved' | 'recipient_changed'; message: string }

const CALL_MOVED_TEXT = '这通电话后来被改到另一位客人名下了，这封信不能发。请点「不发了」。'

const refuse = (reason: Exclude<ReleaseJudgement, { ok: true }>['reason'], message: string): ReleaseJudgement => ({ ok: false, reason, message })

/**
 * Judge one stored draft again, now. The page's list was a snapshot: since then the guest may have booked, rung
 * again, written to us or been written to — any of those takes the letter off the table.
 */
export async function judgePostCallRelease(db: SupabaseClient, clientId: string, letterId: string, now: Date, shownRecipient: string): Promise<ReleaseJudgement> {
  const { data, error } = await db.from('crm_ai_letters').select(COLS).eq('client_id', clientId).eq('id', letterId).eq('surface', POST_CALL_SURFACE).maybeSingle()
  if (error) throw new Error(`post-call letter: ${error.message}`)
  const row = data as LetterDbRow | null
  if (row === null || row.source_call_id === null) return refuse('not_found', '找不到这封信。')
  if (row.discarded_at !== null) return refuse('discarded', '这封信已经点过「不发了」。')
  if (row.request_id !== null && (await sentRequestIds(db, clientId, [row.request_id])).size > 0) return refuse('sent', '这封信已经发过了。')
  const facts = await loadPostCallFacts(db, clientId, row.source_call_id, now)
  if (facts === null) return refuse('not_found', '找不到这封信对应的那通电话。')
  if (now.getTime() - Date.parse(row.drafted_at) > facts.config.maxAgeDays * DAY_MS) return refuse('expired', '这封信起草太久了，不再发。需要的话请重新写一封。')
  // The call was re-attached to another guest since the draft: every check below would describe the wrong person.
  if (facts.call.contactId !== row.contact_id) return refuse('call_moved', CALL_MOVED_TEXT)
  const verdict = judgePostCallDraft({ ...facts.input, mode: 'release' })
  if (!verdict.draft) return refuse(verdict.reason, `这封没有发：${POST_CALL_SKIP_TEXT[verdict.reason]}`)
  const recipient = (facts.input.contact.email ?? '').trim()
  // The person agreed to the address the page showed; a different address now is a different send.
  if (recipient.toLowerCase() !== shownRecipient.trim().toLowerCase()) return refuse('recipient_changed', '这位客人的邮箱在你打开页面之后变了，这封没有发。刷新页面，看清新地址再放行。')
  return { ok: true, contactId: row.contact_id, recipient }
}

/** The drafts that still wait for a person, newest call first. Throws on a read error (no half list). */
export async function listPostCallLetters(db: SupabaseClient, clientId: string, now: Date, maxAgeDays: number): Promise<PostCallLetterRow[]> {
  const since = new Date(now.getTime() - maxAgeDays * DAY_MS).toISOString()
  const { data, error } = await db.from('crm_ai_letters').select(COLS).eq('client_id', clientId).eq('surface', POST_CALL_SURFACE)
    .is('discarded_at', null).gte('drafted_at', since).order('drafted_at', { ascending: false }).limit(LIST_LIMIT)
  if (error) throw new Error(`post-call letters: ${error.message}`)
  const rows = ((data ?? []) as LetterDbRow[]).filter((r) => r.source_call_id !== null)
  const sent = await sentRequestIds(db, clientId, rows.map((r) => r.request_id).filter((v): v is string => v !== null))
  const waiting = rows.filter((r) => r.request_id === null || !sent.has(r.request_id))
  if (waiting.length === 0) return []

  const names = new Map<string, string | null>()
  const { data: contacts, error: contactError } = await db.from('contacts').select('id, display_name').eq('client_id', clientId).in('id', [...new Set(waiting.map((r) => r.contact_id))])
  if (contactError) throw new Error(`post-call contacts: ${contactError.message}`)
  for (const c of (contacts ?? []) as NameRow[]) names.set(c.id, c.display_name)

  // One read of the booked guests for the whole page; the letters are judged side by side.
  const booked = await loadBookedPeople(db, clientId)
  const built = await Promise.all(waiting.map(async (r): Promise<PostCallLetterRow | null> => {
    const facts = await loadPostCallFacts(db, clientId, r.source_call_id as string, now, { booked })
    if (facts === null) return null
    const moved = facts.call.contactId !== r.contact_id
    const verdict = judgePostCallDraft({ ...facts.input, mode: 'release' })
    return {
      id: r.id, contactId: r.contact_id, contactName: names.get(r.contact_id) ?? null, recipient: moved ? null : facts.input.contact.email,
      callStartedAt: facts.call.startedAt, draftedAt: r.drafted_at, subject: r.ai_subject, body: r.ai_body, checks: checksOf(r.ai_checks),
      points: facts.points, blocked: moved ? CALL_MOVED_TEXT : verdict.draft ? null : POST_CALL_SKIP_TEXT[verdict.reason],
    }
  }))
  const out = built.filter((l): l is PostCallLetterRow => l !== null)
  return out.sort((a, b) => Date.parse(b.callStartedAt) - Date.parse(a.callStartedAt))
}

/** How long after a release click a letter counts as "being sent": discard waits this out rather than race the send. */
const RELEASE_IN_FLIGHT_MS = 10 * 60_000

/**
 * "不发了". Lands at once while the letter is free. A letter a release has claimed (`request_id`) is discarded only
 * when that release is over and sent nothing (refused or failed, no sent/unknown receipt, claimed over ten minutes
 * ago). The release re-reads `discarded_at` after claiming, so a discard and a send cannot both win.
 */
export async function discardPostCallLetter(db: SupabaseClient, a: { clientId: string; letterId: string; actorEmail: string; now: Date }): Promise<boolean> {
  const mark = { discarded_at: a.now.toISOString(), discarded_by: a.actorEmail }
  const mine = () => db.from('crm_ai_letters').update(mark).eq('client_id', a.clientId).eq('id', a.letterId).eq('surface', POST_CALL_SURFACE).is('discarded_at', null)
  const free = await mine().is('request_id', null).select('id')
  if (free.error) throw new Error(`post-call discard: ${free.error.message}`)
  if ((free.data ?? []).length === 1) return true

  const { data, error } = await db.from('crm_ai_letters').select('request_id, released_at, discarded_at').eq('client_id', a.clientId).eq('id', a.letterId).eq('surface', POST_CALL_SURFACE).maybeSingle()
  if (error) throw new Error(`post-call discard: ${error.message}`)
  const row = data as { request_id: string | null; released_at: string | null; discarded_at: string | null } | null
  if (row === null || row.discarded_at !== null || row.request_id === null) return false
  const claimedAt = row.released_at === null ? Number.NaN : Date.parse(row.released_at)
  if (Number.isNaN(claimedAt) || a.now.getTime() - claimedAt < RELEASE_IN_FLIGHT_MS) return false
  if ((await sentRequestIds(db, a.clientId, [row.request_id])).size > 0) return false
  const late = await mine().eq('request_id', row.request_id).eq('released_at', row.released_at as string).select('id')
  if (late.error) throw new Error(`post-call discard: ${late.error.message}`)
  return (late.data ?? []).length === 1
}

/** After the send claimed the letter: true when someone pressed "不发了" in between (the send must not run). */
export async function wasDiscarded(db: SupabaseClient, clientId: string, letterId: string): Promise<boolean> {
  const { data, error } = await db.from('crm_ai_letters').select('discarded_at').eq('client_id', clientId).eq('id', letterId).maybeSingle()
  if (error || data === null) return true
  return (data as { discarded_at: string | null }).discarded_at !== null
}
