/**
 * 每条「自动处理记录」能不能撤回、撤回走到哪一步了。纯函数，不碰数据库、不碰平台。
 * 列表上只用记录里的数判断；真正撤之前，申请和批准两步都会再读一次平台。
 */
import type { RawRunRow, RawStepRow } from './records'
import { LIVE_UNDO_STATUSES, planUndo, type UndoPlan } from './undo-plan'

export interface UndoRunRow {
  readonly id: string
  readonly status: string
  readonly input: unknown
  readonly authorization_decision_id: string | null
  readonly triggered_by_ref: string | null
  readonly created_at: string
  readonly finished_at: string | null
  readonly last_error: string | null
}

export type UndoView =
  | { readonly state: 'available'; readonly line: string }
  | { readonly state: 'pending'; readonly line: string; readonly undoRunId: string; readonly expectedDecisionId: string; readonly requestedBy: string | null; readonly requestedAt: string }
  | { readonly state: 'done'; readonly line: string; readonly at: string }
  | { readonly state: 'blocked'; readonly reason: string; readonly lastTry: string | null }

function money(minor: number): string {
  const major = minor / 100
  return `$${major.toLocaleString('en-NZ', { maximumFractionDigits: major >= 100 ? 0 : 2 })}/天`
}

export function undoPlanLine(plan: UndoPlan): string {
  return plan.kind === 'budget'
    ? `日预算 ${money(plan.expectedNowCents)} → 加回 ${money(plan.restoreCents)}（AI 改之前的数）`
    : '已暂停 → 重新在投（AI 暂停之前的样子）'
}

function sourceOf(row: UndoRunRow): string | null {
  const input = row.input && typeof row.input === 'object' ? row.input as Record<string, unknown> : {}
  return typeof input.source_run_id === 'string' ? input.source_run_id : null
}

/** 最近一次没成的撤回，给人看一句为什么。 */
function lastFailure(undos: readonly UndoRunRow[]): string | null {
  const failed = undos.filter(u => !LIVE_UNDO_STATUSES.some(s => s === u.status))
  const last = [...failed].sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  if (!last) return null
  if (last.status === 'denied') return last.last_error ?? '上一次撤回被驳回或过期了'
  return last.last_error ?? '上一次撤回没有做成'
}

/** `undos` = 这个客户所有撤回记录；这里只挑针对这条源记录的。 */
export function undoViewOf(run: RawRunRow, steps: readonly RawStepRow[], undos: readonly UndoRunRow[]): UndoView {
  const mine = undos.filter(u => sourceOf(u) === run.id)
  const done = mine.find(u => u.status === 'succeeded')
  if (done) return { state: 'done', line: '已经按 PM 批准撤回过，恢复成 AI 改之前的样子', at: done.finished_at ?? done.created_at }
  const pending = mine.find(u => u.status === 'pending_approval' && u.authorization_decision_id)
  const planned = planUndo(run, steps, 0)
  if (pending?.authorization_decision_id) {
    return {
      state: 'pending',
      line: planned.ok ? undoPlanLine(planned.plan) : '等 PM 批准',
      undoRunId: pending.id,
      expectedDecisionId: pending.authorization_decision_id,
      requestedBy: pending.triggered_by_ref,
      requestedAt: pending.created_at,
    }
  }
  // 等批但还没挂上审批单号的（刚建、还在写审批记录）也算在路上：不再给「申请撤回」。
  if (mine.some(u => u.status === 'pending_approval')) return { state: 'blocked', reason: '撤回正在等批，刷新再看', lastTry: null }
  const running = mine.find(u => LIVE_UNDO_STATUSES.some(s => s === u.status))
  if (running) return { state: 'blocked', reason: '撤回正在执行，刷新再看', lastTry: null }
  if (!planned.ok) return { state: 'blocked', reason: planned.reason, lastTry: lastFailure(mine) }
  return { state: 'available', line: undoPlanLine(planned.plan) }
}
