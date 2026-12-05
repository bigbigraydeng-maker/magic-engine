/**
 * 卫青 · 主脑：每天早上读数。只读，不写任何表。
 *
 * 读五样：巡察最新那一行（问题 / 机会 / 单次成本 / 成绩单 / 合格客人）、这个月按广告结果算的目标卡、
 * 目标期和合格客人那段日子的每日花费、广告账户币种、广告线索跟进情况（读法同广告健康页）。
 *
 * 🔴 读失败一律写成 ok:false + 原因，交给消息说「没测成」，绝不拿 0 顶。
 * 🔴 巡察那一行太旧或读不到 → 今天不排建议（主脑不自己另跑一遍诊断，免得两套判断）。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { autoFetchMetricValue } from '@/lib/strategy/auto-fetch'
import { loadAdFollowup } from '@/lib/ads-strategy/war-map/followup-load'
import type { FollowupInput } from '@/lib/ads-strategy/war-map/types'
import { nzToday } from '../../promo-window'
import { ADS_ATTRIBUTABLE_METRIC_KEYS } from '../../portfolio/attributable-metric-keys'
import type { Diagnosis } from '../../portfolio/diagnostics/types'
import type { QualifiedBlock } from '../../portfolio/qualified-leads'
import type { ScorecardUnit } from '../../portfolio/scorecard'
import type { PatrolCostVerdict } from '../patrol-cost'
import { addDays, beforeGoalStartReason, type SpendFacts } from './progress'
import type { GoalCard, Measured } from './types'

const PAGE = 1000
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
  currency: Measured<string>
  patrol: PatrolView
  zeroSpendDay: string | null
  /** 广告线索跟进；读不到 = unreadable；考试不读 = null */
  followup: FollowupInput | null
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

/** 库里的数字列（numeric）有的读法会拿回文字，比如 "250"；一律先转成数再判断。 */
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

async function loadFollowup(supabase: SupabaseClient, clientId: string, now: Date): Promise<FollowupInput> {
  try {
    return await loadAdFollowup(supabase, clientId, now)
  } catch (err) {
    console.warn('[weiqing-head] followup unreadable', err instanceof Error ? err.message : String(err))
    return FOLLOWUP_UNREADABLE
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
  const [patrol, goal] = await Promise.all([loadPatrol(supabase, clientId, yesterday), loadGoal(supabase, clientId, today)])
  const [spendRead, followup] = await Promise.all([
    loadSpend(supabase, clientId, spendWindowStart(today, goal, patrol), yesterday),
    loadFollowup(supabase, clientId, now),
  ])
  const spend: Measured<SpendFacts> = spendRead.ok ? { ok: true, value: spendRead.value.facts } : fail(spendRead.reason)
  const through = dataThroughOf(patrol, spend)
  const dataThrough = through ?? yesterday
  const [resultsActual, currency] = await Promise.all([
    through === null
      ? Promise.resolve(fail<number>('巡察没出能用的一行、花费也读不到，不知道广告数据截到哪天'))
      : loadResultsActual(supabase, clientId, goal, dataThrough, now),
    loadCurrency(supabase, clientId, today, spendRead.ok ? spendRead.value.accounts : []),
  ])
  return { today, dataThrough, goal, resultsActual, spend, currency, patrol, zeroSpendDay: zeroSpendDayOf(goal, patrol, spend, yesterday), followup }
}
