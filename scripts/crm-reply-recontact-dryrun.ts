/**
 * READ-ONLY dry run of the reply-recontact flow over real inbound emails. Writes nothing.
 *
 *   npx tsx --env-file=<path to .env.local> scripts/crm-reply-recontact-dryrun.ts [clientId] [days]
 *
 * Reads conversation_messages / contacts / client_pipeline_stages, runs the real Haiku quote finder
 * on messages that pass the cheap prefilter, then the deterministic decision. The per-client switch
 * is forced ON in memory for the dry run (the real leads_config is only read and reported).
 * Output uses contact id prefixes only; no guest names.
 */

import { supabaseAdmin } from '@/lib/supabase'
import {
  decideReplyRecontact,
  looksTruncated,
  prefilterReply,
  readReplyRecontactConfig,
  stripQuotedHistory,
  type ReplyRecontactConfig,
} from '@/lib/crm/reply-recontact'
import { extractReplyRecontact } from '@/lib/crm/reply-recontact-extract'
import { loadContactEligibility } from '@/lib/inngest/functions/conversation-reply-recontact'

const CLIENT_ID = process.argv[2] ?? 'c0000000-0000-0000-0000-000000000000'
const DAYS = Number(process.argv[3] ?? 30)
const CTS_LEAD_MONTHS = 7

interface Conv {
  contact_id: string | null
  client_id: string
  channel: string
}
interface Row {
  message_id: string
  body: string | null
  sent_at: string
  /** PostgREST types a joined row as an array even for a many-to-one link; handle both shapes. */
  conversations: Conv | Conv[] | null
}

function contactOf(r: Row): string | null {
  const c = Array.isArray(r.conversations) ? r.conversations[0] : r.conversations
  return c?.contact_id ?? null
}

async function loadRows(since: string): Promise<Row[]> {
  const rows: Row[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from('conversation_messages')
      .select('message_id, body, sent_at, conversations!inner(contact_id, client_id, channel)')
      .eq('direction', 'inbound')
      .eq('conversations.client_id', CLIENT_ID)
      .eq('conversations.channel', 'email')
      .gte('sent_at', since)
      .order('sent_at', { ascending: true })
      .range(from, from + 999)
    if (error) throw new Error(error.message)
    const page: Row[] = data ?? []
    rows.push(...page)
    if (page.length < 1000) break
  }
  return rows
}

async function main(): Promise<void> {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString()
  const { data: cfgRow } = await supabaseAdmin.from('clients').select('leads_config').eq('id', CLIENT_ID).maybeSingle()
  const real = readReplyRecontactConfig(cfgRow?.leads_config)
  console.log(`real switch currently: ${real.enabled ? 'ON' : 'OFF'} (dry run forces ON, lead ${CTS_LEAD_MONTHS} months)`)
  const config: ReplyRecontactConfig = { enabled: true, leadMonths: CTS_LEAD_MONTHS, timeZone: 'Pacific/Auckland' }

  const rows = await loadRows(since)
  const skipCounts = new Map<string, number>()
  const wouldSnooze: string[] = []
  const skipSamples: string[] = []
  const bump = (reason: string): void => void skipCounts.set(reason, (skipCounts.get(reason) ?? 0) + 1)
  let modelCalls = 0
  const now = new Date()
  const eligibilityCache = new Map<string, Awaited<ReturnType<typeof loadContactEligibility>>>()

  for (const r of rows) {
    const contactId = contactOf(r)
    const tag = `${(contactId ?? 'no-contact').slice(0, 8)}@${r.sent_at.slice(0, 10)}`
    if (!contactId) { bump('no_contact_on_message'); continue }
    const cleaned = stripQuotedHistory(r.body ?? '')
    if (looksTruncated(r.body ?? '', cleaned)) { bump('preview_truncated'); continue }
    const pre = prefilterReply(cleaned)
    if (pre) { bump(pre); continue }

    let elig = eligibilityCache.get(contactId)
    if (!elig) {
      elig = await loadContactEligibility(CLIENT_ID, contactId)
      eligibilityCache.set(contactId, elig)
    }
    if (elig.blockedReason) { bump(elig.blockedReason); continue }

    modelCalls += 1
    const ex = await extractReplyRecontact(cleaned, now)
    if (!ex.ok) { bump(`model_error:${ex.error.split(':')[0]}`); skipSamples.push(`${tag} model error ${ex.error}`); continue }
    const d = decideReplyRecontact({
      cleanedBody: cleaned,
      rawBody: r.body ?? '',
      extraction: ex.extraction,
      config,
      now,
      existingSnoozeUntil: elig.snoozeUntil,
    })
    if (d.action === 'snooze') {
      wouldSnooze.push(`${tag} [${d.kind}] "${d.quote}" -> ${d.until} (target ${d.targetYear}-${d.targetMonth}${d.leadMonths ? `, lead ${d.leadMonths}m` : ''})`)
    } else {
      bump(d.reason)
      if (ex.extraction.kind !== 'none') skipSamples.push(`${tag} model said ${ex.extraction.kind} "${ex.extraction.quote}" -> skipped: ${d.reason}`)
    }
  }

  console.log(`\nwindow: last ${DAYS} days, client ${CLIENT_ID.slice(0, 8)}`)
  console.log(`inbound email messages: ${rows.length}`)
  console.log(`model calls (passed prefilter + eligibility): ${modelCalls}`)
  console.log(`would snooze: ${wouldSnooze.length}`)
  for (const line of wouldSnooze) console.log(`  SNOOZE ${line}`)
  console.log('skip reasons:')
  for (const [k, v] of [...skipCounts.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(4)}  ${k}`)
  console.log('model-flagged but rejected by the deterministic check:')
  for (const line of skipSamples.slice(0, 30)) console.log(`  ${line}`)
}

main().catch((err) => {
  console.error('dry run failed:', err instanceof Error ? err.message : err)
  process.exit(1)
})
