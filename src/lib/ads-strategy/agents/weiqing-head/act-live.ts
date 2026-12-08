/**
 * 卫青 · 主脑动手前读一眼：这家客户每个广告组现在的设置，加上主脑自己最近交过的单。只读。
 *
 * 只用来挑「能不能动、减到多少、今天还剩几处」；真正放不放行，内核会在服务端再读一遍、碰平台前再抓一次。
 * 读不全（报错、行数顶到上限）一律当读不到，不拿半份数据挑动作。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActKind, LiveAdset, LiveView, RecentAct } from './act-plan'

/** 往回看几天的快照（够覆盖每天一次的抓取） */
const LOOKBACK_DAYS = 3
const ROW_LIMIT = 5000
/** 主脑自己交过的单往回看多久：跟「设置多旧就不按它动」同一个窗口 */
const RECENT_ACT_HOURS = 36
const RECENT_ACT_LIMIT = 200
/** 主脑交单时写进 action_runs.triggered_by_ref 的开头（act.ts `submitRequestFor`） */
export const HEAD_TRIGGERED_BY_REF_PREFIX = 'ads-weiqing-head:'

const KIND_BY_ACTION_KEY: Readonly<Record<string, ActKind>> = { 'ads.pause_unit': 'pause', 'ads.cut_unit_budget': 'cut_budget' }

interface Row {
  entity_id: string
  ad_account_id: string
  effective_status: string | null
  budget_level: string | null
  daily_budget_minor: number | null
  capture_reason: string
  captured_at: string
}

interface RunRow {
  action_key: string
  input: unknown
  status: string
  created_at: string
}

/**
 * 每个组取最新一条。纯函数。
 * 快照只在「新出现 / 变了 / 当天第一次 / 消失了」时写行，所以不能按「最近一轮」数：同一轮里没变的组不会再写。
 * 最新一条是「消失了」的组（删了、归档了）直接去掉；设置够不够新由挑的那一步按时间判。
 */
export function liveFromRows(rows: readonly Row[]): LiveAdset[] {
  const latest = new Map<string, Row>()
  for (const r of rows) {
    const cur = latest.get(r.entity_id)
    if (!cur || Date.parse(r.captured_at) > Date.parse(cur.captured_at)) latest.set(r.entity_id, r)
  }
  return [...latest.values()]
    .filter(r => r.capture_reason !== 'disappeared')
    .map(r => ({
      id: r.entity_id,
      adAccountId: r.ad_account_id,
      status: r.effective_status,
      budgetLevel: r.budget_level,
      dailyBudgetMinor: r.daily_budget_minor,
      capturedAt: r.captured_at,
    }))
}

/** 主脑自己交过的单 → 哪个组、哪种、哪天的早报、现在什么状态。认不出的行直接丢（不是主脑的形状）。纯函数。 */
export function recentActsFromRuns(rows: readonly RunRow[]): RecentAct[] {
  const out: RecentAct[] = []
  for (const r of rows) {
    const kind = KIND_BY_ACTION_KEY[r.action_key]
    const input = r.input && typeof r.input === 'object' ? (r.input as Record<string, unknown>) : null
    const adsetId = input?.adset_id
    if (!kind || typeof adsetId !== 'string' || adsetId === '') continue
    const cycle = input?.cycle_date
    out.push({ adsetId, kind, status: r.status, cycleDate: typeof cycle === 'string' ? cycle : null, createdAt: r.created_at })
  }
  return out
}

export async function loadLiveAdsets(supabase: SupabaseClient, clientId: string, now: Date): Promise<LiveView> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabase
    .from('ad_entity_snapshots')
    .select('entity_id, ad_account_id, effective_status, budget_level, daily_budget_minor, capture_reason, captured_at')
    .eq('client_id', clientId)
    .eq('level', 'adset')
    .gte('captured_at', since)
    .order('captured_at', { ascending: false })
    .limit(ROW_LIMIT)
  if (error) return { ok: false, reason: `广告组快照读不到（${error.message.slice(0, 80)}）` }
  const rows = (data ?? []) as Row[]
  if (rows.length >= ROW_LIMIT) return { ok: false, reason: '广告组快照太多，一次读不全' }
  if (rows.length === 0) return { ok: false, reason: `近 ${LOOKBACK_DAYS} 天没有广告组快照` }

  const recentSince = new Date(now.getTime() - RECENT_ACT_HOURS * 3_600_000).toISOString()
  const runs = await supabase
    .from('action_runs')
    .select('action_key, input, status, created_at')
    .eq('client_id', clientId)
    .eq('triggered_by', 'agent')
    .like('triggered_by_ref', `${HEAD_TRIGGERED_BY_REF_PREFIX}%`)
    .in('action_key', Object.keys(KIND_BY_ACTION_KEY))
    .gte('created_at', recentSince)
    .order('created_at', { ascending: false })
    .limit(RECENT_ACT_LIMIT)
  if (runs.error) return { ok: false, reason: `读不到 AI 最近自己交过的单（${runs.error.message.slice(0, 80)}）` }
  const runRows = (runs.data ?? []) as RunRow[]
  if (runRows.length >= RECENT_ACT_LIMIT) return { ok: false, reason: 'AI 最近自己交过的单太多，一次读不全' }
  return { ok: true, adsets: liveFromRows(rows), recentActs: recentActsFromRuns(runRows) }
}
