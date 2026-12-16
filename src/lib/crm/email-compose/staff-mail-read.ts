/**
 * The reads of the follow-up writer's staff-mail mode. The rules are in staff-mail-basis.ts; this file is the IO, so
 * the writer itself stays one screen of orchestration and tests can stand in for every read.
 *
 * Fail-closed in the direction that matters: evidence that cannot be read = the ordinary writer when drafting (as
 * before this mode existed) and no release; an AI draft that cannot be read = the released text is judged as the AI's own.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { fetchFullEmailBody } from '@/lib/crm/email-full-body'
import { resolveStaffMailBasis, type BasisTouch, type StaffMailBasis, type StaffMailEvidence } from './staff-mail-basis'

export interface StaffMailDeps {
  /** The whole text of one mail from the mailbox (the sync keeps a preview). Null = could not: the preview is used. */
  fetchMailBody?: (clientId: string, messageId: string) => Promise<string | null>
  /** What the touch list does not show: the CRM's own sends, and the messages of every channel. */
  loadStaffMailEvidence?: (clientId: string, contactId: string) => Promise<StaffMailEvidence | 'read_failed'>
  /** What is on record of an AI draft. Null = not found or unreadable. */
  readAiDraft?: (clientId: string, contactId: string, aiLetterId: string) => Promise<AiDraftOnRecord | null>
}

const MAX_CONVERSATIONS = 50
const MAX_ROWS = 200

export async function loadStaffMailEvidence(clientId: string, contactId: string): Promise<StaffMailEvidence | 'read_failed'> {
  try {
    const convs = await supabaseAdmin.from('conversations').select('id, channel').eq('client_id', clientId).eq('contact_id', contactId).limit(MAX_CONVERSATIONS)
    if (convs.error) return 'read_failed'
    const rows = (convs.data as Array<{ id: string; channel: string | null }> | null) ?? []
    if (rows.length === 0) return { sendTimes: [], messages: [] }
    if (rows.length >= MAX_CONVERSATIONS) return 'read_failed' // more than can be read in one go: not a guess
    const msgs = await supabaseAdmin.from('conversation_messages').select('direction, sent_at').in('conversation_id', rows.map((c) => c.id)).order('sent_at', { ascending: false }).limit(MAX_ROWS)
    if (msgs.error) return 'read_failed'
    const mail = rows.filter((c) => c.channel === 'email').map((c) => c.id)
    let sendTimes: string[] = []
    if (mail.length > 0) {
      const log = await supabaseAdmin.from('conversation_outbound_log').select('created_at').eq('client_id', clientId).in('conversation_id', mail).in('status', ['pending', 'sent']).order('created_at', { ascending: false }).limit(MAX_ROWS)
      if (log.error) return 'read_failed'
      sendTimes = ((log.data as Array<{ created_at: string }> | null) ?? []).map((l) => l.created_at)
    }
    return { sendTimes, messages: (msgs.data as StaffMailEvidence['messages'] | null) ?? [] }
  } catch {
    return 'read_failed'
  }
}

/** What is on record of an AI draft: its text, and whether it was written as the follow-up to a staff mail. */
export interface AiDraftOnRecord { subject: string; body: string; staffMode: boolean }

async function readAiDraft(clientId: string, contactId: string, aiLetterId: string): Promise<AiDraftOnRecord | null> {
  const { data, error } = await supabaseAdmin.from('crm_ai_letters').select('ai_subject, ai_body, ai_checks').eq('id', aiLetterId).eq('client_id', clientId).eq('contact_id', contactId).maybeSingle()
  const row = data as { ai_subject: string; ai_body: string; ai_checks: unknown } | null
  if (error || !row) return null
  const checks = Array.isArray(row.ai_checks) ? (row.ai_checks as Array<{ id?: unknown }>) : []
  return { subject: row.ai_subject, body: row.ai_body, staffMode: checks.some((c) => typeof c?.id === 'string' && c.id.startsWith('staff_mail_')) }
}

const basisOf = (clientId: string, contactId: string, touches: readonly BasisTouch[], now: Date, deps: StaffMailDeps): Promise<StaffMailBasis | null | 'unreadable'> =>
  resolveStaffMailBasis({
    touches,
    now,
    loadEvidence: () => (deps.loadStaffMailEvidence ?? loadStaffMailEvidence)(clientId, contactId),
    readMail: (id) => (deps.fetchMailBody ?? fetchFullEmailBody)(clientId, id),
  })

/** For drafting: the personal staff mail this guest has not answered, or null = the ordinary follow-up (also when the evidence cannot be read). */
export async function staffMailBasisFor(clientId: string, contactId: string, touches: readonly BasisTouch[], now: Date, deps: StaffMailDeps): Promise<StaffMailBasis | null> {
  const basis = await basisOf(clientId, contactId, touches, now, deps)
  return basis === 'unreadable' ? null : basis
}

/**
 * How a text about to be released is judged:
 *   · 'unreadable' — a staff mail may be behind it and the evidence cannot be read: no release on a guess;
 *   · 'staff' — it follows up a staff mail. `unchanged` = it is the AI's own draft as written (spaces aside), so the
 *     draft's rules hold in full; a draft that cannot be read counts as unchanged. `aiText` = what the AI wrote;
 *   · 'none' — an ordinary letter. `stale` = the AI wrote it about a staff mail that no longer stands, and nobody
 *     changed it since.
 */
export type ReleaseJudgement = { kind: 'unreadable' } | { kind: 'none'; stale: boolean } | { kind: 'staff'; basis: StaffMailBasis; unchanged: boolean; aiText: string | null }

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim()

export async function judgeRelease(clientId: string, contactId: string, touches: readonly BasisTouch[], now: Date, text: { subject: string; body: string }, deps: StaffMailDeps & { aiLetterId?: string | null; postCall?: boolean }): Promise<ReleaseJudgement> {
  if (deps.postCall === true) return { kind: 'none', stale: false }
  const basis = await basisOf(clientId, contactId, touches, now, deps)
  if (basis === 'unreadable') return { kind: 'unreadable' }
  const id = deps.aiLetterId ?? null
  const draft = id === null ? null : await (deps.readAiDraft ?? readAiDraft)(clientId, contactId, id).catch(() => null)
  const unchanged = id !== null && (draft === null || (squash(draft.subject) === squash(text.subject) && squash(draft.body) === squash(text.body)))
  if (basis === null) return { kind: 'none', stale: unchanged && draft?.staffMode === true }
  return { kind: 'staff', basis, unchanged, aiText: draft === null ? null : `${draft.subject}\n${draft.body}` }
}
