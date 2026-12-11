/**
 * Desk device — read side. Read-only; every number comes from an existing
 * platform reader so the device can never disagree with the dashboard:
 *   leads today      → countMetaLeadFormTouchpointsToday (same as ads health page)
 *   spend today      → readClientPacing (intraday spend samples)
 *   target cost/lead → resolveTargetCplMajor (one target for breaker + cards)
 *   unreplied        → findEmailRepliesDue (email + WhatsApp, first contacts excluded)
 *
 * "Today" and quiet hours use the New Zealand calendar day, the same day the
 * leads counter already uses. A per-client time zone is a follow-up.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { countMetaLeadFormTouchpointsToday } from '@/lib/crm/meta-lead-form-count'
import { findEmailRepliesDue } from '@/lib/crm/email-reply-due'
import { readClientPacing } from '@/lib/ads-strategy/intraday-spend/db'
import { resolveTargetCplMajor } from '@/lib/ads-strategy/client-target-cpl'
import { nzToday } from '@/lib/ads-strategy/promo-window'
import type { DeskInputs, DeskUnreplied } from './state'

/** Unreplied inquiries older than this are not shown on the desk. */
const UNREPLIED_WINDOW_DAYS = 7

export class DeskLoadError extends Error {}

function nzHour(now: Date): number {
  const hour = new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(now)
    .find((p) => p.type === 'hour')?.value
  return Number(hour ?? 0) % 24
}

async function loadClient(sb: SupabaseClient, clientId: string): Promise<{ name: string; leadsConfig: unknown }> {
  const { data, error } = await sb.from('clients').select('name, leads_config').eq('id', clientId).maybeSingle()
  if (error || !data) throw new DeskLoadError('client_unavailable')
  const row = data as { name?: string | null; leads_config?: unknown }
  return { name: row.name ?? '', leadsConfig: row.leads_config }
}

async function loadTargetCpl(sb: SupabaseClient, clientId: string, leadsConfig: unknown): Promise<number | null> {
  const [strategy, plans] = await Promise.all([
    sb.from('ad_strategy_configs').select('target_cost_per_primary').eq('client_id', clientId).maybeSingle(),
    sb.from('marketing_plans').select('plan_data').eq('client_id', clientId).eq('status', 'approved'),
  ])
  if (strategy.error || plans.error) throw new DeskLoadError('target_unavailable')
  return resolveTargetCplMajor({
    strategyMajor: (strategy.data as { target_cost_per_primary?: unknown } | null)?.target_cost_per_primary,
    leadsConfig,
    planRows: (plans.data ?? []) as { plan_data?: unknown }[],
  })
}

async function loadSpend(sb: SupabaseClient, clientId: string, now: Date): Promise<{ spend: number | null; currency: string | null }> {
  const pacing = await readClientPacing(sb, clientId, now)
  if (!pacing) return { spend: null, currency: null }
  const known = pacing.accounts.map((a) => a.spendMajor).filter((v): v is number => typeof v === 'number')
  return { spend: known.length ? known.reduce((s, v) => s + v, 0) : null, currency: pacing.currency }
}

async function loadLatestLead(sb: SupabaseClient, clientId: string): Promise<DeskInputs['latestLead']> {
  const { data, error } = await sb
    .from('contact_touchpoints')
    .select('id, contact_id, occurred_at')
    .eq('client_id', clientId)
    .eq('channel', 'meta_lead_form')
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new DeskLoadError('leads_unavailable')
  if (!data) return null
  const row = data as { id: string; contact_id: string | null; occurred_at: string }
  let name: string | null = null
  if (row.contact_id) {
    const contact = await sb.from('contacts').select('display_name').eq('id', row.contact_id).maybeSingle()
    name = (contact.data as { display_name?: string | null } | null)?.display_name ?? null
  }
  return { id: row.id, name, occurredAt: row.occurred_at }
}

async function loadUnreplied(sb: SupabaseClient, clientId: string, now: Date): Promise<DeskUnreplied[]> {
  const policy = { slaHours: 0, windowDays: UNREPLIED_WINDOW_DAYS, separateFirstContacts: true }
  const [email, whatsapp] = await Promise.all([
    findEmailRepliesDue(sb, [clientId], now, { ...policy, channel: 'email' }),
    findEmailRepliesDue(sb, [clientId], now, { ...policy, channel: 'whatsapp' }),
  ])
  return [...email.items, ...whatsapp.items].map((i) => ({ conversationId: i.conversationId, lastMessageAt: i.lastMessageAt }))
}

export async function loadDeskInputs(sb: SupabaseClient, clientId: string, now: Date): Promise<DeskInputs> {
  const client = await loadClient(sb, clientId)
  const [leads, spend, targetCpl, latestLead, unreplied] = await Promise.all([
    countMetaLeadFormTouchpointsToday(clientId, now),
    loadSpend(sb, clientId, now),
    loadTargetCpl(sb, clientId, client.leadsConfig),
    loadLatestLead(sb, clientId),
    loadUnreplied(sb, clientId, now),
  ])
  if (leads === null) throw new DeskLoadError('leads_unavailable')
  return {
    businessName: client.name,
    currency: spend.currency,
    day: nzToday(now.getTime()),
    localHour: nzHour(now),
    leadsToday: leads,
    spendToday: spend.spend,
    targetCpl,
    latestLead,
    unreplied,
    now,
  }
}
