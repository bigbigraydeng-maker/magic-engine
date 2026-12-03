/**
 * P21.K.2 — Per-client ad-health evaluation and narrative persistence.
 *
 * Reads the daily series in `ad_daily_insights` (written by P21.K.1), runs each
 * campaign through the relative-baseline fatigue engine, and writes one
 * `ad_health_narratives` row for the day. The dashboard (P3) and email (P4)
 * both read that row's payload — computed once here, never recomputed.
 */

import { supabaseAdmin } from '@/lib/supabase'
import {
  judgeCampaign,
  DailyPoint,
  CampaignVerdict,
  Verdict,
  BaselineConfig,
  DEFAULT_BASELINE_CONFIG,
} from './baseline'
import { prescribe, Prescription } from './prescription'
import { loadOutcomeConfig } from './portfolio/outcome-config'
import { countOutcome, type OutcomeStep } from './portfolio/outcome-ladder'
import { D3_COST_MULTIPLE } from './portfolio/diagnostics/thresholds'
import { linkClickRate } from './link-clicks'

/** How many days of history to load for the baseline (needs ≥ 2 windows). */
const HISTORY_DAYS = 30

interface InsightRow {
  entity_id: string
  entity_name: string | null
  insight_date: string
  ctr: number | null
  cost_per_result: number | null
  results: number | null
  spend: number | null
  impressions: number | null
  frequency_7d: number | null
  /** 客户主结果口径的当天计数（countOutcome）；null / 缺省 = 归不上，冷启动不判。 */
  primary_results?: number | null
  /**
   * Link clicks ÷ impressions for the strip. Undefined = caller did not supply it
   * (tests keep the stored ctr). Null = actions were missing, so the strip shows unknown.
   * Fatigue still uses `ctr` (all clicks). The 0.5% floor assumes that caliber.
   */
  link_ctr?: number | null
}

/** Raw columns needed to count the client's primary outcome (same shape countOutcome reads). */
type RawInsightRow = InsightRow & {
  reach: number | null
  video_thruplays: number | null
  actions: ReadonlyArray<{ action_type: string; value: string }> | null
}

export interface CampaignNarrative {
  campaign_id: string
  campaign_name: string
  verdict: Verdict
  headline: string
  metrics: CampaignVerdict['metrics']
  /** Last up-to-7 raw daily CTRs, oldest→newest, for the "see it yourself" strip. */
  ctr_series: Array<{ date: string; ctr: number | null }>
  latest_spend_7d: number
  latest_results_7d: number
  frequency_7d: number | null
  /** DAPE P: the one concrete remedy for this card, null when nothing to act on. */
  prescription: Prescription | null
}

export interface NarrativePayload {
  overall_verdict: Verdict
  headline: string
  campaigns: CampaignNarrative[]
  /** Total campaigns evaluated (each carries its own verdict, incl. insufficient_history). */
  evaluated: number
  generated_for: string   // insight_date
}

export interface EvaluateResult {
  success: boolean
  insight_date?: string
  overall_verdict?: Verdict
  campaigns_evaluated?: number
  error?: string
}

const VERDICT_RANK: Record<Verdict, number> = {
  alert: 3, watch: 2, healthy: 1, insufficient_history: 0, paused: -1,
}

function worstVerdict(verdicts: Verdict[]): Verdict {
  // Paused campaigns don't participate in account health — a stopped ad can't
  // be sick. Insufficient-history ones don't either, unless nothing else exists.
  const real = verdicts.filter(v => v !== 'insufficient_history' && v !== 'paused')
  if (real.length === 0) return 'insufficient_history'
  return real.reduce((worst, v) => (VERDICT_RANK[v] > VERDICT_RANK[worst] ? v : worst), 'healthy')
}

/** 保守兜底：行里只有自定义像素事件时，countOutcome 会把留资记为 null（归不上）。 */
const UNCERTAIN_GOAL = 'OFFSITE_CONVERSIONS'

/**
 * 广告系列的优化目标：旗下任何广告组是网站转化、或查不到广告组目标 → 按网站转化保护（宁可不判）。
 * 否则取任一广告组目标（无自定义事件歧义时结果与目标无关）。
 */
export function campaignGoalFor(goals: ReadonlySet<string | null> | undefined): string {
  if (!goals || goals.size === 0 || goals.has(null) || goals.has(UNCERTAIN_GOAL)) return UNCERTAIN_GOAL
  return goals.values().next().value as string
}

export function primaryCountOf(
  primary: OutcomeStep | null,
  r: RawInsightRow,
  optimizationGoal: string | null,
): number | null {
  if (primary === null) return null
  return countOutcome(primary, r, { messagingReferralAvailable: false, optimizationGoal }).value
}

/** campaign_id → 旗下广告组优化目标集合（取每个广告组最新快照）。读失败返回空 Map（走保守兜底）。 */
async function loadCampaignGoals(clientId: string): Promise<Map<string, Set<string | null>>> {
  const out = new Map<string, Set<string | null>>()
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('ad_entity_snapshots')
    .select('entity_id, campaign_id, optimization_goal, capture_reason')
    .eq('client_id', clientId)
    .eq('level', 'adset')
    .gte('captured_at', since)
    .order('captured_at', { ascending: false })
    .order('id', { ascending: true })
  if (error) {
    console.warn('[ads-strategy/evaluate] 读广告组优化目标失败，冷启动按保守口径', { clientId, error: error.message })
    return out
  }
  const seen = new Set<string>()
  for (const r of (data ?? []) as Array<{ entity_id: string; campaign_id: string | null; optimization_goal: string | null; capture_reason: string }>) {
    if (seen.has(r.entity_id)) continue
    seen.add(r.entity_id)
    if (r.capture_reason === 'disappeared' || !r.campaign_id) continue
    const set = out.get(r.campaign_id) ?? new Set<string | null>()
    set.add(r.optimization_goal ?? null)
    out.set(r.campaign_id, set)
  }
  return out
}

/** Group flat insight rows by campaign into DailyPoint series. */
function groupByCampaign(rows: InsightRow[]): Map<string, InsightRow[]> {
  const out = new Map<string, InsightRow[]>()
  for (const r of rows) {
    const list = out.get(r.entity_id) ?? []
    list.push(r)
    out.set(r.entity_id, list)
  }
  return out
}

function toDailyPoints(rows: InsightRow[]): DailyPoint[] {
  return rows.map(r => ({
    insight_date: r.insight_date,
    ctr: r.ctr,
    cost_per_result: r.cost_per_result,
    results: r.results ?? 0,
    spend: r.spend ?? 0,
    impressions: r.impressions ?? 0,
  }))
}

/**
 * A campaign counts as stopped when it hasn't spent anything in this many
 * calendar days up to the evaluation date. Meta writes a row only for days
 * with delivery, so "no recent rows" = "not delivering". 3 days (not 1)
 * absorbs reporting lag and brief pauses without flapping.
 */
const PAUSED_AFTER_DAYS = 3

function shiftDateStr(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Last day with spend > 0, or null when the rows never spent. */
function lastSpendDay(rows: readonly InsightRow[]): string | null {
  let last: string | null = null
  for (const r of rows) {
    if ((r.spend ?? 0) > 0 && (last === null || r.insight_date > last)) last = r.insight_date
  }
  return last
}

/**
 * Not paused yet, but did not spend on the evaluated day. Rows with spend 0 keep
 * a campaign out of `paused`, so without this a dead campaign read as healthy
 * (2026-11-18~24: expired ad set, $0 spend, narrative said 全部健康).
 */
function isStalled(rows: readonly InsightRow[], insightDate: string): boolean {
  const last = lastSpendDay(rows)
  return last === null || last < insightDate
}

function stalledHeadline(lastSpend: string | null): string {
  const when = lastSpend === null ? '一直没花钱' : `${lastSpend} 之后没再花钱`
  return `${when}（到期、付款问题或被停，先查原因）`
}

/**
 * A stalled campaign is never shown as healthy. A real alert (e.g. cold-start over cost)
 * stays an alert and only gains the "no spend since" note; healthy / too-new become watch.
 */
function stalledVerdict(judged: CampaignVerdict, lastSpend: string | null): { verdict: Verdict; headline: string } {
  const note = stalledHeadline(lastSpend)
  if (judged.verdict === 'healthy' || judged.verdict === 'insufficient_history') return { verdict: 'watch', headline: note }
  return { verdict: judged.verdict, headline: `${judged.headline}；${note}` }
}

/** 冷启动绝对线倍数：跟 D3 同一把尺子（花费与单次成本都 ≥ 2× 客户目标）。 */
const COLD_START_COST_MULTIPLE = D3_COST_MULTIPLE

/**
 * 历史不满 14 天（baseline 判 insufficient_history）时的绝对线判定：近 7 天花费 ≥ 2× 目标，
 * 且 0 结果或单次成本 > 2× 目标 → alert。目标没配（null）不判——不拿行业默认值代替（红线 7）。
 */
export function coldStartAlert(
  spend7d: number,
  results7d: number,
  targetCost: number | null,
): { headline: string } | null {
  if (targetCost === null || !(targetCost > 0)) return null
  const line = COLD_START_COST_MULTIPLE * targetCost
  if (spend7d < line) return null
  const spend = Math.round(spend7d * 100) / 100
  if (results7d <= 0) return { headline: `冷启动按目标成本判：近 7 天花了 ${spend}，0 个结果（目标单次 ${targetCost}）` }
  const cpr = Math.round((spend7d / results7d) * 100) / 100
  if (cpr <= line) return null
  return { headline: `冷启动按目标成本判：单次结果 ${cpr}，超过目标 ${targetCost} 的 ${COLD_START_COST_MULTIPLE} 倍` }
}

function buildCampaignNarrative(
  rows: InsightRow[],
  insightDate: string,
  cfg: BaselineConfig,
  industry: string | null,
  targetCost: number | null = null,
): CampaignNarrative {
  const sorted = [...rows].sort((a, b) => (a.insight_date < b.insight_date ? -1 : 1))

  // "近 7 天" must mean the REAL last 7 calendar days ending on insightDate —
  // not the last 7 rows that have data. A stopped campaign's last rows are
  // weeks old; labelling those "近 7 天" showed stale spend as current (real
  // incident: 5 stopped Oztop campaigns displayed their pre-stop week as
  // "recent" spend. PM 2026-07-23).
  const windowStart = shiftDateStr(insightDate, -6)
  const last7 = sorted.filter(r => r.insight_date >= windowStart && r.insight_date <= insightDate)
  const latestSpend7d   = last7.reduce((s, r) => s + (r.spend ?? 0), 0)
  const latestResults7d = last7.reduce((s, r) => s + (r.results ?? 0), 0)
  // 冷启动用客户主结果口径，不用通用 results（max(leads,messaging)）；任何一天归不上 → null → 不判
  const primaryResults7d = last7.every(r => r.primary_results != null)
    ? last7.reduce((s, r) => s + (r.primary_results ?? 0), 0)
    : null

  const lastDataDate = sorted[sorted.length - 1].insight_date
  const isPaused = lastDataDate < shiftDateStr(insightDate, -(PAUSED_AFTER_DAYS - 1))

  if (isPaused) {
    return {
      campaign_id:   sorted[0].entity_id,
      campaign_name: sorted[sorted.length - 1].entity_name ?? sorted[0].entity_id,
      verdict:       'paused',
      headline:      `已停投(最后花钱是 ${lastDataDate})`,
      metrics:       [],
      ctr_series:    [],
      latest_spend_7d:   Math.round(latestSpend7d * 100) / 100, // 0 unless stopped mid-window
      latest_results_7d: latestResults7d,
      frequency_7d:      null,
      prescription:      null,
    }
  }

  const points = toDailyPoints(sorted)
  const baselineJudged = judgeCampaign(points, cfg, industry)
  const cold = baselineJudged.verdict === 'insufficient_history' && primaryResults7d !== null
    ? coldStartAlert(latestSpend7d, primaryResults7d, targetCost)
    : null
  const judged: CampaignVerdict = cold
    ? { ...baselineJudged, verdict: 'alert', headline: cold.headline }
    : baselineJudged
  // frequency_7d is sparse (only the newest day carries it); take the latest
  // non-null — but only from inside the current window, never a stale value.
  const freq7d = [...last7].reverse().find(r => r.frequency_7d != null)?.frequency_7d ?? null
  const stalled = isStalled(sorted, insightDate)
  const shown = stalled ? stalledVerdict(judged, lastSpendDay(sorted)) : judged

  return {
    campaign_id:   sorted[0].entity_id,
    campaign_name: sorted[sorted.length - 1].entity_name ?? sorted[0].entity_id,
    verdict:       shown.verdict,
    headline:      shown.headline,
    metrics:       judged.metrics,
    ctr_series:    last7.map(r => ({ date: r.insight_date, ctr: r.link_ctr !== undefined ? r.link_ctr : r.ctr })),
    latest_spend_7d:   Math.round(latestSpend7d * 100) / 100,
    latest_results_7d: latestResults7d,
    frequency_7d:      freq7d,
    // 冷启动 alert 没有基线指标可开方，不套疲劳处方；没在花钱的也不开疲劳处方
    prescription: cold || stalled ? null : prescribe({ verdict: judged.verdict, metrics: judged.metrics, frequency_7d: freq7d, industry }),
  }
}

function buildOverallHeadline(verdict: Verdict, campaigns: CampaignNarrative[]): string {
  // All stopped is not "still gathering data" — the data is plentiful, the ads
  // just aren't running. Saying "积累中" here reads as a broken system (魏征).
  if (campaigns.length > 0 && campaigns.every(c => c.verdict === 'paused')) {
    return `所有 ${campaigns.length} 条广告都已停投,无在投广告可体检`
  }
  if (verdict === 'insufficient_history') return '在投系列的历史还不够长,先不跟它自己以前比'
  const alerts  = campaigns.filter(c => c.verdict === 'alert')
  const watches = campaigns.filter(c => c.verdict === 'watch')
  const paused  = campaigns.filter(c => c.verdict === 'paused')
  const active  = campaigns.length - paused.length
  const pausedNote = paused.length > 0 ? `(另 ${paused.length} 条已停投)` : ''
  if (alerts.length > 0) return `${alerts.length} 条广告该动手了,${watches.length} 条要留意${pausedNote}`
  if (watches.length > 0) return `${watches.length} 条广告开始走弱,建议留意${pausedNote}`
  return `在投的 ${active} 条广告全部健康,无需动手${pausedNote}`
}

/**
 * Every campaign that is not yet `paused` stopped spending before the evaluated
 * day → the account as a whole is stopped. That is an alert, not "healthy".
 * Null when at least one live campaign spent, or nothing is live at all.
 */
function allLiveStalled(
  rowsByCampaign: Map<string, InsightRow[]>,
  campaigns: CampaignNarrative[],
  insightDate: string,
): { headline: string } | null {
  const live = campaigns.filter(c => c.verdict !== 'paused')
  if (live.length === 0) return null
  let latest: string | null = null
  for (const c of live) {
    const rows = rowsByCampaign.get(c.campaign_id) ?? []
    if (!isStalled(rows, insightDate)) return null
    const last = lastSpendDay(rows)
    if (last !== null && (latest === null || last > latest)) latest = last
  }
  const when = latest === null ? '最近一直没花钱' : `最后花钱是 ${latest}`
  return { headline: `广告全停了：${when}，先查是到期、付款问题还是被停；如果是你主动停的，可以忽略` }
}

/**
 * Assemble the day's narrative payload from already-loaded campaign series.
 * Pure — no I/O — so the payload shape is unit-testable on its own.
 */
export function buildNarrativePayload(
  rowsByCampaign: Map<string, InsightRow[]>,
  insightDate: string,
  cfg: BaselineConfig = DEFAULT_BASELINE_CONFIG,
  industry: string | null = null,
  targetCost: number | null = null,
): NarrativePayload {
  const campaigns = Array.from(rowsByCampaign.values())
    .filter(rows => rows.length > 0)
    .map(rows => buildCampaignNarrative(rows, insightDate, cfg, industry, targetCost))
    // Worst first; paused sinks to the bottom (rank -1).
    .sort((a, b) => VERDICT_RANK[b.verdict] - VERDICT_RANK[a.verdict])

  const overall = worstVerdict(campaigns.map(c => c.verdict))
  const allStopped = allLiveStalled(rowsByCampaign, campaigns, insightDate)

  return {
    overall_verdict: allStopped ? 'alert' : overall,
    headline: allStopped ? allStopped.headline : buildOverallHeadline(overall, campaigns),
    campaigns,
    evaluated: campaigns.length,
    generated_for: insightDate,
  }
}

/**
 * Evaluate one client's ad health for `insightDate` and upsert the narrative.
 * Degrades to {success:false} rather than throwing, matching the cron's
 * per-client isolation convention.
 */
export async function evaluateClientAdHealth(
  clientId: string,
  insightDate: string,
  cfg: BaselineConfig = DEFAULT_BASELINE_CONFIG,
): Promise<EvaluateResult> {
  try {
    const since = new Date(`${insightDate}T00:00:00Z`)
    since.setUTCDate(since.getUTCDate() - (HISTORY_DAYS - 1))
    const sinceStr = since.toISOString().slice(0, 10)

    const { data, error } = await supabaseAdmin
      .from('ad_daily_insights')
      .select('entity_id, entity_name, insight_date, ctr, cost_per_result, results, spend, impressions, frequency_7d, reach, video_thruplays, actions')
      .eq('client_id', clientId)
      .eq('level', 'campaign')
      .gte('insight_date', sinceStr)
      .lte('insight_date', insightDate)
      .order('insight_date', { ascending: true })

    if (error) return { success: false, error: error.message }

    const rawRows = (data ?? []) as RawInsightRow[]
    if (rawRows.length === 0) {
      return { success: true, insight_date: insightDate, overall_verdict: 'insufficient_history', campaigns_evaluated: 0 }
    }

    // Industry only picks the result noun in the copy (ads playbook, G11). A failed
    // read falls back to the neutral default words — never guessed from client name/ID.
    const { data: clientRow, error: industryError } = await supabaseAdmin
      .from('clients')
      .select('industry')
      .eq('id', clientId)
      .maybeSingle()
    if (industryError) {
      console.warn('[ads-strategy/evaluate] 读客户行业失败，文案改用中性词', { clientId, error: industryError.message })
    }
    const industry = (clientRow as { industry?: string | null } | null)?.industry ?? null

    // 读不到 / 没配目标或主结果 → 冷启动不判（loadOutcomeConfig 读失败返回空配置，不回落默认）
    const { config } = await loadOutcomeConfig(clientId)
    const targetCost = config.primary === null ? null : config.targetCostPerPrimary
    const campaignGoals = config.primary === null ? new Map<string, Set<string | null>>() : await loadCampaignGoals(clientId)
    const rows = rawRows.map(r => ({
      ...r,
      link_ctr: linkClickRate(r.actions, r.impressions),
      primary_results: primaryCountOf(config.primary, r, campaignGoalFor(campaignGoals.get(r.entity_id))),
    }))
    const payload = buildNarrativePayload(groupByCampaign(rows), insightDate, cfg, industry, targetCost)

    const { error: upsertError } = await supabaseAdmin
      .from('ad_health_narratives')
      .upsert(
        {
          client_id:       clientId,
          insight_date:    insightDate,
          overall_verdict: payload.overall_verdict,
          headline:        payload.headline,
          payload,
          updated_at:      new Date().toISOString(),
        },
        { onConflict: 'client_id,insight_date' },
      )

    if (upsertError) return { success: false, error: upsertError.message }

    return {
      success: true,
      insight_date: insightDate,
      overall_verdict: payload.overall_verdict,
      campaigns_evaluated: payload.evaluated,
    }
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : 'Unknown error' }
  }
}
