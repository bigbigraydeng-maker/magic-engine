/**
 * 读「自动处理记录」：Kernel 动作记录 + 每步回执 + 前后各 7 天的日数据。
 * 只读数据库。不调平台、不写任何东西。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  ACTION_SPECS,
  AUTO_ACTION_KEYS,
  SHOWN_RUN_STATUSES,
  WINDOW_DAYS,
  addDays,
  buildRecord,
  entityIdOf,
  nzDate,
  type AutoActionRecord,
  type DailyRow,
  type RawRunRow,
  type RawStepRow,
} from './records'

export const LOOKBACK_DAYS = 30
const MAX_RUNS = 50

async function loadRuns(sb: SupabaseClient, clientId: string, since: string): Promise<RawRunRow[]> {
  const { data, error } = await sb.from('action_runs')
    .select('id, action_key, input, evidence, rationale, status, triggered_by, last_error, created_at, finished_at')
    .eq('client_id', clientId).in('action_key', AUTO_ACTION_KEYS).in('status', SHOWN_RUN_STATUSES)
    .gte('created_at', since).order('created_at', { ascending: false }).limit(MAX_RUNS)
  if (error) throw new Error(`读动作记录失败：${error.message}`)
  const rows: RawRunRow[] = data ?? []
  return rows
}

async function loadSteps(sb: SupabaseClient, clientId: string, runIds: string[]): Promise<RawStepRow[]> {
  if (runIds.length === 0) return []
  const { data, error } = await sb.from('action_run_steps')
    .select('run_id, step_key, status, output, verification')
    .eq('client_id', clientId).in('run_id', runIds)
  if (error) throw new Error(`读动作回执失败：${error.message}`)
  const rows: RawStepRow[] = data ?? []
  return rows
}

interface EntityKey { platform: string; level: string; entityId: string }

function groupKeys(keys: EntityKey[]): Map<string, string[]> {
  const groups = new Map<string, string[]>()
  for (const k of keys) {
    const g = `${k.platform}|${k.level}`
    const ids = groups.get(g) ?? []
    if (!ids.includes(k.entityId)) ids.push(k.entityId)
    groups.set(g, ids)
  }
  return groups
}

async function loadDaily(sb: SupabaseClient, clientId: string, keys: EntityKey[], from: string): Promise<Map<string, DailyRow[]>> {
  const out = new Map<string, DailyRow[]>()
  for (const [group, ids] of groupKeys(keys)) {
    const [platform, level] = group.split('|')
    const { data, error } = await sb.from('ad_daily_insights')
      .select('entity_id, insight_date, spend, results, entity_name')
      .eq('client_id', clientId).eq('platform', platform).eq('level', level)
      .in('entity_id', ids).gte('insight_date', from).order('insight_date', { ascending: true })
    if (error) throw new Error(`读日数据失败：${error.message}`)
    const rows: DailyRow[] = data ?? []
    for (const row of rows) {
      const key = `${group}|${row.entity_id}`
      out.set(key, [...(out.get(key) ?? []), row])
    }
  }
  return out
}

function keyOf(run: RawRunRow): EntityKey | null {
  const spec = ACTION_SPECS[run.action_key]
  const entityId = entityIdOf(run.action_key, run.input)
  return spec && entityId ? { platform: spec.platform, level: spec.level, entityId } : null
}

export async function loadAutoActions(
  clientId: string,
  sb: SupabaseClient,
  now = new Date(),
): Promise<AutoActionRecord[]> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString()
  const runs = await loadRuns(sb, clientId, since)
  const steps = await loadSteps(sb, clientId, runs.map(r => r.id))
  const keys = runs.map(keyOf).filter((k): k is EntityKey => k !== null)
  const daily = await loadDaily(sb, clientId, keys, addDays(nzDate(since), -WINDOW_DAYS))
  const today = nzDate(now.toISOString())
  const records: AutoActionRecord[] = []
  for (const run of runs) {
    const key = keyOf(run)
    const rows = key ? daily.get(`${key.platform}|${key.level}|${key.entityId}`) ?? [] : []
    const record = buildRecord({ run, steps: steps.filter(s => s.run_id === run.id), daily: rows, today })
    if (record) records.push(record)
  }
  return records
}
