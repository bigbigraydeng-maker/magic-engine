/**
 * 付款邮件识别的读库部分：候选消息、已处理、联系人事实、线程取消字样、查重、被拒记录。
 * 2026-12-01 从 `payment-email-detect-run` 原样搬出（那个文件到了 800 行上限），逻辑没有改。
 */

import type { SupabaseClient } from '@supabase/supabase-js'

/** 人工拒绝过的成交，这么多天内同一联系人再识别出确认信一律转人工，不再自动发。 */
export const REJECTION_COOLDOWN_DAYS = 30

export const CANCEL_WORDS = /\b(refund(?:ed|s)?|cancel(?:l?ed|l?ing|lation)?)\b|取消|退款|退订|退钱|不去了|改期|不想去/i
const ID_CHUNK = 100

export type Channel = 'email' | 'messenger' | 'whatsapp'

export interface Candidate {
  messageId: string
  sentAt: string
  conversationId: string
  contactId: string
  channel: Channel
  body: string | null
  participantPsid: string | null
}

export interface ContactFacts {
  displayName: string | null
  doNotContact: boolean
  emails: string[]
  phone: string | null
  metaLeadId: string | null
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

// ── 读候选 ──────────────────────────────────────────────────────────────────

interface ConvMeta {
  contactId: string
  channel: Channel
  participantPsid: string | null
}

export async function listCandidates(supabase: SupabaseClient, clientId: string, since: Date): Promise<Candidate[]> {
  const { data: convs, error } = await supabase
    .from('conversations')
    .select('id, contact_id, channel, participant_psid')
    .eq('client_id', clientId)
    .in('channel', ['email', 'messenger', 'whatsapp'])
    .not('contact_id', 'is', null)
    .gte('last_message_at', since.toISOString())
  if (error) throw new Error(`读取会话失败：${error.message}`)
  const metaByConv = new Map(
    (convs ?? []).map((c) => [
      c.id as string,
      {
        contactId: c.contact_id as string,
        channel: c.channel as Channel,
        participantPsid: (c.participant_psid as string | null) ?? null,
      } satisfies ConvMeta,
    ]),
  )

  const out: Candidate[] = []
  for (const ids of chunk([...metaByConv.keys()], ID_CHUNK)) {
    const { data: msgs, error: mErr } = await supabase
      .from('conversation_messages')
      .select('conversation_id, message_id, sent_at, body')
      .in('conversation_id', ids)
      .eq('direction', 'outbound')
      .gte('sent_at', since.toISOString())
      .order('sent_at', { ascending: false })
      .limit(1000)
    if (mErr) throw new Error(`读取已发消息失败：${mErr.message}`)
    for (const m of msgs ?? []) {
      const meta = metaByConv.get(m.conversation_id as string) as ConvMeta
      out.push({
        messageId: m.message_id as string,
        sentAt: m.sent_at as string,
        conversationId: m.conversation_id as string,
        contactId: meta.contactId,
        channel: meta.channel,
        body: (m.body as string | null) ?? null,
        participantPsid: meta.participantPsid,
      })
    }
  }
  // 新到旧：就算超过单次上限，被丢下的也是最旧的（它们离 7 天窗口最近、最不值得发）。
  return out.sort((a, b) => (a.sentAt < b.sentAt ? 1 : -1))
}

export async function alreadyProcessed(supabase: SupabaseClient, clientId: string, ids: string[]): Promise<Set<string>> {
  const done = new Set<string>()
  for (const part of chunk(ids, ID_CHUNK)) {
    const { data, error } = await supabase
      .from('me_sale_outcomes')
      .select('source_ref')
      .eq('client_id', clientId)
      .in('source_kind', ['inbox_extract', 'messenger_conversation'])
      .in('source_ref', part)
    if (error) throw new Error(`查询已处理邮件失败：${error.message}`)
    for (const r of data ?? []) done.add(r.source_ref as string)
  }
  return done
}

export async function loadContactFacts(supabase: SupabaseClient, clientId: string, contactId: string): Promise<ContactFacts> {
  const [contact, idents, leadTp] = await Promise.all([
    supabase.from('contacts').select('display_name, do_not_contact').eq('id', contactId).eq('client_id', clientId).maybeSingle(),
    supabase.from('contact_identities').select('kind, value').eq('contact_id', contactId).eq('client_id', clientId),
    supabase
      .from('contact_touchpoints')
      .select('source_ref')
      .eq('contact_id', contactId)
      .eq('client_id', clientId)
      .eq('source', 'meta_lead_form')
      .order('occurred_at', { ascending: false })
      .limit(5),
  ])
  if (contact.error || idents.error || leadTp.error) {
    throw new Error(`读取联系人信息失败：${(contact.error ?? idents.error ?? leadTp.error)?.message}`)
  }
  const rows = (idents.data ?? []) as Array<{ kind: string; value: string }>
  const lead = ((leadTp.data ?? []) as Array<{ source_ref: string | null }>)
    .map((r) => r.source_ref ?? '')
    .find((v) => /^\d{15,17}$/.test(v))
  return {
    displayName: (contact.data?.display_name as string | null) ?? null,
    doNotContact: contact.data?.do_not_contact === true,
    emails: rows.filter((r) => r.kind === 'email').map((r) => r.value.trim().toLowerCase()),
    phone: rows.find((r) => r.kind === 'phone')?.value ?? null,
    metaLeadId: lead ?? null,
  }
}

export async function threadMentionsCancel(supabase: SupabaseClient, conversationId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('conversation_messages')
    .select('body')
    .eq('conversation_id', conversationId)
    .limit(200)
  if (error) throw new Error(`读取线程失败：${error.message}`)
  return (data ?? []).some((m) => CANCEL_WORDS.test((m.body as string | null) ?? ''))
}

export async function hasExistingPurchase(
  supabase: SupabaseClient,
  clientId: string,
  contactId: string,
  metaLeadId: string | null,
): Promise<boolean> {
  const base = () =>
    supabase
      .from('me_sale_outcomes')
      .select('id', { count: 'exact', head: true })
      .eq('client_id', clientId)
      .eq('outcome_kind', 'purchase')
      .neq('review_status', 'rejected')
      .is('redacted_at', null)
  const byContact = await base().eq('contact_id', contactId)
  if (byContact.error) throw new Error(`查重失败：${byContact.error.message}`)
  if ((byContact.count ?? 0) > 0) return true
  if (!metaLeadId) return false
  const byLead = await base().eq('meta_lead_id', metaLeadId)
  if (byLead.error) throw new Error(`查重失败：${byLead.error.message}`)
  return (byLead.count ?? 0) > 0
}

export async function hasRecentRejection(
  supabase: SupabaseClient,
  clientId: string,
  contactId: string,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - REJECTION_COOLDOWN_DAYS * 86_400_000).toISOString()
  const { count, error } = await supabase
    .from('me_sale_outcomes')
    .select('id', { count: 'exact', head: true })
    .eq('client_id', clientId)
    .eq('contact_id', contactId)
    .eq('outcome_kind', 'purchase')
    .eq('review_status', 'rejected')
    .gte('created_at', since)
  if (error) throw new Error(`查询被拒记录失败：${error.message}`)
  return (count ?? 0) > 0
}
