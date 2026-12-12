/**
 * 卫青 · 主脑：每天早上读数。只读，不写任何表。
 *
 * 读这几样：巡察最新那一行（问题 / 机会 / 单次成本 / 成绩单 / 合格客人）、这个月按广告结果算的目标卡、
 * 这家客户的框（库里的客户配置）、目标期和合格客人那段日子的每日花费（全客户按系列合计 + 按组）、
 * 花过钱的组各是哪种广告（组的设置快照，判法同成绩单）、广告账户币种、广告线索跟进情况（读法同广告健康页）。
 *
 * 🔴 读失败一律写成 ok:false + 原因，交给消息说「没测成」，绝不拿 0 顶。
 * 🔴 巡察那一行太旧或读不到 → 今天不排建议（主脑不自己另跑一遍诊断，免得两套判断）。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { autoFetchMetricValue } from '@/lib/strategy/auto-fetch'
import { loadAdFollowupDetail } from '@/lib/ads-strategy/war-map/followup-load'
import { fetchSpendByChannelResult, loadGoogleAdsCreds } from '@/lib/google-ads/client'
import { resolveCustomerId } from '@/lib/google-ads/creds-loader'
import type { FollowupInput } from '@/lib/ads-strategy/war-map/types'
import { loadClientAdsFrame, type ClientAdsFrame } from '../../frame/client-frame'
import { nzToday } from '../../promo-window'
import { ADS_ATTRIBUTABLE_METRIC_KEYS } from '../../portfolio/attributable-metric-keys'
import type { Diagnosis } from '../../portfolio/diagnostics/types'
import type { QualifiedBlock } from '../../portfolio/qualified-leads'
import type { ScorecardUnit } from '../../portfolio/scorecard'
import { resolveCoreMetric } from '../../rules/core-metric'
import type { PatrolCostVerdict } from '../patrol-cost'
import { isPageLikesGoal, pageLikesOf } from '../../rules/page-likes-result'
import { addDays, beforeGoalStartReason, type AdsetSpendFacts, type AdsetType, type GoogleChannelSpendFacts, type PageLikesFacts, type SpendFacts } from './progress'
import type { GoalCard, Measured } from './types'

const PAGE = 1000
const ID_CHUNK = 100
/** 合格客人窗口约 30 天，多读一点保证花费盖得住 */
const SPEND_LOOKBACK_DAYS = 40
const CURRENCY_LOOKBACK_DAYS = 30
const MIGRATION_PLACEHOLDER = '[Migration] Unassigned Backlog'

export interface PatrolView {
  usable: boolean
  date: string | null
  /** 不新鲜 / 读不到时的一句话；新鲜 = null */
  note: string | null
  completeness: 'complete' | 'partial' | null
  problems: Diagnosis[]
  opportunities: Diagnosis[]
  patrolCost: PatrolCostVerdict | null
  units: ScorecardUnit[]
  qualified: Measured<QualifiedBlock>
}

export interface HeadFacts {
  today: string
  dataThrough: string
  goal: Measured<GoalCard>
  resultsActual: Measured<number>
  spend: Measured<SpendFacts>
  /** 按组的每天花费（「每个合格客人花了」的分子要按组的结果种类配） */
  adsetSpend: Measured<AdsetSpendFacts>
  /** 花过钱的组、合格客人那块里的组，各是哪种广告 */
  adsetTypes: Measured<Record<string, AdsetType>>
  /** 涨粉组的每天花费和新增粉丝；没有涨粉组（或考试不读）= null / 不写 */
  pageLikes?: Measured<PageLikesFacts> | null
  /** 这家客户的框；没配 = null */
  frame: Measured<ClientAdsFrame | null>
  currency: Measured<string>
  patrol: PatrolView
  zeroSpendDay: string | null
  /** 广告线索跟进；读不到 = unreadable；考试不读 = null */
  followup: FollowupInput | null
  /** 谷歌这个月按系列类型的花费；框里没有谷歌那两样（或考试不读）= null / 不写 */
  googleSpend?: Measured<GoogleChannelSpendFacts> | null
}

const fail = <T>(reason: string): Measured<T> => ({ ok: false, reason })

function mmdd(iso: string): string {
  return iso.slice(5)
}

function emptyPatrol(note: string, date: string | null): PatrolView {
  return { usable: false, date, note, completeness: null, problems: [], opportunities: [], patrolCost: null, units: [], qualified: fail(note) }
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : []
}

function qualifiedFrom(scorecard: unknown): Measured<QualifiedBlock> {
  if (!scorecard || typeof scorecard !== 'object') return fail('巡察这一行没带成绩单')
  if ('error' in scorecard) return fail(`成绩单没算成：${String((scorecard as { error: unknown }).error).slice(0, 80)}`)
  const q = (scorecard as { qualified?: unknown }).qualified
  if (!q || typeof q !== 'object') return fail('巡察这一行没带合格客人那块')
  if ('error' in q) return fail(`合格客人没读成：${String((q as { error: unknown }).error).slice(0, 80)}`)
  return { ok: true, value: q as QualifiedBlock }
}

/** 把巡察那一行拆成主脑要的几块。payload 是库里的 JSON，逐块防御。纯函数。 */
export function patrolFromRow(row: { date: string; payload: unknown; data_completeness: unknown } | null, yesterday: string): PatrolView {
  if (!row) return emptyPatrol('巡察还没出过结果', null)
  const dayBefore = addDays(yesterday, -1)
  if (row.date > yesterday) return emptyPatrol(`巡察最新一行的日期（${mmdd(row.date)}）比昨天还新，对不上`, row.date)
  if (row.date !== yesterday && row.date !== dayBefore) return emptyPatrol(`巡察最新一行是 ${mmdd(row.date)} 的，太旧了`, row.date)
  const p = (row.payload ?? {}) as Record<string, unknown>
  const completeness = row.data_completeness === 'complete' || row.data_completeness === 'partial' ? row.data_completeness : null
  const notes = [
    row.date === yesterday ? null : `巡察今天还没出新的一行，用的是 ${mmdd(row.date)} 的`,
    completeness === 'partial' ? '巡察这一行数据不齐，有的数可能偏少' : null,
  ].filter((n): n is string => n !== null)
  const scorecard = p.scorecard as { units?: unknown } | undefined
  const units = scorecard && !('error' in scorecard) ? asArray<ScorecardUnit>(scorecard.units) : []
  const cost = p.patrolCost as PatrolCostVerdict | undefined
  return {
    usable: true,
    date: row.date,
    note: notes.length > 0 ? notes.join('；') : null,
    completeness,
    problems: asArray<Diagnosis>(p.problems),
    opportunities: asArray<Diagnosis>(p.opportunities),
    patrolCost: cost && typeof cost === 'object' && Array.isArray(cost.flags) ? cost : null,
    units,
    qualified: qualifiedFrom(p.scorecard),
  }
}

async function loadPatrol(supabase: SupabaseClient, clientId: string, yesterday: string): Promise<PatrolView> {
  const { data, error } = await supabase
    .from('ads_growth_states')
    .select('date, payload, data_completeness')
    .eq('client_id', clientId)
    .order('date', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return emptyPatrol(`巡察结果读不到（${error.message.slice(0, 80)}）`, null)
  return patrolFromRow(data as { date: string; payload: unknown; data_completeness: unknown } | null, yesterday)
}

interface GoalDbRow {
  id: string
  title: string
  status: string
  primary_metric_key: string
  primary_metric_label: string | null
  baseline_value: Numeric
  target_value: Numeric
  target_direction: string | null
  period_start: string
  period_end: string
  budget_amount: Numeric
  budget_currency: string | null
}

/** 库里的数字列（numeric）有的读法会拿回文字，比如 "80"；一律先转成数再判断。 */
type Numeric = number | string | null

function toNumber(v: Numeric): number | null {
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

const positive = (v: Numeric) => (toNumber(v) ?? 0) > 0

/** 从今天覆盖到的目标卡里挑一张按广告结果算的：生效中优先，其次最新的草稿。纯函数。 */
export function pickGoalCard(rows: readonly GoalDbRow[]): Measured<GoalCard> {
  const eligible = rows.filter(
    r => r.title !== MIGRATION_PLACEHOLDER && ADS_ATTRIBUTABLE_METRIC_KEYS.has(r.primary_metric_key)
      && r.target_direction !== 'decrease' && positive(r.target_value),
  )
  const chosen = eligible.find(r => r.status === 'active') ?? eligible.find(r => r.status === 'draft')
  if (!chosen) return fail('这个月没有按广告结果（留资或开聊）算的目标卡')
  return {
    ok: true,
    value: {
      id: chosen.id,
      title: chosen.title,
      status: chosen.status === 'active' ? 'active' : 'draft',
      metricKey: chosen.primary_metric_key,
      metricLabel: chosen.primary_metric_label ?? chosen.primary_metric_key,
      baseline: toNumber(chosen.baseline_value) ?? 0,
      target: toNumber(chosen.target_value) as number,
      periodStart: chosen.period_start,
      periodEnd: chosen.period_end,
      budget: toNumber(chosen.budget_amount),
      budgetCurrency: chosen.budget_currency,
    },
  }
}

async function loadGoal(supabase: SupabaseClient, clientId: string, today: string): Promise<Measured<GoalCard>> {
  const { data, error } = await supabase
    .from('goals')
    .select('id, title, status, primary_metric_key, primary_metric_label, baseline_value, target_value, target_direction, period_start, period_end, budget_amount, budget_currency')
    .eq('client_id', clientId)
    .in('status', ['active', 'draft'])
    .lte('period_start', today)
    .gte('period_end', today)
    .order('created_at', { ascending: false })
  if (error) return fail(`目标卡读不到（${error.message.slice(0, 80)}）`)
  return pickGoalCard((data ?? []) as GoalDbRow[])
}

async function loadResultsActual(supabase: SupabaseClient, clientId: string, goal: Measured<GoalCard>, dataThrough: string, now: Date): Promise<Measured<number>> {
  if (!goal.ok) return fail(goal.reason)
  const g = goal.value
  if (dataThrough < g.periodStart) return fail(beforeGoalStartReason(g.periodStart, dataThrough, nzToday(now.getTime())))
  const end = dataThrough < g.periodEnd ? dataThrough : g.periodEnd
  const r = await autoFetchMetricValue(supabase, clientId, g.metricKey, { goalPeriod: { period_start: g.periodStart, period_end: end }, now })
  return r.ok ? { ok: true, value: r.value } : fail(`广告结果读不到（${r.reason.slice(0, 100)}）`)
}

interface SpendRead { facts: SpendFacts; accounts: string[] }

async function loadSpend(supabase: SupabaseClient, clientId: string, from: string, to: string): Promise<Measured<SpendRead>> {
  const byDay: Record<string, number> = {}
  const accounts = new Set<string>()
  for (let a = 0; ; a += PAGE) {
    const { data, error } = await supabase
      .from('ad_daily_insights')
      .select('ad_account_id, entity_id, insight_date, spend')
      .eq('client_id', clientId)
      .eq('level', 'campaign')
      .gte('insight_date', from)
      .lte('insight_date', to)
      .order('insight_date', { ascending: true })
      .order('entity_id', { ascending: true })
      .range(a, a + PAGE - 1)
    if (error) return fail(`每日花费读不到（${error.message.slice(0, 80)}）`)
    const page = (data ?? []) as Array<{ ad_account_id: string; insight_date: string; spend: number | string | null }>
    for (const r of page) {
      byDay[r.insight_date] = Math.round(((byDay[r.insight_date] ?? 0) + Number(r.spend ?? 0)) * 100) / 100
      accounts.add(r.ad_account_id)
    }
    if (page.length < PAGE) break
  }
  return { ok: true, value: { facts: { from, to, byDay }, accounts: [...accounts] } }
}

/** 按组的每天花费（只读）。老版 ME 的广告日报只有脸书一家在写，按组和按系列逐日对得上。 */
async function loadAdsetSpend(supabase: SupabaseClient, clientId: string, from: string, to: string): Promise<Measured<AdsetSpendFacts>> {
  const byAdset: Record<string, Record<string, number>> = {}
  for (let a = 0; ; a += PAGE) {
    const { data, error } = await supabase
      .from('ad_daily_insights')
      .select('entity_id, insight_date, spend')
      .eq('client_id', clientId)
      .eq('level', 'adset')
      .gte('insight_date', from)
      .lte('insight_date', to)
      .order('insight_date', { ascending: true })
      .order('entity_id', { ascending: true })
      .range(a, a + PAGE - 1)
    if (error) return fail(`按组的每日花费读不到（${error.message.slice(0, 80)}）`)
    const page = (data ?? []) as Array<{ entity_id: string; insight_date: string; spend: number | string | null }>
    for (const r of page) {
      const days = (byAdset[r.entity_id] ??= {})
      days[r.insight_date] = Math.round(((days[r.insight_date] ?? 0) + Number(r.spend ?? 0)) * 100) / 100
    }
    if (page.length < PAGE) break
  }
  return { ok: true, value: { from, to, byAdset } }
}

/** 要判种类的组：这段日子花过钱的，加上合格客人那块里按组记的。纯函数。 */
export function adsetIdsToType(adsetSpend: Measured<AdsetSpendFacts>, patrol: PatrolView): string[] {
  const ids = new Set<string>()
  if (adsetSpend.ok) {
    for (const [id, days] of Object.entries(adsetSpend.value.byAdset)) if (Object.values(days).some(v => v > 0)) ids.add(id)
  }
  if (patrol.qualified.ok) for (const r of patrol.qualified.value.rows) if (r.level === 'adset') ids.add(r.id)
  return [...ids].sort()
}

interface AdsetSnapshotRow {
  entity_id: string
  campaign_id: string | null
  destination_type: string | null
  optimization_goal: string | null
}

/** 每个组取最新一条带设置的快照，按它自己的目的地和优化目标判种类（判法同成绩单）。纯函数。 */
export function adsetTypesFrom(rows: readonly AdsetSnapshotRow[], clientPrimary: 'lead' | 'messaging_started' | null): Record<string, AdsetType> {
  const out: Record<string, AdsetType> = {}
  for (const r of rows) {
    if (out[r.entity_id]) continue
    // 「消失了」那种快照不带设置，跳过，用再早一条
    if (r.destination_type === null && r.optimization_goal === null) continue
    out[r.entity_id] = {
      campaignId: r.campaign_id,
      resultType: resolveCoreMetric({ destinationType: r.destination_type, optimizationGoal: r.optimization_goal, clientPrimary }),
      ...(isPageLikesGoal(r.optimization_goal) ? { pageLikes: true as const } : {}),
    }
  }
  return out
}

/** 判种类时认出来的涨粉组。纯函数。 */
export function pageLikesAdsetIds(types: Measured<Record<string, AdsetType>>): string[] {
  if (!types.ok) return []
  return Object.entries(types.value).filter(([, t]) => t.pageLikes === true).map(([id]) => id).sort()
}

/** 涨粉组每天的花费和 Meta 报的主页新增粉丝（动作里的 like）。没有涨粉组 = null，不查库。 */
async function loadPageLikes(supabase: SupabaseClient, clientId: string, adsetIds: readonly string[], from: string, to: string): Promise<Measured<PageLikesFacts> | null> {
  if (adsetIds.length === 0) return null
  const byAdset: PageLikesFacts['byAdset'] = {}
  for (let a = 0; ; a += PAGE) {
    const { data, error } = await supabase
      .from('ad_daily_insights')
      .select('entity_id, insight_date, spend, actions')
      .eq('client_id', clientId)
      .eq('level', 'adset')
      .in('entity_id', [...adsetIds])
      .gte('insight_date', from)
      .lte('insight_date', to)
      .order('insight_date', { ascending: true })
      .order('entity_id', { ascending: true })
      .range(a, a + PAGE - 1)
    if (error) return fail(`涨粉组的每日数据读不到（${error.message.slice(0, 80)}）`)
    const page = (data ?? []) as Array<{ entity_id: string; insight_date: string; spend: number | string | null; actions: unknown }>
    for (const r of page) {
      const actions = Array.isArray(r.actions) ? (r.actions as Array<{ action_type: string; value: string }>) : null
      const days = (byAdset[r.entity_id] ??= {})
      days[r.insight_date] = { spend: Math.round(Number(r.spend ?? 0) * 100) / 100, likes: pageLikesOf(actions) }
    }
    if (page.length < PAGE) break
  }
  return { ok: true, value: { from, to, byAdset } }
}

/** 客户配的主结果：只在「私信里的表单」这种两可的组上用来消歧（同成绩单）。读不到就不消歧。 */
async function loadClientPrimary(supabase: SupabaseClient, clientId: string): Promise<'lead' | 'messaging_started' | null> {
  const { data, error } = await supabase.from('ad_strategy_configs').select('primary_result').eq('client_id', clientId).maybeSingle()
  if (error) return null
  const p = (data as { primary_result?: unknown } | null)?.primary_result
  return p === 'lead' || p === 'messaging_started' ? p : null
}

async function loadAdsetTypes(supabase: SupabaseClient, clientId: string, adsetIds: readonly string[], since: string): Promise<Measured<Record<string, AdsetType>>> {
  if (adsetIds.length === 0) return { ok: true, value: {} }
  const primary = await loadClientPrimary(supabase, clientId)
  const rows: AdsetSnapshotRow[] = []
  for (let i = 0; i < adsetIds.length; i += ID_CHUNK) {
    const ids = adsetIds.slice(i, i + ID_CHUNK)
    for (let a = 0; ; a += PAGE) {
      const { data, error } = await supabase
        .from('ad_entity_snapshots')
        .select('entity_id, campaign_id, destination_type, optimization_goal, captured_at')
        .eq('client_id', clientId)
        .eq('level', 'adset')
        .in('entity_id', ids)
        .gte('captured_at', `${since}T00:00:00Z`)
        .order('captured_at', { ascending: false })
        .order('entity_id', { ascending: true })
        .range(a, a + PAGE - 1)
      if (error) return fail(`组的设置快照读不到（${error.message.slice(0, 80)}）`)
      const page = (data ?? []) as AdsetSnapshotRow[]
      rows.push(...page)
      if (page.length < PAGE) break
    }
  }
  return { ok: true, value: adsetTypesFrom(rows, primary) }
}

async function loadCurrency(supabase: SupabaseClient, clientId: string, today: string, spendAccounts: readonly string[]): Promise<Measured<string>> {
  const { data, error } = await supabase
    .from('ad_entity_snapshots')
    .select('ad_account_id, currency, captured_at')
    .eq('client_id', clientId)
    .eq('level', 'account')
    .gte('captured_at', `${addDays(today, -CURRENCY_LOOKBACK_DAYS)}T00:00:00Z`)
    .order('captured_at', { ascending: false })
    .limit(500)
  if (error) return fail(`广告账户币种读不到（${error.message.slice(0, 80)}）`)
  return pickCurrency((data ?? []) as Array<{ ad_account_id: string; currency: string | null }>, spendAccounts)
}

/** 每个账户取最新一条快照的币种；花过钱的账户都要有币种且一致。纯函数。 */
export function pickCurrency(rows: ReadonlyArray<{ ad_account_id: string; currency: string | null }>, spendAccounts: readonly string[]): Measured<string> {
  const latest = new Map<string, string | null>()
  for (const r of rows) if (!latest.has(r.ad_account_id)) latest.set(r.ad_account_id, r.currency)
  const wanted = spendAccounts.length > 0 ? spendAccounts : [...latest.keys()]
  if (wanted.length === 0) return fail('近 30 天没有广告账户快照，不知道币种')
  const missing = wanted.filter(id => !latest.get(id))
  if (missing.length > 0) return fail(`有 ${missing.length} 个花过钱的广告账户读不到币种`)
  const set = new Set(wanted.map(id => latest.get(id) as string))
  if (set.size > 1) return fail(`广告账户币种不一样（${[...set].join('、')}），合计不了`)
  return { ok: true, value: [...set][0] }
}

/** 昨天在目标期内、巡察数据齐、全客户花费读到是 0 → 那一天。纯函数。 */
export function zeroSpendDayOf(goal: Measured<GoalCard>, patrol: PatrolView, spend: Measured<SpendFacts>, yesterday: string): string | null {
  if (!goal.ok || !spend.ok || !patrol.usable) return null
  if (patrol.date !== yesterday || patrol.completeness !== 'complete') return null
  if (yesterday < goal.value.periodStart || yesterday > goal.value.periodEnd) return null
  return (spend.value.byDay[yesterday] ?? 0) === 0 ? yesterday : null
}

function spendWindowStart(today: string, goal: Measured<GoalCard>, patrol: PatrolView): string {
  const starts = [addDays(today, -SPEND_LOOKBACK_DAYS)]
  if (goal.ok) starts.push(goal.value.periodStart)
  if (patrol.qualified.ok) starts.push(patrol.qualified.value.window.start)
  return starts.sort()[0]
}

const FOLLOWUP_UNREADABLE: FollowupInput = { unreadable: true, groups: [], inWindow: 0, outsideWindow: 0, rateWithin24h: null }

/**
 * 还在等的那几位里，留资之后 AI 已经发过目录信的有几个（发出去或结果未知都算发过）。读不到 = null。
 * 只数人头，名字和编号都不往外带。
 */
async function countAiCatalogue(supabase: SupabaseClient, clientId: string, waiting: ReadonlyArray<{ contactId: string; leadAt: string }>): Promise<number | null> {
  if (waiting.length === 0) return 0
  const leadAt = new Map(waiting.map(w => [w.contactId, Date.parse(w.leadAt)]))
  const ids = [...leadAt.keys()]
  const got = new Set<string>()
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error } = await supabase
      .from('crm_email_send_receipts')
      .select('contact_id, created_at, template_key')
      .eq('client_id', clientId)
      .in('contact_id', ids.slice(i, i + ID_CHUNK))
      .in('outcome', ['sent', 'unknown'])
    if (error) {
      console.warn('[weiqing-head] catalogue receipts unreadable', error.message)
      return null
    }
    for (const r of (data ?? []) as Array<{ contact_id: string; created_at: string; template_key: string | null }>) {
      if (!r.template_key?.startsWith('catalogue')) continue
      const lead = leadAt.get(r.contact_id)
      if (lead !== undefined && Number.isFinite(lead) && Date.parse(r.created_at) >= lead) got.add(r.contact_id)
    }
  }
  return got.size
}

async function loadFollowup(supabase: SupabaseClient, clientId: string, now: Date): Promise<FollowupInput> {
  try {
    const { input, waiting } = await loadAdFollowupDetail(supabase, clientId, now)
    return { ...input, aiCatalogue: await countAiCatalogue(supabase, clientId, waiting) }
  } catch (err) {
    console.warn('[weiqing-head] followup unreadable', err instanceof Error ? err.message : String(err))
    return FOLLOWUP_UNREADABLE
  }
}

/**
 * 谷歌这个月（1 号到数据截止日）按系列类型的花费，当场问谷歌接口，只读。
 * 框里没有谷歌那两样 = null（不读）。接口、账户、钥匙任何一步不通都写原因，绝不当 0。
 */
async function loadGoogleMonthSpend(
  supabase: SupabaseClient,
  clientId: string,
  frame: Measured<ClientAdsFrame | null>,
  today: string,
  dataThrough: string,
): Promise<Measured<GoogleChannelSpendFacts> | null> {
  if (!frame.ok || !frame.value?.monthlyCap) return null
  if (!frame.value.monthlyCap.channels.some(c => c !== 'meta')) return null
  const monthStart = `${today.slice(0, 8)}01`
  if (dataThrough < monthStart) return null
  try {
    const { customer_id } = await resolveCustomerId(supabase, clientId)
    if (!customer_id) return fail('这家客户的谷歌广告账户没接进 ME')
    const creds = loadGoogleAdsCreds(customer_id)
    if (!creds) return fail('服务器没配谷歌广告接口')
    const r = await fetchSpendByChannelResult(creds, monthStart, dataThrough)
    if (!r.ok) return fail(`谷歌广告接口没读成：${r.reason.slice(0, 80)}`)
    return { ok: true, value: r.spend }
  } catch (err) {
    return fail(`谷歌广告接口没读成：${(err instanceof Error ? err.message : String(err)).slice(0, 80)}`)
  }
}

/**
 * 广告数据截至哪天。巡察那一行能用就跟它对齐（同一次拉数）；
 * 巡察不能用时，用花费里真有数据的最后一天——不能直接写「昨天」，不然拉数停了的那几天会被当成 0。
 * 两样都没有 → null（不知道截到哪天，结果就不数）。纯函数。
 */
export function dataThroughOf(patrol: PatrolView, spend: Measured<SpendFacts>): string | null {
  if (patrol.usable && patrol.date) return patrol.date
  if (!spend.ok) return null
  const days = Object.keys(spend.value.byDay).sort()
  return days.length > 0 ? days[days.length - 1] : null
}

export async function loadHeadFacts(supabase: SupabaseClient, clientId: string, now: Date): Promise<HeadFacts> {
  const today = nzToday(now.getTime())
  const yesterday = addDays(today, -1)
  const [patrol, goal, frame] = await Promise.all([
    loadPatrol(supabase, clientId, yesterday),
    loadGoal(supabase, clientId, today),
    loadClientAdsFrame(supabase, clientId, now),
  ])
  const from = spendWindowStart(today, goal, patrol)
  const [spendRead, adsetSpend, followup] = await Promise.all([
    loadSpend(supabase, clientId, from, yesterday),
    loadAdsetSpend(supabase, clientId, from, yesterday),
    loadFollowup(supabase, clientId, now),
  ])
  const spend: Measured<SpendFacts> = spendRead.ok ? { ok: true, value: spendRead.value.facts } : fail(spendRead.reason)
  const through = dataThroughOf(patrol, spend)
  const dataThrough = through ?? yesterday
  const [resultsActual, currency, adsetTypes] = await Promise.all([
    through === null
      ? Promise.resolve(fail<number>('巡察没出能用的一行、花费也读不到，不知道广告数据截到哪天'))
      : loadResultsActual(supabase, clientId, goal, dataThrough, now),
    loadCurrency(supabase, clientId, today, spendRead.ok ? spendRead.value.accounts : []),
    loadAdsetTypes(supabase, clientId, adsetIdsToType(adsetSpend, patrol), from),
  ])
  const [pageLikes, googleSpend] = await Promise.all([
    loadPageLikes(supabase, clientId, pageLikesAdsetIds(adsetTypes), from, yesterday),
    loadGoogleMonthSpend(supabase, clientId, frame, today, dataThrough),
  ])
  return {
    today, dataThrough, goal, resultsActual, spend, adsetSpend, adsetTypes, ...(pageLikes ? { pageLikes } : {}), ...(googleSpend ? { googleSpend } : {}), frame, currency, patrol,
    zeroSpendDay: zeroSpendDayOf(goal, patrol, spend, yesterday), followup,
  }
}
