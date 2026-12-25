/** Reads what conversation-pause.ts judges on, client by client. The rule itself is there. */

import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchAll } from '@/lib/supabase-paginate'
import { partitionExternalDataPull } from '@/lib/clients/external-data-pull-allowlist'
import { contactKindOf, readDomainRules } from '@/lib/crm/contact-kind'
import { readAudienceId } from './audience-config'
import { listAudienceMembers } from './audience-members'
import { blockedByRecord, readPauseSettings, runPause, type PauseContact, type PauseReceipt, type PauseTouch } from './conversation-pause'

const CHANNELS = ['email', 'whatsapp', 'messenger', 'phone']

export interface PauseRunReceipt {
  no_publish: true
  checked_at: string
  clients: Array<{ client_id: string; result: PauseReceipt | null; error: string | null }>
}

interface ContactRow { id: string; primary_email: string | null; do_not_contact: boolean | null; snooze_until: string | null }
interface TouchRow extends PauseTouch { contact_id: string }

export async function loadPauseContacts(sb: SupabaseClient, clientId: string, leadsConfig: unknown): Promise<PauseContact[]> {
  const [contacts, touches, identities, bookings] = await Promise.all([
    fetchAll<ContactRow>((from, to) =>
      sb.from('contacts').select('id, primary_email, do_not_contact, snooze_until').eq('client_id', clientId)
        .order('id', { ascending: true }).range(from, to)),
    // Newsletter opens and sends are most of the table and never count: not even read.
    fetchAll<TouchRow>((from, to) =>
      sb.from('contact_touchpoints').select('contact_id, channel, direction, occurred_at, source, raw, metadata').eq('client_id', clientId)
        .in('channel', CHANNELS).or('source.is.null,source.neq.mailchimp').order('id', { ascending: true }).range(from, to)),
    fetchAll<{ contact_id: string; value: string | null }>((from, to) =>
      sb.from('contact_identities').select('contact_id, value').eq('client_id', clientId).eq('kind', 'email')
        .order('id', { ascending: true }).range(from, to)),
    fetchAll<{ contact_id: string | null }>((from, to) =>
      sb.from('crm_bookings').select('contact_id').eq('client_id', clientId).eq('status', 'active')
        .order('id', { ascending: true }).range(from, to)),
  ])
  const touchesOf = new Map<string, TouchRow[]>()
  for (const t of touches) {
    const list = touchesOf.get(t.contact_id)
    if (list) list.push(t)
    else touchesOf.set(t.contact_id, [t])
  }
  const emailsOf = new Map<string, string[]>()
  for (const i of identities) if (i.value) emailsOf.set(i.contact_id, [...(emailsOf.get(i.contact_id) ?? []), i.value])
  const booked = new Set(bookings.map((b) => b.contact_id))
  const rules = readDomainRules(leadsConfig)
  return contacts.map((c) => {
    const own = touchesOf.get(c.id) ?? []
    const emails = [...(c.primary_email ? [c.primary_email] : []), ...(emailsOf.get(c.id) ?? [])]
    return {
      contactId: c.id,
      emails,
      staff: contactKindOf(emails, rules) === 'staff',
      doNotContact: blockedByRecord(c.do_not_contact === true, own),
      booked: booked.has(c.id),
      snoozeUntil: c.snooze_until,
      touches: own,
    }
  })
}

export async function runPauseForClients(
  sb: SupabaseClient,
  opts: { apiKey: string; forceDryRun: boolean; now: Date },
): Promise<PauseRunReceipt> {
  const { data, error } = await sb.from('clients').select('id, leads_config')
  if (error) throw new Error(error.message)
  const roster = partitionExternalDataPull((data ?? []) as Array<{ id: string; leads_config: unknown }>, (c) => c.id)
  const receipt: PauseRunReceipt = { no_publish: true, checked_at: opts.now.toISOString(), clients: [] }
  for (const client of roster.kept) {
    const settings = readPauseSettings(client.leads_config)
    if (settings === null) continue
    try {
      const audience = await readAudienceId(client.id)
      if (!audience.ok) throw new Error(`读 audience id 失败: ${audience.message}`)
      if (audience.audienceId === '') throw new Error('开了开关，但没有配 Mailchimp 名单')
      const mc = { apiKey: opts.apiKey, audienceId: audience.audienceId }
      const [contacts, members] = await Promise.all([loadPauseContacts(sb, client.id, client.leads_config), listAudienceMembers(mc)])
      const result = await runPause(contacts, members, settings, mc, { now: opts.now, dryRun: opts.forceDryRun || settings.mode !== 'live' })
      receipt.clients.push({ client_id: client.id, result, error: null })
    } catch (err) {
      receipt.clients.push({ client_id: client.id, result: null, error: err instanceof Error ? err.message : String(err) })
    }
  }
  return receipt
}
