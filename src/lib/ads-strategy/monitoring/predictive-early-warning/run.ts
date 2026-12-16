import type { SupabaseClient } from '@supabase/supabase-js'
import { loadClientCapFacts } from '@/lib/ads-strategy/circuit-cap-facts'
import { resolveTargetCplMajor } from '@/lib/ads-strategy/client-target-cpl'
import { loadOutcomeConfig } from '@/lib/ads-strategy/portfolio/outcome-config'
import type { CostMetric } from '@/lib/ads-strategy/portfolio/goal-context'
import type { OutcomeStep } from '@/lib/ads-strategy/portfolio/outcome-ladder'
import { readClientPacing } from '@/lib/ads-strategy/intraday-spend/db'
import { localMinuteOfDay, shiftDay } from '@/lib/ads-strategy/intraday-spend/sample'
import type { IntradayAdsetSnap } from '@/lib/ads-strategy/intraday-spend/run'
import type { PacingPayload } from '@/lib/ads-strategy/intraday-spend/view'
import { evaluateDailySpendOverCapNotice } from '@/lib/ads-strategy/monitoring/spend-cap-notice'
import { averageBaselineCpr, evaluateEntityEarlyWarning, isOverPct, type EntityDayTotals } from './compare'
import { defaultEarlyWarningChannels, headline, type EarlyWarningChannels, type EarlyWarningEmailFacts } from './notify-email'
import { deliverEarlyWarning, loadEarlyWarningRecipients, type EarlyWarningRecipients } from './fde-outreach'
import { dayMessages, emptyDay, loadEarlyWarningState, pruneState, type DayState, type EarlyWarningState } from './state'
import { runStopChecks, type StopCheckSender } from './stop-checks'
import {
  parsePredictiveEarlyWarningConfig,
  predictiveEarlyWarningEnabled,
  type PredictiveEarlyWarningConfig,
} from './switch'

/** Account-local hours. Outside them nothing is sent; the next round inside them still sees the problem. */
const SEND_FROM_HOUR = 8
const SEND_UNTIL_HOUR = 22
const UNDER_DELIVERY_FROM_HOUR = 12
/** Meta fills yesterday's numbers in overnight; the daily pull-back runs before this. */
const YESTERDAY_FROM_HOUR = 9
const UNDER_DELIVERY_PCT = 50
const ROUND_FAILED = 'round_failed'

export interface PredictiveEarlyWarningReceipt {
  clients: number
  alerts: number
  undelivered: number
  clientErrors: number
  quiet: number
  state: EarlyWarningState
}

interface ClientRound {
  sb: SupabaseClient
  channels: EarlyWarningChannels
  clientId: string
  name: string
  accountDay: string
  hour: number
  currency: string
  cfg: PredictiveEarlyWarningConfig
  leadsConfig: unknown
  metric: CostMetric | null
  snaps: readonly IntradayAdsetSnap[]
  pacing: PacingPayload | null
  recipients: EarlyWarningRecipients
  day: DayState
  receipt: PredictiveEarlyWarningReceipt
}

export async function runPredictiveEarlyWarning(
  sb: SupabaseClient,
  now: Date,
  snaps: readonly IntradayAdsetSnap[],
  channels: EarlyWarningChannels = defaultEarlyWarningChannels(),
): Promise<PredictiveEarlyWarningReceipt> {
  const receipt: PredictiveEarlyWarningReceipt = {
    clients: 0, alerts: 0, undelivered: 0, clientErrors: 0, quiet: 0, state: {},
  }
  const groups = new Map<string, IntradayAdsetSnap[]>()
  // Accounts in other timezones can be on another date; each date is judged on its own.
  for (const s of snaps) {
    const key = `${s.clientId}|${s.accountDay}`
    groups.set(key, [...(groups.get(key) ?? []), s])
  }

  // Unreadable state fails the whole cron run on purpose: that shows up in cron health, a silent skip would not.
  const state = await loadEarlyWarningState(sb)
  for (const clientSnaps of groups.values()) {
    const { clientId } = clientSnaps[0]
    try {
      await runClient(sb, now, clientId, clientSnaps, channels, state, receipt)
    } catch (err) {
      receipt.clientErrors += 1
      console.error('[early-warning] client round failed', clientId, err instanceof Error ? err.message : err)
      dayOf(state, clientId, clientSnaps[0].accountDay).lines[ROUND_FAILED] = '广告预警这一轮没跑完，可能漏报'
    }
  }
  // Stopped ads leave no live sample, so these run for every switched-on client, not only the groups above.
  try {
    await runStopChecks({
      sb, now, channels, state, receipt,
      isSendHour: (hour) => hour >= SEND_FROM_HOUR && hour < SEND_UNTIL_HOUR,
      send: (target, key, facts) => send(target, key, 0, facts),
    })
  } catch (err) {
    receipt.clientErrors += 1
    console.error('[early-warning] stop checks could not list clients', err instanceof Error ? err.message : err)
  }
  receipt.state = pruneState(state, now.toISOString().slice(0, 10))
  return receipt
}

async function runClient(
  sb: SupabaseClient,
  now: Date,
  clientId: string,
  snaps: readonly IntradayAdsetSnap[],
  channels: EarlyWarningChannels,
  state: EarlyWarningState,
  receipt: PredictiveEarlyWarningReceipt,
): Promise<void> {
  const { data, error } = await sb.from('clients').select('name, leads_config').eq('id', clientId).maybeSingle()
  if (error) throw new Error(error.message)
  const row = data as { name?: string | null; leads_config?: unknown } | null
  if (!row || !predictiveEarlyWarningEnabled(row.leads_config)) return
  receipt.clients += 1

  const accountDay = snaps[0].accountDay
  const pacing = await readClientPacing(sb, clientId, now).catch(() => null)
  const timezone = pacing?.accounts.find((a) => a.accountDay === accountDay)?.timezone ?? null
  const minute = timezone ? localMinuteOfDay(timezone, now) : null
  // No timezone = we cannot tell day from night; do not send, and say so in the receipt.
  if (minute === null) throw new Error('timezone unknown')
  const hour = Math.floor(minute / 60)
  delete state[clientId]?.[accountDay]?.lines[ROUND_FAILED]
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) {
    receipt.quiet += 1
    return
  }

  const outcome = await loadOutcomeConfig(clientId)
  const day = dayOf(state, clientId, accountDay)
  const recipients = await loadEarlyWarningRecipients(sb, clientId)
  day.skipNote = recipients.fde.length === 0 && recipients.opsChatIds.length === 0 ? '广告预警没有收件人，没推送' : null
  const round: ClientRound = {
    sb, channels, clientId, accountDay, hour, snaps, pacing, recipients, day, receipt,
    name: row.name ?? clientId,
    currency: snaps[0].currency ?? '',
    cfg: parsePredictiveEarlyWarningConfig(row.leads_config),
    leadsConfig: row.leads_config,
    metric: metricOf(outcome.config.leading, outcome.config.primary),
  }
  await checkToday(round)
  await checkYesterday(round)
  await checkUnderDelivery(round)
  await checkCap(round)
}

function dayOf(state: EarlyWarningState, clientId: string, accountDay: string): DayState {
  return ((state[clientId] ??= {})[accountDay] ??= emptyDay())
}

async function checkToday(r: ClientRound): Promise<void> {
  if (!r.metric) return
  for (const snap of r.snaps) {
    const own = await loadDays(r, 'adset', snap.adsetId)
    const useOwn = !snap.campaignId || averageBaselineCpr(own.days).usedDays >= r.cfg.baselineDays
    const level = useOwn ? 'adset' : 'campaign'
    const entityId = useOwn ? snap.adsetId : (snap.campaignId as string)
    const base = useOwn ? own : await loadDays(r, 'campaign', entityId)
    const key = `today:${snap.adsetId}`
    const resultCount = count(r.metric, snap.leads, snap.messaging)
    const verdict = evaluateEntityEarlyWarning({
      today: { spendMajor: snap.spendMajor, resultCount },
      baselineDays: base.days,
      minSpendMajor: r.cfg.minSpendMajor,
      overPct: r.cfg.overPct,
      prior: r.day.receipts[key] ?? null,
    })
    if (!verdict.alert) continue
    await send(r, key, verdict.cost, {
      ...common(r),
      kind: 'cpl_spike',
      level, entityId,
      entityName: own.name ?? base.name,
      metric: r.metric,
      spendMajor: snap.spendMajor,
      resultCount,
      todayCprMajor: verdict.todayCprMajor,
      baselineCprMajor: verdict.baselineCprMajor,
      baselineDays: averageBaselineCpr(base.days).usedDays,
    })
  }
}

async function checkYesterday(r: ClientRound): Promise<void> {
  if (!r.metric || r.hour < YESTERDAY_FROM_HOUR || r.day.receipts.yesterday) return
  const targetMajor = await loadTargetMajor(r)
  if (targetMajor === null) return
  const campaignIds = Array.from(new Set(r.snaps.map((s) => s.campaignId).filter((id): id is string => id !== null)))
  if (campaignIds.length === 0) return
  const { data, error } = await r.sb
    .from('ad_daily_insights')
    .select('spend, leads, messaging_conversations')
    .eq('client_id', r.clientId)
    .eq('level', 'campaign')
    .in('entity_id', campaignIds)
    .eq('insight_date', shiftDay(r.accountDay, -1))
  if (error) throw new Error(error.message)
  const days = (data ?? []).map((row) => toTotals(row, r.metric as CostMetric))
  const spendMajor = days.reduce((sum, d) => sum + d.spendMajor, 0)
  const resultCount = days.reduce((sum, d) => sum + d.resultCount, 0)
  if (spendMajor < r.cfg.minSpendMajor) return
  if (!isOverPct(spendMajor / Math.max(resultCount, 1), targetMajor, r.cfg.overPct)) return
  await send(r, 'yesterday', 0, { ...common(r), kind: 'yesterday_over_target', metric: r.metric, spendMajor, resultCount, targetMajor })
}

async function checkUnderDelivery(r: ClientRound): Promise<void> {
  if (r.hour < UNDER_DELIVERY_FROM_HOUR || r.day.receipts.under_delivery) return
  const accountIds = new Set(r.snaps.map((s) => s.adAccountId))
  let spendMajor = 0
  let usualMajor = 0
  for (const a of r.pacing?.accounts ?? []) {
    if (a.accountDay !== r.accountDay || !accountIds.has(a.adAccountId)) continue
    if (a.spendMajor === null || a.priorMedianMajor === null || (a.currency ?? r.currency) !== r.currency) return
    spendMajor += a.spendMajor
    usualMajor += a.priorMedianMajor
  }
  if (usualMajor < r.cfg.minSpendMajor) return
  if (spendMajor * 100 >= usualMajor * UNDER_DELIVERY_PCT) return
  await send(r, 'under_delivery', 0, { ...common(r), kind: 'under_delivery', spendMajor, usualMajor })
}

async function checkCap(r: ClientRound): Promise<void> {
  if (!r.day.receipts.cap_yesterday) {
    const verdict = evaluateDailySpendOverCapNotice(await loadClientCapFacts(r.clientId))
    if (verdict.alert) {
      await send(r, 'cap_yesterday', 0, {
        ...common(r), currency: verdict.currency, kind: 'spend_over_cap_margin',
        capMajor: verdict.capMajor, spendMajor: verdict.spendMajor, forecast: false,
      })
    }
  }
  const p = r.pacing
  if (r.day.receipts.cap_today || !p?.clientOverCap || p.forecastMajor === null || p.capMajor === null) return
  await send(r, 'cap_today', 0, {
    ...common(r), currency: p.currency ?? r.currency, kind: 'spend_over_cap_margin',
    capMajor: p.capMajor, spendMajor: p.forecastMajor, forecast: true,
  })
}

/** Remembers the alert only when someone got it, so an undelivered one is tried again next round. */
async function send(r: StopCheckSender, key: string, cost: number, facts: EarlyWarningEmailFacts): Promise<void> {
  r.day.lines[key] = headline(facts)
  const { delivered, telegram } = await deliverEarlyWarning(r.sb, r.channels, r.recipients, facts)
  if (telegram !== 'sent' && telegram !== 'skipped') r.day.lines[key] += '（Telegram 没全发出去）'
  if (!delivered) {
    r.receipt.undelivered += 1
    return
  }
  r.receipt.alerts += 1
  r.day.receipts[key] = { cost, times: (r.day.receipts[key]?.times ?? 0) + 1 }
}

function common(r: ClientRound): { clientName: string; clientId: string; accountDay: string; currency: string } {
  return { clientName: r.name, clientId: r.clientId, accountDay: r.accountDay, currency: r.currency }
}

async function loadDays(
  r: ClientRound,
  level: 'adset' | 'campaign',
  entityId: string,
): Promise<{ days: EntityDayTotals[]; name: string | null }> {
  const { data, error } = await r.sb
    .from('ad_daily_insights')
    .select('spend, leads, messaging_conversations, entity_name')
    .eq('client_id', r.clientId)
    .eq('level', level)
    .eq('entity_id', entityId)
    .gte('insight_date', shiftDay(r.accountDay, -r.cfg.baselineDays))
    .lte('insight_date', shiftDay(r.accountDay, -1))
  if (error) throw new Error(error.message)
  const rows = data ?? []
  const named = rows.find((row) => typeof (row as { entity_name?: unknown }).entity_name === 'string')
  return {
    days: rows.map((row) => toTotals(row, r.metric as CostMetric)),
    name: (named as { entity_name?: string } | undefined)?.entity_name ?? null,
  }
}

async function loadTargetMajor(r: ClientRound): Promise<number | null> {
  const [strategy, plans] = await Promise.all([
    r.sb.from('ad_strategy_configs').select('target_cost_per_primary').eq('client_id', r.clientId).maybeSingle(),
    r.sb.from('marketing_plans').select('plan_data').eq('client_id', r.clientId).eq('status', 'approved'),
  ])
  if (strategy.error || plans.error) throw new Error((strategy.error ?? plans.error)?.message)
  return resolveTargetCplMajor({
    strategyMajor: (strategy.data as { target_cost_per_primary?: unknown } | null)?.target_cost_per_primary,
    leadsConfig: r.leadsConfig,
    planRows: (plans.data ?? []) as { plan_data?: unknown }[],
  })
}

function toTotals(row: unknown, metric: CostMetric): EntityDayTotals {
  const r = row as { spend?: number | string | null; leads?: number | null; messaging_conversations?: number | null }
  return { spendMajor: Number(r.spend) || 0, resultCount: count(metric, r.leads ?? 0, r.messaging_conversations ?? 0) }
}

function count(metric: CostMetric, leads: number, messaging: number): number {
  return metric === 'leads' ? leads : metric === 'messaging' ? messaging : Math.max(leads, messaging)
}

function metricOf(leading: OutcomeStep | null, primary: OutcomeStep | null): CostMetric | null {
  const s = new Set([leading, primary])
  if (s.has('lead')) return 'leads'
  if (s.has('messaging_started')) return 'messaging'
  return null
}

export async function loadPatrolEarlyWarningLine(sb: SupabaseClient, clientId: string, accountDay: string): Promise<string | null> {
  const state = await loadEarlyWarningState(sb).catch(() => null)
  const messages = dayMessages(state?.[clientId]?.[accountDay])
  return messages.length > 0 ? messages.join('；') : null
}
