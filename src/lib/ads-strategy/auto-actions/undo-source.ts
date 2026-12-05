/**
 * 读撤回要用的源动作：那条 Kernel 记录 + 它的每步回执 + 针对它的撤回有几条在路上。
 * 只读数据库，按 client_id 收口（别的客户的记录读不到，也就撤不了）。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { RawRunRow, RawStepRow } from './records'
import { LIVE_UNDO_STATUSES, UNDO_ACTION_KEY, planUndo, type UndoPlanResult } from './undo-plan'

export interface UndoSource {
  readonly run: RawRunRow
  readonly steps: RawStepRow[]
  readonly liveUndoCount: number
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
  return { run, steps, liveUndoCount: undos.filter(u => u.id !== exceptUndoRunId).length }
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
  return planUndo(source.run, source.steps, source.liveUndoCount)
}
