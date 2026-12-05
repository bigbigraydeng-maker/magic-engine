/**
 * 找人台账 · 读库（服务端，只读）。把六处数据拼成 LedgerBuildInput，交给纯函数 buildLedger。
 *
 * 名单 / 广告组：每日快照 ad_entity_snapshots（取每个实体最新一行；消失了的不要）。
 * 花费：ad_daily_insights（广告组级）。回报：me_sale_outcomes（lead_stage）+ 每天回报任务的运行记录。
 * 登记表：client_audience_assets。细节：可选，Facebook 只读补查（details.ts）。
 * 🔴 只读：这里没有任何写库、写平台。出错返回 { error }，不抛。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { fetchAll } from '@/lib/supabase-paginate'
import { getClientAdAccountIds } from '@/lib/meta/client-ad-accounts'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { accountDayKey, resolveAccountTimezone } from '@/lib/ads-strategy/account-timezone'
import { parseCrmStageSignalsConfig } from '@/lib/conversions/crm-stage-signals'
import { localDayEndUtc } from '@/lib/ads-strategy/portfolio/diagnostics/context'
import { shiftDay } from './breakpoints'
import { loadAudienceDetails, normalizeAccountId } from './details'
import { LEDGER_WINDOW_DAYS } from './thresholds'
import type { AdsetInput, AudienceDetailInput, AudienceSnapshotInput, LedgerBuildInput, RegistryInput, SignalInput } from './types'

const SNAPSHOT_LOOKBACK_DAYS = 7
/** 同一账户同一层最近一次抓取之后，超过这么久没再出现的实体当它已经不在了（快照每天至少抓一轮）。 */
const SNAPSHOT_STALE_MS = 36 * 3_600_000
/** 每天把线索阶段写成回报的那个任务（conversion-daily-pipeline 里调 crm-stage-signals-run）。 */
export const SIGNAL_JOB_NAME = 'conversion-daily-pipeline'
const RAN_STATUSES = new Set(['completed', 'partial'])

const SNAPSHOT_COLS = 'id, entity_id, entity_name, ad_account_id, level, effective_status, optimization_goal, destination_type, included_audience_ids, excluded_audience_ids, advantage_audience, audience_subtype, audience_count_lower, audience_retention_days, audience_created_at, capture_reason, captured_at'

interface SnapRow {
  id: string
  entity_id: string
  entity_name: string | null
  ad_account_id: string
  level: 'audience' | 'adset'
  effective_status: string | null
  optimization_goal: string | null
  destination_type: string | null
  included_audience_ids: string[] | null
  excluded_audience_ids: string[] | null
  advantage_audience: number | null
  audience_subtype: string | null
  audience_count_lower: number | null
  audience_retention_days: number | null
  audience_created_at: string | null
  capture_reason: string | null
  captured_at: string
}

export interface SpendRow { adsetId: string; day: string; spend: number }

export interface LedgerLoad {
  input: LedgerBuildInput
  clientLabel: string
  timezone: string | null
  /** 广告组级每天花费（台账窗口再往前多一天），每周成绩要用 */
  spendRows: SpendRow[]
}

/**
 * 查库用的账户编号写法：带 `act_` 和不带的都查。库里存的是登记表原样（迁移注明「可能带 act_ 前缀」），
 * 台账内部一律用带 `act_` 的写法跟 Facebook 返回的对。
 */
export function accountIdForms(ids: string[]): string[] {
  const out = new Set<string>()
  for (const id of ids) {
    const bare = id.replace(/^act_/, '')
    out.add(bare)
    out.add(`act_${bare}`)
  }
  return [...out]
}

async function loadSnapshotRows(clientId: string, accounts: string[], sinceIso: string): Promise<SnapRow[]> {
  const rows = await fetchAll<SnapRow>((from, to) =>
    supabaseAdmin
      .from('ad_entity_snapshots')
      .select(SNAPSHOT_COLS)
      .eq('client_id', clientId)
      .in('ad_account_id', accounts)
      .in('level', ['audience', 'adset'])
      .gte('captured_at', sinceIso)
      .order('captured_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to),
  )
  return rows.map(r => ({ ...r, ad_account_id: normalizeAccountId(r.ad_account_id) }))
}

/** 每个实体最新一行；消失了的、或比同账户同层最新一轮旧太多的不要。 */
export function latestPresentRows(rows: SnapRow[]): SnapRow[] {
  const newest = new Map<string, number>()
  const latest = new Map<string, SnapRow>()
  for (const r of rows) {
    const key = `${r.ad_account_id}|${r.level}`
    const at = Date.parse(r.captured_at)
    if (at > (newest.get(key) ?? 0)) newest.set(key, at)
    const prev = latest.get(r.entity_id)
    if (!prev || at > Date.parse(prev.captured_at)) latest.set(r.entity_id, r)
  }
  return [...latest.values()].filter(r => {
    if (r.capture_reason === 'disappeared') return false
    const top = newest.get(`${r.ad_account_id}|${r.level}`) ?? 0
    return top - Date.parse(r.captured_at) <= SNAPSHOT_STALE_MS
  })
}

function toAudience(r: SnapRow): AudienceSnapshotInput {
  return {
    id: r.entity_id,
    name: r.entity_name,
    adAccountId: r.ad_account_id,
    subtype: r.audience_subtype,
    countLower: r.audience_count_lower,
    retentionDays: r.audience_retention_days,
    createdAt: r.audience_created_at,
  }
}

function toAdset(r: SnapRow, spend: Map<string, { total: number; last: string | null }>): AdsetInput {
  const s = spend.get(r.entity_id)
  return {
    id: r.entity_id,
    name: r.entity_name,
    adAccountId: r.ad_account_id,
    effectiveStatus: r.effective_status,
    optimizationGoal: r.optimization_goal,
    destinationType: r.destination_type,
    includedAudienceIds: r.included_audience_ids ?? [],
    excludedAudienceIds: r.excluded_audience_ids ?? [],
    advantageAudience: r.advantage_audience,
    spend30d: s ? Math.round(s.total * 100) / 100 : 0,
    lastSpendDay: s?.last ?? null,
  }
}

async function loadSpendRows(clientId: string, accounts: string[], start: string, end: string): Promise<SpendRow[]> {
  const rows = await fetchAll<{ entity_id: string; insight_date: string; spend: number | string | null }>((from, to) =>
    supabaseAdmin
      .from('ad_daily_insights')
      .select('id, entity_id, insight_date, spend')
      .eq('client_id', clientId)
      .in('ad_account_id', accounts)
      .eq('level', 'adset')
      .gte('insight_date', start)
      .lte('insight_date', end)
      .order('id', { ascending: true })
      .range(from, to),
  )
  return rows.map(r => ({ adsetId: r.entity_id, day: r.insight_date, spend: Number(r.spend ?? 0) || 0 }))
}

function spendByAdset(rows: SpendRow[]): Map<string, { total: number; last: string | null }> {
  const out = new Map<string, { total: number; last: string | null }>()
  for (const r of rows) {
    const cur = out.get(r.adsetId) ?? { total: 0, last: null }
    cur.total += r.spend
    if (r.spend > 0 && (cur.last === null || r.day > cur.last)) cur.last = r.day
    out.set(r.adsetId, cur)
  }
  return out
}

async function loadRegistry(clientId: string): Promise<RegistryInput[]> {
  const { data, error } = await supabaseAdmin
    .from('client_audience_assets')
    .select('audience_id, ladder_stage, is_exclusion, retired_at')
    .eq('client_id', clientId)
  if (error) throw new Error(`registry: ${error.message}`)
  return ((data ?? []) as Array<{ audience_id: string; ladder_stage: string | null; is_exclusion: boolean | null; retired_at: string | null }>)
    .map(r => ({
      audienceId: r.audience_id,
      ladderStage: r.ladder_stage ?? '',
      isExclusion: r.is_exclusion === true,
      retired: r.retired_at !== null,
    }))
}

function tierNames(leadsConfig: unknown): { mode: SignalInput['mode']; names: string[] } {
  const cfg = parseCrmStageSignalsConfig(leadsConfig)
  if (!cfg) return { mode: 'off', names: [] }
  const names = [cfg.initialEventName, ...cfg.stages.map(s => s.eventName)].filter((n): n is string => n !== null)
  return { mode: cfg.enabled ? cfg.mode : 'off', names }
}

async function loadTierCounts(clientId: string, startIso: string, tz: string | null) {
  const rows = await fetchAll<{ lead_stage: string | null; occurred_at: string }>((from, to) =>
    supabaseAdmin
      .from('me_sale_outcomes')
      .select('id, lead_stage, occurred_at')
      .eq('client_id', clientId)
      .eq('outcome_kind', 'lead_stage')
      .eq('review_status', 'approved')
      .is('redacted_at', null)
      .gte('occurred_at', startIso)
      .order('id', { ascending: true })
      .range(from, to),
  )
  const out = new Map<string, { count: number; last: string | null }>()
  for (const r of rows) {
    if (!r.lead_stage) continue
    const cur = out.get(r.lead_stage) ?? { count: 0, last: null }
    const day = accountDayKey(tz, new Date(r.occurred_at))
    cur.count += 1
    if (cur.last === null || day > cur.last) cur.last = day
    out.set(r.lead_stage, cur)
  }
  return out
}

/** 近 30 天里回报任务一次都没跑成的日子（从这个客户第一次写回报那天算起，不含今天）。 */
async function loadMissedDays(clientId: string, windowStart: string, asOf: string, tz: string | null): Promise<string[]> {
  const first = await supabaseAdmin
    .from('me_sale_outcomes')
    .select('created_at')
    .eq('client_id', clientId)
    .eq('outcome_kind', 'lead_stage')
    .order('created_at', { ascending: true })
    .limit(1)
  if (first.error) throw new Error(`first signal: ${first.error.message}`)
  const firstAt = (first.data as Array<{ created_at: string }> | null)?.[0]?.created_at
  if (!firstAt) return []
  const firstDay = accountDayKey(tz, new Date(firstAt))
  const runs = await supabaseAdmin
    .from('cron_run_logs')
    .select('started_at, status')
    .eq('job_name', SIGNAL_JOB_NAME)
    .gte('started_at', `${shiftDay(windowStart, -1)}T00:00:00Z`)
  if (runs.error) throw new Error(`run logs: ${runs.error.message}`)
  const ran = new Set(
    ((runs.data ?? []) as Array<{ started_at: string; status: string }>)
      .filter(r => RAN_STATUSES.has(r.status))
      .map(r => accountDayKey(tz, new Date(r.started_at))),
  )
  return missedDays(firstDay, windowStart, asOf, ran)
}

/** 从「第一次写回报那天」和窗口起点里晚的那天起，到今天之前（不含今天），每天回报任务一次都没跑成的日子。 */
export function missedDays(firstDay: string, windowStart: string, asOf: string, ranDays: ReadonlySet<string>): string[] {
  const missed: string[] = []
  for (let d = firstDay > windowStart ? firstDay : windowStart; d < asOf; d = shiftDay(d, 1)) {
    if (!ranDays.has(d)) missed.push(d)
  }
  return missed
}

async function loadSignals(clientId: string, leadsConfig: unknown, windowStart: string, asOf: string, tz: string | null): Promise<SignalInput> {
  const { mode, names } = tierNames(leadsConfig)
  if (names.length === 0) return { mode, tiers: [], jobMissedDays: [] }
  // 跟成绩单同一种切法：窗口前一天本地最后一刻 + 1 秒
  const startIso = new Date(localDayEndUtc(shiftDay(windowStart, -1), tz) + 1000).toISOString()
  const counts = await loadTierCounts(clientId, startIso, tz)
  const tiers = names.map(n => ({ eventName: n, count30d: counts.get(n)?.count ?? 0, lastDay: counts.get(n)?.last ?? null }))
  const jobMissedDays = mode === 'off' ? [] : await loadMissedDays(clientId, windowStart, asOf, tz)
  return { mode, tiers, jobMissedDays }
}

async function loadDetailsFor(
  clientId: string,
  audiences: AudienceSnapshotInput[],
  adsets: AdsetInput[],
): Promise<{ details: AudienceDetailInput[] | null; note: string | null }> {
  const token = await getMetaTokenForClient(clientId)
  if (!token) return { details: null, note: '读不到这个客户的 Facebook 授权，这次没补查名单细节。' }
  const ids = new Set(audiences.map(a => a.id))
  for (const s of adsets) for (const id of [...s.includedAudienceIds, ...s.excludedAudienceIds]) ids.add(id)
  const got = await loadAudienceDetails([...ids], token)
  return { details: got.details, note: got.note }
}

async function loadClient(clientId: string): Promise<{ name: string; leadsConfig: unknown }> {
  const { data, error } = await supabaseAdmin.from('clients').select('name, leads_config').eq('id', clientId).maybeSingle()
  if (error || !data) throw new Error(`client: ${error?.message ?? 'missing'}`)
  const row = data as { name: string | null; leads_config: unknown }
  return { name: row.name ?? clientId, leadsConfig: row.leads_config }
}

/** 账户时区：两种编号写法都试一次。 */
async function timezoneFor(accountId: string): Promise<string | null> {
  for (const form of accountIdForms([accountId])) {
    const tz = await resolveAccountTimezone(form)
    if (tz) return tz
  }
  return null
}

/** 读一个客户的找人台账输入。nowMs 决定「今天」；fetchDetails = 要不要向 Facebook 只读补查。 */
export async function loadLedgerInput(
  clientId: string,
  opts: { nowMs: number; fetchDetails: boolean },
): Promise<LedgerLoad | { error: string }> {
  try {
    const client = await loadClient(clientId)
    const registered = await getClientAdAccountIds(clientId)
    const accounts = [...new Set(registered.map(normalizeAccountId))]
    if (accounts.length === 0) return { error: '这个客户没有登记广告账户' }
    const dbIds = accountIdForms(registered)
    const tz = await timezoneFor(registered[0])
    const asOf = accountDayKey(tz, new Date(opts.nowMs))
    const windowStart = shiftDay(asOf, -(LEDGER_WINDOW_DAYS - 1))
    const sinceIso = new Date(opts.nowMs - SNAPSHOT_LOOKBACK_DAYS * 86_400_000).toISOString()
    const snaps = latestPresentRows(await loadSnapshotRows(clientId, dbIds, sinceIso))
    // 多读一天：每周成绩按成绩单的 30 天（截至昨天）算花费，比台账窗口早一天开始
    const spendRows = await loadSpendRows(clientId, dbIds, shiftDay(windowStart, -1), asOf)
    const spend = spendByAdset(spendRows.filter(r => r.day >= windowStart))
    const audiences = snaps.filter(r => r.level === 'audience').map(toAudience)
    const adsets = snaps.filter(r => r.level === 'adset').map(r => toAdset(r, spend))
    const registry = await loadRegistry(clientId)
    const signals = await loadSignals(clientId, client.leadsConfig, windowStart, asOf, tz)
    const det = opts.fetchDetails ? await loadDetailsFor(clientId, audiences, adsets) : { details: null, note: null }
    const capturedAt = snaps.reduce<string | null>((m, r) => (m === null || r.captured_at > m ? r.captured_at : m), null)
    const input: LedgerBuildInput = {
      clientId, asOfDate: asOf, nowMs: opts.nowMs, accounts, audiences, details: det.details,
      adsets, registry, signals, snapshotCapturedAt: capturedAt, notes: det.note ? [det.note] : [],
    }
    return { input, clientLabel: client.name, timezone: tz, spendRows }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error('[audience-ledger] load failed', { clientId, message })
    return { error: '读库出错' }
  }
}
