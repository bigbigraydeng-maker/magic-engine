/**
 * Customer reply says "contact me in February" -> snooze that contact until then.
 *
 * Trigger: `conversation/message.received` (same event the governed-reply draft function uses).
 * Channel today: email only; `SUPPORTED_CHANNELS` is the single place to add messenger/whatsapp.
 *
 * Steps (business-readable ids):
 *   check-switch            -> leads_config.crm_reply_recontact.enabled, default OFF
 *   load-customer-message   -> the stored inbound text (verified to belong to this client)
 *   check-contact-eligible  -> not do-not-contact, not booked/paid/after-sale stage
 *   read-customer-date      -> Haiku finds the customer's own words (model never sets the date)
 *   snooze-contact          -> apply-snooze (touchpoint FIRST, then snooze_until), guarded again
 *
 * Receipt (machine readable): the function's return value (Inngest run output) for every decision,
 * including skips, and `metadata.reply_recontact` on the touchpoint when a snooze is written.
 * No new table (a table needs a migration the PM merges by hand).
 *
 * Idempotency: Inngest `idempotency` on client+message, plus the touchpoint `source_ref`
 * `reply-recontact:<client>:<message>`. Nothing here sends anything to the customer.
 */

import { inngest, CLOUD_FN_PREFIX } from '../client'
import {
  CONVERSATION_MESSAGE_RECEIVED_EVENT,
  ConversationMessageReceivedSchema,
} from '@/lib/conversations/events'
import { supabaseAdmin } from '@/lib/supabase'
import { applySnooze, formatSnoozeDate, type SnoozeContactRow } from '@/lib/crm/apply-snooze'
import { stageSuppressesWorklist, isMarketingAction } from '@/lib/crm/pipeline'
import {
  buildStaffNote,
  decideReplyRecontact,
  looksTruncated,
  prefilterReply,
  readReplyRecontactConfig,
  stripQuotedHistory,
  type ReplyRecontactConfig,
  type ReplyRecontactDecision,
} from '@/lib/crm/reply-recontact'
import { extractReplyRecontact, REPLY_RECONTACT_MODEL, type ExtractOutcome } from '@/lib/crm/reply-recontact-extract'

/** Add 'messenger' / 'whatsapp' here once their text is verified to arrive the same way. */
const SUPPORTED_CHANNELS: ReadonlySet<string> = new Set(['email'])

export type ReplyRecontactOutcome = 'snoozed' | 'skipped' | 'error'

export interface ReplyRecontactReceipt {
  readonly outcome: ReplyRecontactOutcome
  readonly reason: string | null
  readonly client_id: string | null
  readonly contact_id: string | null
  readonly message_id: string | null
  readonly channel: string | null
  readonly kind: 'recontact' | 'travel_window' | null
  readonly quote: string | null
  readonly snooze_until: string | null
}

export interface ContactEligibility {
  /** Null = eligible, else the reason. */
  readonly blockedReason: string | null
  readonly snoozeUntil: string | null
  /** Stage keys that suppress the worklist for this client (booked / paid / after-sale ...). */
  readonly blockedStages: readonly string[]
}

export interface ReplyRecontactDeps {
  loadConfig: (clientId: string) => Promise<ReplyRecontactConfig>
  loadMessageBody: (clientId: string, conversationId: string, messageId: string) => Promise<string | null>
  loadEligibility: (clientId: string, contactId: string) => Promise<ContactEligibility>
  extract: (cleanedBody: string, now: Date) => Promise<ExtractOutcome>
  snooze: typeof applySnooze
  now: () => Date
}

export function guardAgainstFreshRow(
  existing: SnoozeContactRow,
  untilIso: string,
  blockedStages: readonly string[],
): string | null {
  if (existing.do_not_contact) return 'do_not_contact'
  if (existing.stage && blockedStages.includes(existing.stage)) return 'stage_suppressed'
  if (existing.snooze_until && new Date(existing.snooze_until).getTime() >= new Date(untilIso).getTime()) {
    return 'existing_snooze_is_later_or_equal'
  }
  return null
}

export async function loadReplyRecontactConfig(clientId: string): Promise<ReplyRecontactConfig> {
  const { data, error } = await supabaseAdmin.from('clients').select('leads_config').eq('id', clientId).maybeSingle()
  // Unreadable = off (fail closed).
  if (error || !data) return readReplyRecontactConfig(null)
  return readReplyRecontactConfig((data as { leads_config?: unknown }).leads_config)
}

export async function loadInboundMessageBody(
  clientId: string,
  conversationId: string,
  messageId: string,
): Promise<string | null> {
  // IDOR gate first: the conversation must belong to the client in the event.
  const { data: convo } = await supabaseAdmin
    .from('conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (!convo) return null
  const { data } = await supabaseAdmin
    .from('conversation_messages')
    .select('body')
    .eq('conversation_id', conversationId)
    .eq('message_id', messageId)
    .eq('direction', 'inbound')
    .maybeSingle()
  return (data as { body: string | null } | null)?.body ?? null
}

export async function loadContactEligibility(clientId: string, contactId: string): Promise<ContactEligibility> {
  const [contactRes, stagesRes] = await Promise.all([
    supabaseAdmin
      .from('contacts')
      .select('id, do_not_contact, stage, snooze_until')
      .eq('id', contactId)
      .eq('client_id', clientId)
      .maybeSingle(),
    supabaseAdmin
      .from('client_pipeline_stages')
      .select('stage_key, marketing_action, is_terminal')
      .eq('client_id', clientId),
  ])
  const blockedStages = ((stagesRes.data ?? []) as Array<{ stage_key: string; marketing_action: string; is_terminal: boolean }>)
    .filter((s) =>
      // Unknown action values count as "stop marketing", same rule as the today list.
      stageSuppressesWorklist(isMarketingAction(s.marketing_action) ? s.marketing_action : 'suppress', s.is_terminal),
    )
    .map((s) => s.stage_key)
  if (contactRes.error || !contactRes.data) {
    return { blockedReason: 'contact_not_found', snoozeUntil: null, blockedStages }
  }
  if (stagesRes.error) return { blockedReason: 'stages_unreadable', snoozeUntil: null, blockedStages }
  const c = contactRes.data as { do_not_contact: boolean | null; stage: string | null; snooze_until: string | null }
  let blockedReason: string | null = null
  if (c.do_not_contact) blockedReason = 'do_not_contact'
  else if (c.stage && blockedStages.includes(c.stage)) blockedReason = 'stage_suppressed'
  return { blockedReason, snoozeUntil: c.snooze_until, blockedStages }
}

const empty = { kind: null, quote: null, snooze_until: null } as const

export function createConversationReplyRecontactFunction(deps: ReplyRecontactDeps) {
  return inngest.createFunction(
    {
      id: `${CLOUD_FN_PREFIX}conversation-reply-recontact`,
      name: 'CRM — snooze contact when the customer defers contact to a stated month',
      // Model calls are not retried by this config (the extract step never throws); this covers DB blips.
      retries: 2,
      concurrency: { limit: 1, key: 'event.data.contact_id' },
      idempotency: 'event.data.client_id + ":" + event.data.message_id',
    },
    { event: CONVERSATION_MESSAGE_RECEIVED_EVENT },
    async ({ event, step }): Promise<ReplyRecontactReceipt> => {
      const parsed = ConversationMessageReceivedSchema.safeParse(event.data)
      if (!parsed.success) {
        return { outcome: 'skipped', reason: 'invalid_payload', client_id: null, contact_id: null, message_id: null, channel: null, ...empty }
      }
      const { client_id, conversation_id, message_id, channel, direction, contact_id } = parsed.data
      const base = { client_id, contact_id, message_id, channel } as const
      const skipped = (reason: string): ReplyRecontactReceipt => ({ outcome: 'skipped', reason, ...base, ...empty })

      if (direction !== 'inbound') return skipped('not_inbound')
      if (!SUPPORTED_CHANNELS.has(channel)) return skipped(`unsupported_channel:${channel}`)
      if (!contact_id) return skipped('no_contact_on_message')

      const config = await step.run('check-switch', () => deps.loadConfig(client_id))
      if (!config.enabled) return skipped('switch_off')

      const body = await step.run('load-customer-message', () => deps.loadMessageBody(client_id, conversation_id, message_id))
      if (!body) return skipped('message_not_found')
      const cleaned = stripQuotedHistory(body)
      if (looksTruncated(body, cleaned)) return skipped('preview_truncated')
      const pre = prefilterReply(cleaned)
      if (pre) return skipped(pre)

      const eligibility = await step.run('check-contact-eligible', () => deps.loadEligibility(client_id, contact_id))
      if (eligibility.blockedReason) return skipped(eligibility.blockedReason)

      // Never throws, so Inngest cannot retry (and re-bill) the model call.
      const extraction = await step.run('read-customer-date', () => deps.extract(cleaned, deps.now()))
      if (!extraction.ok) return { outcome: 'error', reason: extraction.error, ...base, ...empty }

      const decision = decideReplyRecontact({
        cleanedBody: cleaned,
        rawBody: body,
        extraction: extraction.extraction,
        config,
        now: deps.now(),
        existingSnoozeUntil: eligibility.snoozeUntil,
      })
      if (decision.action === 'skip') {
        return { ...skipped(decision.reason), kind: null, quote: extraction.extraction.quote || null }
      }

      return step.run('snooze-contact', () => writeSnooze(deps, { client_id, contact_id, message_id, channel, conversation_id }, decision, eligibility, config))
    },
  )
}

async function writeSnooze(
  deps: ReplyRecontactDeps,
  ids: { client_id: string; contact_id: string; message_id: string; channel: string; conversation_id: string },
  decision: ReplyRecontactDecision,
  eligibility: ContactEligibility,
  config: ReplyRecontactConfig,
): Promise<ReplyRecontactReceipt> {
  const receipt = {
    client_id: ids.client_id,
    contact_id: ids.contact_id,
    message_id: ids.message_id,
    channel: ids.channel,
    kind: decision.kind,
    quote: decision.quote,
    snooze_until: decision.until,
  } as const
  const result = await deps.snooze({
    clientId: ids.client_id,
    contactId: ids.contact_id,
    until: decision.until,
    clientRef: `reply-recontact:${ids.client_id}:${ids.message_id}`,
    loggedByEmail: null,
    note: buildStaffNote(decision, formatSnoozeDate(decision.until)),
    summary: `客人回信自动推迟到 ${formatSnoozeDate(decision.until)}`,
    extraMetadata: {
      // Not a human action: must never count as "we contacted the customer".
      automated: true,
      logged_by_system: 'reply-recontact',
      reply_recontact: {
        decision: 'snooze',
        reason: decision.kind,
        conversation_id: ids.conversation_id,
        message_id: ids.message_id,
        quote: decision.quote,
        target_month: decision.targetMonth,
        target_year: decision.targetYear,
        travel_start: decision.travelStart,
        lead_months: decision.leadMonths,
        snooze_until: decision.until,
        time_zone: config.timeZone,
        model: REPLY_RECONTACT_MODEL,
      },
    },
    guard: (existing) => guardAgainstFreshRow(existing, decision.until, eligibility.blockedStages),
  })
  if (result.ok) return { outcome: 'snoozed', reason: decision.kind, ...receipt }
  if (result.status === 409) return { outcome: 'skipped', reason: result.error, ...receipt, snooze_until: null }
  // 404/500: throw so Inngest retries the DB write (touchpoint is idempotent by source_ref).
  throw new Error(`[reply-recontact] snooze write failed status=${result.status} message=${ids.message_id}`)
}

export const conversationReplyRecontact = createConversationReplyRecontactFunction({
  loadConfig: loadReplyRecontactConfig,
  loadMessageBody: loadInboundMessageBody,
  loadEligibility: loadContactEligibility,
  extract: (body, now) => extractReplyRecontact(body, now),
  snooze: applySnooze,
  now: () => new Date(),
})
