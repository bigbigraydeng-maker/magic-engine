import type { SupabaseClient } from '@supabase/supabase-js'
import { bareAddress, isInternalEmail } from '@/lib/ads-strategy/portfolio/diagnostics/internal-email'
import {
  buildEarlyWarningText,
  type EarlyWarningChannels,
  type EarlyWarningEmailFacts,
  type EarlyWarningChannelResult,
} from './notify-email'
import { loadChatIdsForClientRecipients } from './fde-telegram-persist'
import type { EarlyWarningTelegramStatus } from './notify-telegram'

/** ME's own operators. They get every enabled client's alert, so a client with no FDE is not silent. */
const OPS_CHAT_IDS_ENV = 'ADS_ALERT_OPS_CHAT_IDS'

export interface FdePortalRecipient {
  portalUserId: string
  email: string
}

export interface EarlyWarningRecipients {
  fde: FdePortalRecipient[]
  opsChatIds: string[]
}

export async function loadEarlyWarningRecipients(sb: SupabaseClient, clientId: string): Promise<EarlyWarningRecipients> {
  return { fde: await listFdePortalRecipients(sb, clientId), opsChatIds: readOpsChatIds() }
}

export function readOpsChatIds(raw = process.env[OPS_CHAT_IDS_ENV]): string[] {
  const ids = (raw ?? '').split(',').map((id) => id.trim()).filter((id) => /^-?\d+$/.test(id))
  return Array.from(new Set(ids))
}

async function listFdePortalRecipients(sb: SupabaseClient, clientId: string): Promise<FdePortalRecipient[]> {
  const { data, error } = await sb
    .from('client_portal_users')
    .select('id, email, access_type')
    .eq('client_id', clientId)
    .in('access_type', ['fde', 'both'])
  // An unread list is not an empty list: fail the round so it shows, instead of 'nobody to tell'.
  if (error) throw new Error(error.message)
  const out: FdePortalRecipient[] = []
  const seen = new Set<string>()
  for (const row of (data ?? []) as Array<{ id?: string; email?: string | null }>) {
    if (typeof row.id !== 'string') continue
    const email = typeof row.email === 'string' ? bareAddress(row.email.trim()) : ''
    if (!email || !isInternalEmail(email) || seen.has(row.id)) continue
    seen.add(row.id)
    out.push({ portalUserId: row.id, email })
  }
  return out
}

export interface EarlyWarningDelivery {
  email: EarlyWarningChannelResult | 'skipped'
  telegram: EarlyWarningTelegramStatus | 'skipped'
  /** At least one channel reached someone. Only then is the alert remembered as sent. */
  delivered: boolean
}

export async function deliverEarlyWarning(
  sb: SupabaseClient,
  channels: EarlyWarningChannels,
  recipients: EarlyWarningRecipients,
  facts: EarlyWarningEmailFacts,
): Promise<EarlyWarningDelivery> {
  const email = recipients.fde.length > 0
    ? await channels.email(recipients.fde.map((r) => r.email), facts).catch(() => 'send_failed' as const)
    : 'skipped'
  const telegram = await sendTelegram(sb, channels, recipients, facts)
  return { email, telegram, delivered: email === 'sent' || telegram === 'sent' || telegram === 'partial_sent' }
}

async function sendTelegram(
  sb: SupabaseClient,
  channels: EarlyWarningChannels,
  recipients: EarlyWarningRecipients,
  facts: EarlyWarningEmailFacts,
): Promise<EarlyWarningTelegramStatus | 'skipped'> {
  if (!channels.telegram) return 'skipped'
  try {
    const bound = recipients.fde.length > 0
      ? await loadChatIdsForClientRecipients(sb, facts.clientId, recipients.fde.map((r) => r.portalUserId))
      : []
    const chatIds = Array.from(new Set([...recipients.opsChatIds, ...bound]))
    if (chatIds.length === 0) return 'no_chat_ids'
    return await channels.telegram(chatIds, buildEarlyWarningText(facts))
  } catch {
    return 'send_failed'
  }
}
