/**
 * "Ads have stopped" alerts that do not depend on live ad sets.
 *
 * The intraday checks in ./run only see clients that still have an ACTIVE ad set spending;
 * an account that needs payment, or whose only campaign has expired, produces no sample at all
 * and so was never mentioned (2026-12-01: account needed payment, nobody told for ~29 hours).
 * These checks run for every client whose early-warning switch is on, using what ME already
 * stores (account snapshots, the daily health narrative). Read-only: nothing here writes to Meta
 * or to the database; dedupe lives in the same run-log state as the other kinds.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ACCOUNT_STATUS_ACTIVE,
  DISAPPEARED_CAPTURE_REASON,
  loadAccountStatusRows,
  normalizeAdAccountId,
  type AccountStatusRow,
} from '@/lib/ads-strategy/account-status'
import { getClientAdAccounts } from '@/lib/meta/client-ad-accounts'
import { ACCOUNT_CAPTURE_STALE_HOURS } from '@/lib/pm-todo/ads-account-status-items'
import { accountDayKey, localMinuteOfDay, shiftDay } from '@/lib/ads-strategy/intraday-spend/sample'
import type { EarlyWarningChannels, EarlyWarningEmailFacts } from './notify-email'
import { loadEarlyWarningRecipients, type EarlyWarningRecipients } from './fde-outreach'
import { emptyDay, type DayState, type EarlyWarningState } from './state'
import { objectOf, predictiveEarlyWarningEnabled, PREDICTIVE_EARLY_WARNING_KEY } from './switch'
import type { PredictiveEarlyWarningReceipt } from './run'

const STATUS_LOOKBACK_DAYS = 14
/** A health narrative older than this many days before the account's today is not news any more. */
const NARRATIVE_FRESH_DAYS = 2
const NO_RECIPIENT_NOTE = '广告预警没有收件人，没推送'

export interface StopCheckSender {
  sb: SupabaseClient
  channels: EarlyWarningChannels
  recipients: EarlyWarningRecipients
  day: DayState
  receipt: PredictiveEarlyWarningReceipt
}

export interface StopCheckInput {
  sb: SupabaseClient
  now: Date
  channels: EarlyWarningChannels
  state: EarlyWarningState
  receipt: PredictiveEarlyWarningReceipt
  /** Same quiet hours as the other kinds, in account-local hours. */
  isSendHour(hour: number): boolean
  /** The runner's own send: remembers the alert only when someone got it. */
  send(target: StopCheckSender, key: string, facts: EarlyWarningEmailFacts): Promise<void>
}

interface EnabledClient {
  id: string
  name: string
}

interface AccountView {
  bareId: string
  label: string
  rows: AccountStatusRow[]
  /** Newest complete account read for this account (ad_snapshot_captures), when there is one. */
  lastCaptureAt: string | null
  timezone: string
  accountDay: string
  hour: number
}

interface ClientCtx {
  input: StopCheckInput
  client: EnabledClient
  recipients(): Promise<EarlyWarningRecipients>
}

export async function runStopChecks(input: StopCheckInput): Promise<void> {
  for (const client of await listEnabledClients(input.sb)) {
    try {
      await checkClient(input, client)
    } catch (err) {
      input.receipt.clientErrors += 1
      console.error('[early-warning] stop checks failed', client.id, err instanceof Error ? err.message : err)
    }
  }
}

async function listEnabledClients(sb: SupabaseClient): Promise<EnabledClient[]> {
  const { data, error } = await sb
    .from('clients')
    .select('id, name, leads_config')
    .eq(`leads_config->>${PREDICTIVE_EARLY_WARNING_KEY}`, 'true')
  if (error) throw new Error(error.message)
  const out: EnabledClient[] = []
  for (const row of (data ?? []) as Array<{ id?: unknown; name?: unknown; leads_config?: unknown }>) {
    if (typeof row.id !== 'string' || !predictiveEarlyWarningEnabled(row.leads_config)) continue
    out.push({ id: row.id, name: typeof row.name === 'string' ? row.name : row.id })
  }
  return out
}

async function checkClient(input: StopCheckInput, client: EnabledClient): Promise<void> {
  const accounts = await getClientAdAccounts(client.id)
  if (accounts.length === 0) return
  const since = new Date(input.now.getTime() - STATUS_LOOKBACK_DAYS * 86_400_000).toISOString()
  const rows = await loadAccountStatusRows(client.id, since)
  const captures = await loadLastCompleteCaptures(input.sb, client.id, since)
  const views: AccountView[] = []
  const seen = new Set<string>()
  for (const a of accounts) {
    const bareId = normalizeAdAccountId(a.adAccountId)
    if (seen.has(bareId)) continue
    seen.add(bareId)
    const view = accountView(bareId, a.label, rows, input.now)
    if (view) views.push({ ...view, lastCaptureAt: captures.get(bareId) ?? null })
  }
  if (views.length === 0) return
  let recipients: EarlyWarningRecipients | null = null
  const ctx: ClientCtx = {
    input, client,
    recipients: async () => (recipients ??= await loadEarlyWarningRecipients(input.sb, client.id)),
  }
  for (const view of views) await checkAccountStatus(ctx, view)
  await checkDailyHealth(ctx, views[0])
}

/** Null when there is no snapshot for the account. Throws when there is one but no timezone: day vs night unknown. */
function accountView(bareId: string, registryLabel: string | null, all: readonly AccountStatusRow[], now: Date): AccountView | null {
  const rows = all.filter((r) => normalizeAdAccountId(r.ad_account_id) === bareId)
  if (rows.length === 0) return null
  const timezone = rows.find((r) => r.timezone_name)?.timezone_name ?? null
  const minute = timezone ? localMinuteOfDay(timezone, now) : null
  const accountDay = timezone ? accountDayKey(timezone, now) : null
  if (!timezone || minute === null || !accountDay) throw new Error(`timezone unknown for account ${bareId}`)
  const label = rows.find((r) => r.entity_name)?.entity_name ?? registryLabel ?? bareId
  return { bareId, label, rows, lastCaptureAt: null, timezone, accountDay, hour: Math.floor(minute / 60) }
}

/** Newest complete account-level read per bare account id. Same source the account-status to-do trusts. */
async function loadLastCompleteCaptures(sb: SupabaseClient, clientId: string, sinceIso: string): Promise<Map<string, string>> {
  const { data, error } = await sb
    .from('ad_snapshot_captures')
    .select('ad_account_id, captured_at')
    .eq('client_id', clientId)
    .eq('level', 'account')
    .eq('complete', true)
    .gte('captured_at', sinceIso)
    .order('captured_at', { ascending: false })
    .limit(500)
  if (error) throw new Error(error.message)
  const out = new Map<string, string>()
  for (const row of (data ?? []) as Array<{ ad_account_id?: unknown; captured_at?: unknown }>) {
    if (typeof row.ad_account_id !== 'string' || typeof row.captured_at !== 'string') continue
    const key = normalizeAdAccountId(row.ad_account_id)
    if (!out.has(key)) out.set(key, row.captured_at)
  }
  return out
}

/**
 * The status is only current if ME read the account recently: the newest status row or the newest complete
 * read, whichever is later (rows are mostly written on change, so a long-standing problem has an old row but
 * fresh reads). Older than the to-do's own 36 hours = stale; a stale status is not re-announced every day.
 */
export function accountStatusIsFresh(newestRowAt: string, lastCaptureAt: string | null, now: Date): boolean {
  const newest = Math.max(Date.parse(newestRowAt), lastCaptureAt ? Date.parse(lastCaptureAt) : Number.NEGATIVE_INFINITY)
  return Number.isFinite(newest) && now.getTime() - newest <= ACCOUNT_CAPTURE_STALE_HOURS * 3_600_000
}

async function checkAccountStatus(ctx: ClientCtx, v: AccountView): Promise<void> {
  if (!ctx.input.isSendHour(v.hour)) return
  const latest = v.rows[0]
  if (latest.capture_reason === DISAPPEARED_CAPTURE_REASON || latest.account_status === null) return
  if (!accountStatusIsFresh(latest.captured_at, v.lastCaptureAt, ctx.input.now)) return
  const day = dayOf(ctx.input.state, ctx.client.id, v.accountDay)
  const prefix = `account:${v.bareId}:`
  if (latest.account_status === ACCOUNT_STATUS_ACTIVE) {
    const backKey = `account_back:${v.bareId}`
    const alertedToday = Object.keys(day.receipts).some((k) => k.startsWith(prefix))
    if (!alertedToday || day.receipts[backKey]) return
    await deliver(ctx, day, backKey, {
      ...base(ctx, v.accountDay), kind: 'account_not_active', accountLabel: v.label, status: ACCOUNT_STATUS_ACTIVE, sinceLabel: null,
    })
    return
  }
  const key = `${prefix}${latest.account_status}`
  if (day.receipts[key]) return
  await deliver(ctx, day, key, {
    ...base(ctx, v.accountDay),
    kind: 'account_not_active',
    accountLabel: v.label,
    status: latest.account_status,
    sinceLabel: sinceLabel(v.rows, latest.account_status, v.timezone),
  })
}

/** When this status started, as far as the stored snapshots show. "或更早" when it fills the whole lookback. */
export function sinceLabel(rowsNewestFirst: readonly AccountStatusRow[], status: number, timezone: string): string | null {
  let onset: string | null = null
  let reachedEnd = true
  for (const row of rowsNewestFirst) {
    if (row.account_status === null || row.capture_reason === DISAPPEARED_CAPTURE_REASON) continue
    if (row.account_status !== status) {
      reachedEnd = false
      break
    }
    onset = row.captured_at
  }
  if (onset === null) return null
  const label = localStamp(onset, timezone)
  return label && reachedEnd ? `${label} 或更早` : label
}

function localStamp(iso: string, timezone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso))
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
    return `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`
  } catch {
    return null
  }
}

async function checkDailyHealth(ctx: ClientCtx, v: AccountView): Promise<void> {
  if (!ctx.input.isSendHour(v.hour)) return
  const { data, error } = await ctx.input.sb
    .from('ad_health_narratives')
    .select('insight_date, overall_verdict, headline, payload')
    .eq('client_id', ctx.client.id)
    .order('insight_date', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  const row = (data?.[0] ?? null) as { insight_date?: unknown; overall_verdict?: unknown; headline?: unknown; payload?: unknown } | null
  if (!row || row.overall_verdict !== 'alert' || typeof row.insight_date !== 'string') return
  if (row.insight_date < shiftDay(v.accountDay, -NARRATIVE_FRESH_DAYS)) return
  const key = `health:${row.insight_date}`
  // Once per insight_date, even across the account-day boundary (the next narrative may not exist yet).
  if (Object.values(ctx.input.state[ctx.client.id] ?? {}).some((d) => d.receipts[key])) return
  const top = firstAlertCampaign(row.payload)
  await deliver(ctx, dayOf(ctx.input.state, ctx.client.id, v.accountDay), key, {
    ...base(ctx, v.accountDay),
    kind: 'daily_health_alert',
    insightDate: row.insight_date,
    overallHeadline: typeof row.headline === 'string' && row.headline ? row.headline : '广告体检说该动手了',
    ...top,
  })
}

function firstAlertCampaign(payload: unknown): {
  campaignName: string | null
  campaignHeadline: string | null
  prescriptionTitle: string | null
} {
  const campaigns = objectOf(payload)?.campaigns
  const list = Array.isArray(campaigns) ? campaigns.map(objectOf) : []
  const c = list.find((x) => x?.verdict === 'alert') ?? null
  const title = objectOf(c?.prescription)?.title
  return {
    campaignName: typeof c?.campaign_name === 'string' ? c.campaign_name : null,
    campaignHeadline: typeof c?.headline === 'string' ? c.headline : null,
    prescriptionTitle: typeof title === 'string' ? title : null,
  }
}

async function deliver(ctx: ClientCtx, day: DayState, key: string, facts: EarlyWarningEmailFacts): Promise<void> {
  const recipients = await ctx.recipients()
  if (recipients.fde.length === 0 && recipients.opsChatIds.length === 0) day.skipNote = NO_RECIPIENT_NOTE
  const { sb, channels, receipt } = ctx.input
  await ctx.input.send({ sb, channels, recipients, day, receipt }, key, facts)
}

function base(ctx: ClientCtx, accountDay: string): { clientName: string; clientId: string; accountDay: string; currency: string } {
  return { clientName: ctx.client.name, clientId: ctx.client.id, accountDay, currency: '' }
}

function dayOf(state: EarlyWarningState, clientId: string, accountDay: string): DayState {
  return ((state[clientId] ??= {})[accountDay] ??= emptyDay())
}
