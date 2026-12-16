/**
 * 主脑在客户框里自己动手：把一条「暂停一个广告组 / 减一个广告组日预算」交给 Kernel。
 *
 * 🔴 只收这两种动作（`ads.pause_unit` / `ads.cut_unit_budget`），别的一律不接。
 * 🔴 放不放行全由 Kernel 定：客户规则、客户框（信封事实解析器在服务端读）、±20%、72 小时、
 *    日上限、实验、撤回处理。这里不做任何放行判断，也不替 Kernel 兜「没做成」。
 * 🔴 `triggeredBy: 'agent'`：客户框信封只认 AI 提交方；人按的、信号触发的都不走这道口子。
 * 🔴 幂等：Kernel 按 (cycle_date, adset_id[, after_cents]) 认同一件事；同一天同一组重跑命中旧那条，不会再动一次。
 */
import { runAction } from '@/lib/kernel/runner'
import type { KernelDeps } from '@/lib/kernel/deps'
import type { ActionRunOutcome, SubmitActionInput } from '@/lib/kernel/runner'

export type FrameActKind = 'pause' | 'cut_budget'

export interface FrameActInput {
  readonly clientId: string
  readonly goalId: string
  readonly kind: FrameActKind
  /** 新西兰当天（YYYY-MM-DD），进幂等键：一天一组只做一次 */
  readonly cycleDate: string
  readonly adAccountId: string
  readonly adsetId: string
  /** 减预算：改前 / 改后日预算（分）。暂停：不传 */
  readonly beforeCents?: number
  readonly afterCents?: number
  /** 哪一轮早报、哪条建议（进 action_runs.triggered_by_ref，回头能对上早报） */
  readonly triggeredByRef: string
  readonly rationale: string
  readonly evidence: Record<string, unknown>
}

export type FrameActResult =
  | { readonly status: 'done'; readonly runId: string }
  | { readonly status: 'already'; readonly runId: string }
  | { readonly status: 'in_progress'; readonly runId: string; readonly reason: string | null }
  | { readonly status: 'waiting_pm'; readonly runId: string; readonly reason: string | null }
  | { readonly status: 'not_done'; readonly runId: string; readonly reason: string | null }
  | { readonly status: 'failed'; readonly runId: string; readonly reason: string | null }

export const FRAME_ACT_ACTION_KEY: Readonly<Record<FrameActKind, 'ads.pause_unit' | 'ads.cut_unit_budget'>> = {
  pause: 'ads.pause_unit',
  cut_budget: 'ads.cut_unit_budget',
}

export function frameActSubmitInput(a: FrameActInput): SubmitActionInput {
  const base = { cycle_date: a.cycleDate, ad_account_id: a.adAccountId, adset_id: a.adsetId }
  if (a.kind === 'cut_budget' && (!Number.isSafeInteger(a.afterCents) || !Number.isSafeInteger(a.beforeCents))) {
    throw new Error('减预算要带改前和改后的日预算（整数分）')
  }
  const input = a.kind === 'pause' ? base : { ...base, before_cents: a.beforeCents, after_cents: a.afterCents }
  return {
    clientId: a.clientId,
    actionKey: FRAME_ACT_ACTION_KEY[a.kind],
    purpose: 'growth',
    goalId: a.goalId,
    triggeredBy: 'agent',
    triggeredByRef: a.triggeredByRef,
    rationale: a.rationale,
    evidence: a.evidence,
    input,
  }
}

/**
 * 命中同一件事的旧那条：按旧那条的真实状态说。只有旧那条真做成了才说「早做过」；
 * 被拒、失败、等批、还在跑，都照实说，不把它们说成「已经做了」。
 */
function fromExistingRun(outcome: ActionRunOutcome): FrameActResult {
  const run = outcome.run
  const reason = outcome.humanReason ?? run.last_error
  switch (run.status) {
    case 'succeeded':
      return { status: 'already', runId: run.id }
    case 'denied':
    case 'superseded':
      return { status: 'not_done', runId: run.id, reason }
    case 'failed':
    case 'dead_letter':
      return { status: 'failed', runId: run.id, reason }
    case 'pending_approval':
      return { status: 'waiting_pm', runId: run.id, reason }
    case 'queued':
    case 'authorizing':
    case 'authorized':
    case 'running':
      return { status: 'in_progress', runId: run.id, reason }
  }
}

export function interpretFrameActOutcome(outcome: ActionRunOutcome): FrameActResult {
  const runId = outcome.run.id
  switch (outcome.kind) {
    case 'succeeded':
      return { status: 'done', runId }
    case 'idempotent_hit':
    case 'in_progress':
      return fromExistingRun(outcome)
    case 'pending_approval':
      return { status: 'waiting_pm', runId, reason: outcome.humanReason }
    case 'denied':
      return { status: 'not_done', runId, reason: outcome.humanReason }
    case 'dead_letter':
      return { status: 'failed', runId, reason: outcome.humanReason }
  }
}

export async function submitFrameAct(deps: KernelDeps, a: FrameActInput): Promise<FrameActResult> {
  return interpretFrameActOutcome(await runAction(deps, frameActSubmitInput(a)))
}
