/**
 * One guest's whole record as text, read now: the same text the daily "who follows up" reader gets
 * (handback-record.ts), for the letter writer. Throws when a table cannot be read: no letter on half a record.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { fetchFullEmailBody } from '@/lib/crm/email-full-body'
import { loadSendTimesFromLog } from '@/lib/crm/followup-progress/letter-list-prod'
import type { HandbackTouch } from './handback'
import { isCutMail, renderRecord, type CallAnalysis, type ChatLine } from './handback-record'

const CHUNK = 100
/** A person is waiting for this letter: a mail not read by then counts as cut, and the text says so. */
const READ_MAILS_MS = 15_000
/** Whole texts are fetched for this many of the latest cut mails; the reader is told about the others. */
export const MAX_FULL_READS = 6

/** Messenger / WhatsApp messages per guest: their touch rows do not keep the text. */
export async function loadChats(sb: SupabaseClient, clientId: string, ids: readonly string[]): Promise<Map<string, ChatLine[]>> {
  const inChunks = async <T>(all: readonly string[], read: (part: string[]) => Promise<T[]>): Promise<T[]> => {
    const out: T[] = []
    for (let i = 0; i < all.length; i += CHUNK) out.push(...await read(all.slice(i, i + CHUNK)))
    return out
  }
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

export async function loadGuestRecord(sb: SupabaseClient, clientId: string, contactId: string, readMail: (clientId: string, messageId: string) => Promise<string | null> = fetchFullEmailBody): Promise<string> {
  const [touches, chats, sends] = await Promise.all([
    fetchAll<HandbackTouch & { source_ref: string | null }>((from, to) =>
      sb.from('contact_touchpoints').select('id, channel, direction, occurred_at, summary, raw, metadata, source, source_ref')
        .eq('client_id', clientId).eq('contact_id', contactId).order('occurred_at', { ascending: true }).order('id', { ascending: true }).range(from, to)),
    loadChats(sb, clientId, [contactId]),
    loadSendTimesFromLog(sb, clientId, [contactId]),
  ])
  const callIds = [...new Set(touches.map((t) => t.metadata?.call_analysis_id).filter((v): v is string => typeof v === 'string' && v !== ''))]
  const analyses = callIds.length === 0 ? [] : await fetchAll<CallAnalysis & { id: string }>((from, to) =>
    sb.from('telephony_call_analyses').select('id, summary, facts, review_status').eq('client_id', clientId).neq('review_status', 'rejected').in('id', callIds).order('id', { ascending: true }).range(from, to))
  const byId = new Map(analyses.map((a) => [a.id, a]))
  const fullText = new Map<string, string>()
  const reads = touches.filter((x) => isCutMail(x) && x.source_ref).slice(-MAX_FULL_READS).map(async (t) => {
    const text = await readMail(clientId, t.source_ref as string).catch(() => null)
    if (text !== null && text.trim() !== '') fullText.set(t.id, text)
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([Promise.all(reads), new Promise<void>((done) => { timer = setTimeout(done, READ_MAILS_MS) })]).finally(() => clearTimeout(timer))
  return renderRecord({
    forLetter: true, touches, fullText, chat: chats.get(contactId) ?? [], crmSendTimes: sends.get(contactId) ?? [],
    calls: new Map(touches.flatMap((t) => { const a = byId.get(String(t.metadata?.call_analysis_id ?? '')); return a ? [[t.id, a] as const] : [] })),
  })
}
