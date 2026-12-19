/**
 * Messenger webhook echoes (message_echoes / is_echo): replies the Page sent from Business Suite,
 * the mobile app, Meta's AI assistant or an automated reply. Durably store the outbound row on the
 * existing thread so it shows up straight away.
 *
 * It deliberately does NOT write the "we replied on Messenger" CRM touchpoint. An echo cannot tell a
 * staff reply from Meta's AI / auto-replies (no tags, no thread context here), and counting a bot
 * reply as "we contacted them" hides a hot lead from today's call list — the failure
 * `lastHumanOutboundAt` in link-contacts exists to prevent (CTS: 47 of 509 threads). The hourly
 * Graph sync reads the whole thread with tags and writes that touchpoint with the full judgment.
 */

import { supabaseAdmin } from '@/lib/supabase'

interface MessengerEchoEvent {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: Array<{ type?: string; payload?: { url?: string } }> }
}

function echoBody(msg: NonNullable<MessengerEchoEvent['message']>): string {
  if (msg.text) return msg.text
  const first = msg.attachments?.[0]
  if (!first?.type) return '[unsupported message]'
  return `[${first.type} message]`
}

async function findConversation(
  clientId: string,
  psid: string,
): Promise<{ id: string; contactId: string | null } | null> {
  const { data, error } = await supabaseAdmin
    .from('conversations')
    .select('id, contact_id')
    .eq('client_id', clientId)
    .eq('channel', 'messenger')
    .eq('participant_psid', psid)
    .maybeSingle()
  if (error) throw new Error(error.message)
  if (!data?.id) return null
  return { id: data.id as string, contactId: (data.contact_id as string | null) ?? null }
}

/**
 * Store one Page echo to an existing customer thread. Returns null when skipped (not an echo / no thread).
 * Throws on database errors so the webhook can 503 and Meta redelivers.
 */
export async function storeMessengerStaffEcho(
  clientId: string,
  pageId: string,
  event: MessengerEchoEvent,
): Promise<{ conversationId: string; messageId: string; contactId: string | null; sentAt: string } | null> {
  const msg = event.message
  if (!msg?.mid || !msg.is_echo) return null
  const pageSender = event.sender?.id
  const psid = event.recipient?.id
  if (!pageSender || pageSender !== pageId || !psid) return null

  const existing = await findConversation(clientId, psid)
  if (!existing) return null

  const sentAt = event.timestamp ? new Date(event.timestamp).toISOString() : new Date().toISOString()
  const media = msg.attachments?.[0]

  const { error: msgErr } = await supabaseAdmin.from('conversation_messages').upsert(
    {
      conversation_id: existing.id,
      message_id: msg.mid,
      direction: 'outbound',
      sender_id: pageSender,
      body: echoBody(msg),
      ...(media?.type ? { media_type: media.type, media_id: media.payload?.url ?? null } : {}),
      sent_at: sentAt,
    },
    { onConflict: 'conversation_id,message_id', ignoreDuplicates: true },
  )
  if (msgErr) throw new Error(`conversation_messages upsert failed: ${msgErr.message}`)

  const { error: convErr } = await supabaseAdmin
    .from('conversations')
    .update({ last_message_at: sentAt, last_message_from: 'page', updated_at: new Date().toISOString() })
    .eq('id', existing.id)
    .eq('client_id', clientId)
  if (convErr) throw new Error(`conversations update failed: ${convErr.message}`)

  return { conversationId: existing.id, messageId: msg.mid, contactId: existing.contactId, sentAt }
}
