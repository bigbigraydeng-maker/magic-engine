/**
 * 读「自动处理记录」：Kernel 动作记录 + 每步回执 + 前后各 7 天的日数据。
 * 只读数据库。不调平台、不写任何东西。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { accountDayKey } from '@/lib/ads-strategy/account-timezone'
import {
  ACTION_SPECS,
  AUTO_ACTION_KEYS,
  SHOWN_RUN_STATUSES,
  WINDOW_DAYS,
  adAccountOf,
  addDays,
  buildRecord,
  entityIdOf,
  type AutoActionRecord,
  type DailyRow,
  type RawRunRow,
  type RawStepRow,
} from './records'
import { UNDO_ACTION_KEY, UNDOABLE_KEYS } from './undo-plan'
import { undoViewOf, type UndoRunRow, type UndoView } from './undo-view'
import { listUndoHolds } from './undo-hold'

export const LOOKBACK_DAYS = 30
export const MAX_RUNS = 50
const PAGE_SIZE = 1000

export interface AutoActionsResult {
  readonly records: AutoActionRecord[]
  /** 最近 30 天的动作多于 MAX_RUNS 条，只列了最新的那些。 */
  readonly truncated: boolean
  /** 每条记录（按 runId）能不能撤回、撤到哪一步了。暂停整个系列等不在这里撤的，也给一句原因。 */
  readonly undo: Record<string, UndoView>
  /** 撤回之后改成「要人批」、等 PM 回「恢复」的那几类动作。 */
  readonly holds: UndoHoldView[]
}

export interface UndoHoldView {
  readonly actionKey: string
  readonly label: string
  readonly heldAt: string
}

async function pageAll<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  what: string,
): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await fetchPage(from, from + PAGE_SIZE - 1)
    if (error) throw new Error(`读${what}失败：${error.message}`)
    const rows = data ?? []
    out.push(...rows)
    if (rows.length < PAGE_SIZE) return out
  }
}

async function loadRuns(sb: SupabaseClient, clientId: string, since: string): Promise<RawRunRow[]> {
  const { data, error } = await sb.from('action_runs')
    .select('id, action_key, input, evidence, rationale, status, triggered_by, last_error, created_at, finished_at')
    .eq('client_id', clientId).in('action_key', AUTO_ACTION_KEYS).in('status', SHOWN_RUN_STATUSES)
    .gte('created_at', since).order('created_at', { ascending: false }).limit(MAX_RUNS + 1)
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

async function loadUndoRuns(sb: SupabaseClient, clientId: string, since: string): Promise<UndoRunRow[]> {
  const { data, error } = await sb.from('action_runs')
    .select('id, status, input, authorization_decision_id, triggered_by_ref, created_at, finished_at, last_error')
    .eq('client_id', clientId).eq('action_key', UNDO_ACTION_KEY)
    .gte('created_at', since).order('created_at', { ascending: false }).limit(200)
  if (error) throw new Error(`读撤回记录失败：${error.message}`)
  const rows: UndoRunRow[] = data ?? []
  return rows
}

async function loadHolds(sb: SupabaseClient, clientId: string): Promise<UndoHoldView[]> {
  const holds = await listUndoHolds(sb, clientId, UNDOABLE_KEYS)
  return holds.map(h => ({ actionKey: h.actionKey, label: ACTION_SPECS[h.actionKey]?.label ?? h.actionKey, heldAt: h.mark.held_at }))
}

/** 每个广告账户最新一次快照里的时区。读不到的账户不出现在结果里（调用方按 UTC 兜底，同 accountDayKey）。 */
async function loadTimezones(sb: SupabaseClient, accountIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (accountIds.length === 0) return out
  const { data, error } = await sb.from('ad_entity_snapshots')
    .select('ad_account_id, timezone_name, captured_at')
    .in('ad_account_id', accountIds).eq('level', 'account')
    .order('captured_at', { ascending: false }).limit(accountIds.length * 20)
  if (error) throw new Error(`读广告账户时区失败：${error.message}`)
  const rows: Array<{ ad_account_id: string; timezone_name: string | null }> = data ?? []
  for (const row of rows) {
    if (row.timezone_name && !out.has(row.ad_account_id)) out.set(row.ad_account_id, row.timezone_name)
  }
  return out
}

interface EntityKey { platform: string; level: string; entityId: string }

function keyOf(run: RawRunRow): EntityKey | null {
  const spec = ACTION_SPECS[run.action_key]
  const entityId = entityIdOf(run.action_key, run.input)
  return spec && entityId ? { platform: spec.platform, level: spec.level, entityId } : null
}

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
    const rows = await pageAll<DailyRow>((a, b) => sb.from('ad_daily_insights')
      .select('entity_id, insight_date, spend, leads, messaging_conversations, entity_name')
      .eq('client_id', clientId).eq('platform', platform).eq('level', level)
      .in('entity_id', ids).gte('insight_date', from)
      .order('insight_date', { ascending: true }).order('entity_id', { ascending: true }).range(a, b), '日数据')
    for (const row of rows) {
      const key = `${group}|${row.entity_id}`
      out.set(key, [...(out.get(key) ?? []), row])
    }
  }
  return out
}

/** 这个客户在这个平台上日数据拉到了的日期（系列级有行就算拉到了）。 */
async function loadCovered(sb: SupabaseClient, clientId: string, platforms: string[], from: string): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>()
  for (const platform of platforms) {
    const rows = await pageAll<{ insight_date: string }>((a, b) => sb.from('ad_daily_insights')
      .select('insight_date')
      .eq('client_id', clientId).eq('platform', platform).eq('level', 'campaign')
      .gte('insight_date', from).order('insight_date', { ascending: true }).range(a, b), '日数据覆盖')
    out.set(platform, new Set(rows.map(r => r.insight_date)))
  }
  return out
}

export async function loadAutoActions(
  clientId: string,
  sb: SupabaseClient,
  now = new Date(),
): Promise<AutoActionsResult> {
  const since = new Date(now.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString()
  const fetched = await loadRuns(sb, clientId, since)
  const runs = fetched.slice(0, MAX_RUNS)
  const steps = await loadSteps(sb, clientId, runs.map(r => r.id))
  const keys = runs.map(keyOf).filter((k): k is EntityKey => k !== null)
  // 时区最多差一天，往前多取一天保证改前窗口完整。
  const from = addDays(since.slice(0, 10), -(WINDOW_DAYS + 1))
  const daily = await loadDaily(sb, clientId, keys, from)
  const covered = await loadCovered(sb, clientId, [...new Set(keys.map(k => k.platform))], from)
  const accounts = [...new Set(runs.map(r => adAccountOf(r.input)).filter((a): a is string => a !== null))]
  const timezones = await loadTimezones(sb, accounts)
  const undoRuns = await loadUndoRuns(sb, clientId, since)
  const undo: Record<string, UndoView> = {}
  const records: AutoActionRecord[] = []
  for (const run of runs) {
    const key = keyOf(run)
    const account = adAccountOf(run.input)
    const tz = account ? timezones.get(account) ?? null : null
    const record = buildRecord({
      run,
      steps: steps.filter(s => s.run_id === run.id),
      daily: key ? daily.get(`${key.platform}|${key.level}|${key.entityId}`) ?? [] : [],
      covered: key ? covered.get(key.platform) ?? new Set() : new Set(),
      dayOf: (iso) => accountDayKey(tz, new Date(iso)),
      now,
    })
    if (!record) continue
    records.push(record)
    undo[run.id] = undoViewOf(run, steps.filter(s => s.run_id === run.id), undoRuns)
  }
  return { records, truncated: fetched.length > MAX_RUNS, undo, holds: await loadHolds(sb, clientId) }
}
