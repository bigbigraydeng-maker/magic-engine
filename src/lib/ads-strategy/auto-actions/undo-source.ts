/**
 * 读撤回要用的源动作：那条 Kernel 记录 + 它的每步回执 + 针对它的撤回有几条在路上。
 * 只读数据库，按 client_id 收口（别的客户的记录读不到，也就撤不了）。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { entityIdOf, type RawRunRow, type RawStepRow } from './records'
import { LIVE_UNDO_STATUSES, UNDO_ACTION_KEY, planUndo, type PausedBudgetFact, type UndoPlanResult } from './undo-plan'

export interface UndoSource {
  readonly run: RawRunRow
  readonly steps: RawStepRow[]
  readonly liveUndoCount: number
  /** 暂停广告组那条：暂停前那一刻（源记录 snapshot_pre 步抓的快照）这个组的日预算。别的动作 = 'unchecked'。 */
  readonly pausedBudget: PausedBudgetFact
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/**
 * 暂停那会儿这个组的日预算：读源记录自己 snapshot_pre 步抓的 kernel_pre 快照
 * （抓取时间在这条记录开始之后、snapshot_pre 步记下的时间之前）。读不到 = 'missing'，上层就不撤。
 */
async function loadPausedBudget(
  sb: SupabaseClient,
  clientId: string,
  run: RawRunRow,
  steps: readonly RawStepRow[],
): Promise<PausedBudgetFact> {
  if (run.action_key !== 'ads.pause_unit') return 'unchecked'
  const adsetId = entityIdOf(run.action_key, run.input)
  const pre = steps.find(s => s.step_key === 'snapshot_pre')?.output
  const until = textOf((pre as { snapshotted_at?: unknown } | null | undefined)?.snapshotted_at) ?? run.finished_at
  if (!adsetId || !until) return 'missing'
  const { data, error } = await sb.from('ad_entity_snapshots')
    .select('daily_budget_minor, captured_at')
    .eq('client_id', clientId).eq('level', 'adset').eq('entity_id', adsetId)
    .eq('capture_reason', 'kernel_pre')
    .gte('captured_at', run.created_at).lte('captured_at', until)
    .order('captured_at', { ascending: false }).limit(1)
  if (error) throw new Error(`读暂停那会儿的日预算失败：${error.message}`)
  const rows: Array<{ daily_budget_minor: number | null }> = data ?? []
  const row = rows[0]
  if (!row) return 'missing'
  const cents = row.daily_budget_minor
  if (cents !== null && (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents < 0)) return 'missing'
  return { cents }
}

export async function loadUndoSource(
  sb: SupabaseClient,
  clientId: string,
  sourceRunId: string,
  /** 执行中的那条撤回自己不算「已经在撤」。 */
  exceptUndoRunId: string | null = null,
): Promise<UndoSource | null> {
  const { data: runData, error: runError } = await sb.from('action_runs')
    .select('id, action_key, input, evidence, rationale, status, triggered_by, last_error, created_at, finished_at')
    .eq('client_id', clientId).eq('id', sourceRunId).maybeSingle()
  if (runError) throw new Error(`读要撤回的那条记录失败：${runError.message}`)
  const run: RawRunRow | null = runData ?? null
  if (!run) return null
  const { data: stepData, error: stepError } = await sb.from('action_run_steps')
    .select('run_id, step_key, status, output, verification')
    .eq('client_id', clientId).eq('run_id', sourceRunId)
  if (stepError) throw new Error(`读要撤回的那条记录的回执失败：${stepError.message}`)
  const steps: RawStepRow[] = stepData ?? []
  const { data: undoData, error: undoError } = await sb.from('action_runs')
    .select('id')
    .eq('client_id', clientId).eq('action_key', UNDO_ACTION_KEY)
    .eq('input->>source_run_id', sourceRunId).in('status', [...LIVE_UNDO_STATUSES])
  if (undoError) throw new Error(`读这条记录有没有撤回过失败：${undoError.message}`)
  const undos: Array<{ id: string }> = undoData ?? []
  return {
    run,
    steps,
    liveUndoCount: undos.filter(u => u.id !== exceptUndoRunId).length,
    pausedBudget: await loadPausedBudget(sb, clientId, run, steps),
  }
}

/** 读源动作并算撤回计划。读不到 = 不能撤。 */
export async function loadUndoPlan(
  sb: SupabaseClient,
  clientId: string,
  sourceRunId: string,
  exceptUndoRunId: string | null = null,
): Promise<UndoPlanResult> {
  const source = await loadUndoSource(sb, clientId, sourceRunId, exceptUndoRunId)
  if (!source) return { ok: false, reason: '找不到这条记录，或者它不属于这个客户' }
  return planUndo(source.run, source.steps, source.liveUndoCount, source.pausedBudget)
}
