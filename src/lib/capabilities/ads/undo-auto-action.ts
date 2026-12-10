/**
 * Capability · `ads.undo_auto_action`
 *
 * 撤回一次已经做成的暂停或减预算：原样恢复到改之前（PM 2026-12-06 回「允许」）。
 *
 * 四步：
 *   snapshot_pre —— 抓一份改前快照（跟其它广告动作同一套）。
 *   hold         —— 先把同一类动作对这个客户改成「要人批」。放在写平台之前：
 *                   后面哪一步失败，留下的都是更严的状态，不会出现「撤了但 AI 还在自动做」。
 *   apply        —— 重读源记录，跟本次输入逐项对；平台上现在还是当时改成的样子、
 *                   加回去也不超每日上限，才动手；
 *                   动手用的是源动作自己的撤回处理函数（不另写一套平台写入）。
 *   readback     —— 回读平台，确认真的恢复成改前的样子。
 *
 * 撤回失败要回滚撤回本身时：只在平台上现在正是我们刚恢复成的样子时，才改回源动作改成的样子。
 * 撤回没写成平台（apply 拒绝 / 出错）时：平台上确实不是恢复后的样子，才解除本次撤回加的「要人批」——
 * 撤回没发生，就不该留一个「撤回之后」的限制（复审 2026-12-06）。读不到平台就留着（往严里算）。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  CapabilityImplementation,
  CapabilityStepContext,
  CapabilityStepResult,
  OutwardRollbackResult,
} from '@/lib/kernel/types'
import { KernelError, RetryableCapabilityError } from '@/lib/kernel/errors'
import { setAdSetDailyBudget, setAdSetStatus } from '@/lib/meta/adsets'
import { setCampaignDailyBudget } from '@/lib/meta/campaign-writes'
import { loadUndoSource } from '@/lib/ads-strategy/auto-actions/undo-source'
import { inputMatchesPlan, liveBlock, planUndo, type UndoPlan } from '@/lib/ads-strategy/auto-actions/undo-plan'
import { readUndoLive as readLive, undoCapBlock } from '@/lib/ads-strategy/auto-actions/undo-live'
import { applyUndoHold, releaseHoldOfFailedUndo } from '@/lib/ads-strategy/auto-actions/undo-hold'
import { createCutUnitBudgetCapability } from './cut-unit-budget'
import { createCutCampaignBudgetCapability } from './cut-campaign-budget'
import { createPauseUnitCapability } from './pause-unit'
import { makeReadbackVerification, makeSnapshotPreStep, requireMetaToken } from './common'

interface Loaded {
  plan: UndoPlan
  sourceInput: Record<string, unknown>
  sourceApply: Record<string, unknown>
}

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function sourceRunId(step: CapabilityStepContext): string {
  const raw = step.runInput.source_run_id
  if (typeof raw !== 'string' || !raw) throw new KernelError('INVALID_INPUT', 'input 里没有要撤回的记录编号')
  return raw
}

/** 重读源记录、重算计划，并跟本次（PM 在卡上看到的）输入逐项对。 */
async function loadPlan(sb: SupabaseClient, step: CapabilityStepContext): Promise<Loaded> {
  const source = await loadUndoSource(sb, step.ctx.clientId, sourceRunId(step), step.ctx.runId)
    .catch((error: unknown) => { throw new RetryableCapabilityError(error instanceof Error ? error.message : String(error)) })
  if (!source) throw new KernelError('INVALID_INPUT', '找不到要撤回的那条记录，或者它不属于这个客户')
  const result = planUndo(source.run, source.steps, source.liveUndoCount, source.pausedBudget)
  if (!result.ok) throw new KernelError('INVALID_INPUT', result.reason)
  if (!inputMatchesPlan(step.runInput, result.plan)) {
    throw new KernelError('INVALID_INPUT', '这次要撤回的内容跟那条记录对不上（可能卡出得太早），没有撤')
  }
  const apply = source.steps.find(s => s.step_key === 'apply')
  return { plan: result.plan, sourceInput: obj(source.run.input), sourceApply: obj(apply?.output) }
}

function sourceRollback(sb: SupabaseClient, plan: UndoPlan) {
  const capability = plan.sourceKey === 'ads.cut_unit_budget'
    ? createCutUnitBudgetCapability(sb)
    : plan.sourceKey === 'ads.cut_campaign_budget'
      ? createCutCampaignBudgetCapability(sb)
      : createPauseUnitCapability(sb)
  const handler = capability.rollback
  if (!handler) throw new KernelError('INVALID_STATE', '源动作没有撤回处理函数，没有撤')
  return handler
}

async function hold(sb: SupabaseClient, step: CapabilityStepContext): Promise<CapabilityStepResult> {
  const { plan } = await loadPlan(sb, step)
  const outcome = await applyUndoHold(sb, {
    clientId: step.ctx.clientId,
    actionKey: plan.sourceKey,
    sourceRunId: plan.sourceRunId,
    undoRunId: step.ctx.runId,
    by: 'kernel:ads.undo_auto_action',
    now: new Date(),
  }).catch((error: unknown) => { throw new KernelError('INVALID_STATE', error instanceof Error ? error.message : String(error)) })
  return { output: { source_key: plan.sourceKey, hold: outcome } }
}

async function apply(sb: SupabaseClient, step: CapabilityStepContext): Promise<CapabilityStepResult> {
  const { plan, sourceInput, sourceApply } = await loadPlan(sb, step)
  const token = await requireMetaToken(step.ctx.clientId)
  const live = await readLive(plan, token)
  const block = liveBlock(plan, live)
  if (block) throw new KernelError('INVALID_INPUT', block)
  const cap = await undoCapBlock(sb, step.ctx.clientId, plan)
    .catch(() => '每日上限读不到，没有撤。')
  if (cap) throw new KernelError('INVALID_INPUT', cap)
  const result = await sourceRollback(sb, plan)({ ...step, runInput: sourceInput }, { apply: sourceApply })
  if (!result.ok) throw new KernelError('INVALID_STATE', result.failure_reason ?? '平台没有确认恢复，没有再写一次')
  if (result.rollbackKind !== 'provider_native') throw new KernelError('INVALID_INPUT', '源记录说没有可撤的，没有撤')
  return {
    output: {
      applied: true,
      source_run_id: plan.sourceRunId,
      source_key: plan.sourceKey,
      ...(plan.kind === 'budget'
        ? { prior_daily_budget_cents: plan.expectedNowCents, restored_daily_budget_cents: plan.restoreCents }
        : { prior_status: plan.expectedNowStatus, restored_status: plan.restoreStatus }),
    },
  }
}

async function readback(sb: SupabaseClient, step: CapabilityStepContext): Promise<CapabilityStepResult> {
  const plan = planFromOutput(step)
  const token = await requireMetaToken(step.ctx.clientId)
  const live = await readLive(plan, token)
  if (!live) throw new RetryableCapabilityError('回读平台失败')
  const verification = plan.kind === 'budget'
    ? makeReadbackVerification({ daily_budget: plan.restoreCents }, { daily_budget: live.dailyBudgetCents })
    : makeReadbackVerification({ status: plan.restoreStatus }, { status: live.status })
  return {
    output: { applied: true, daily_budget_now: live.dailyBudgetCents, status_now: live.status },
    verification,
  }
}

/** readback 与撤回本身的回滚只认本次输入里 PM 看过的数字（输入已过内核指纹校验）。 */
function planFromOutput(step: CapabilityStepContext): UndoPlan {
  const input = step.runInput
  const campaign = typeof input.campaign_id === 'string' ? input.campaign_id : null
  const adset = typeof input.adset_id === 'string' ? input.adset_id : null
  const account = typeof input.ad_account_id === 'string' ? input.ad_account_id : null
  const entityId = campaign ?? adset
  if (!entityId || !account) throw new KernelError('INVALID_INPUT', 'input 里没有对象编号或广告账户')
  const base = { sourceRunId: sourceRunId(step), entityId, adAccountId: account }
  if (input.restore_status === 'ACTIVE' && adset) {
    const atPause = typeof input.expected_now_cents === 'number' ? input.expected_now_cents : null
    return {
      ...base, kind: 'resume', sourceKey: 'ads.pause_unit', level: 'adset',
      expectedNowStatus: 'PAUSED', restoreStatus: 'ACTIVE', budgetAtPause: { cents: atPause },
    }
  }
  const expected = input.expected_now_cents
  const restore = input.restore_cents
  if (typeof expected !== 'number' || typeof restore !== 'number') throw new KernelError('INVALID_INPUT', 'input 里没有预算数字')
  return campaign
    ? { ...base, kind: 'budget', sourceKey: 'ads.cut_campaign_budget', level: 'campaign', expectedNowCents: expected, restoreCents: restore }
    : { ...base, kind: 'budget', sourceKey: 'ads.cut_unit_budget', level: 'adset', expectedNowCents: expected, restoreCents: restore }
}

function isRestored(plan: UndoPlan, live: { dailyBudgetCents: number | null; status: string | null } | null): boolean {
  return plan.kind === 'budget' ? live?.dailyBudgetCents === plan.restoreCents : live?.status === plan.restoreStatus
}

/** 写平台返回失败、但其实生效了的话，平台回读可能晚几秒才变：隔一会儿再读一次。 */
const RECHECK_MS = 5000

async function notRestoredNow(plan: UndoPlan, token: string): Promise<boolean> {
  const live = await readLive(plan, token).catch(() => null)
  return live !== null && !isRestored(plan, live)
}

/** 撤回没写成：平台上读得到、隔几秒两次都不是恢复后的样子，才解除本次撤回加的限制。 */
async function releaseIfNotWritten(
  sb: SupabaseClient,
  step: CapabilityStepContext,
  outputs: Readonly<Record<string, Record<string, unknown>>>,
  recheckMs: number,
): Promise<OutwardRollbackResult> {
  const hold = outputs.hold
  if (hold?.hold !== 'held' || typeof hold.source_key !== 'string') {
    return { ok: true, rollbackKind: 'noop', detail: { reason: 'apply 没有写平台，也没有加限制，不需撤' } }
  }
  const plan = planFromOutput(step)
  const token = await requireMetaToken(step.ctx.clientId).catch(() => null)
  const first = token !== null && await notRestoredNow(plan, token)
  if (first && recheckMs > 0) await new Promise(resolve => setTimeout(resolve, recheckMs))
  if (!token || !first || !await notRestoredNow(plan, token)) {
    return { ok: true, rollbackKind: 'noop', detail: { reason: '读不准平台现在的样子，限制先留着，等 PM 点恢复', hold_released: false } }
  }
  const released = await releaseHoldOfFailedUndo(sb, { clientId: step.ctx.clientId, actionKey: hold.source_key, undoRunId: step.ctx.runId })
  return { ok: true, rollbackKind: 'noop', detail: { reason: 'apply 没有写平台；本次撤回加的限制已解除', hold_released: released !== 'not_held' } }
}

/** 撤回本身失败要回滚：平台上正是我们刚恢复成的样子，才改回源动作改成的样子；否则不覆盖。 */
async function rollback(
  sb: SupabaseClient,
  step: CapabilityStepContext,
  outputs: Readonly<Record<string, Record<string, unknown>>>,
  recheckMs: number,
): Promise<OutwardRollbackResult> {
  if (outputs.apply?.applied !== true) return releaseIfNotWritten(sb, step, outputs, recheckMs)
  const plan = planFromOutput(step)
  const token = await requireMetaToken(step.ctx.clientId)
  const live = await readLive(plan, token)
  if (!isRestored(plan, live)) {
    return {
      ok: false,
      rollbackKind: 'provider_native',
      detail: { entity_id: plan.entityId, live_budget: live?.dailyBudgetCents ?? null, live_status: live?.status ?? null },
      failure_reason: '平台上现在不是撤回写进去的样子；为了不覆盖新的决定，没有改回',
    }
  }
  const ok = plan.kind === 'resume'
    ? await setAdSetStatus(plan.entityId, token, 'PAUSED')
    : plan.level === 'campaign'
      ? await setCampaignDailyBudget(plan.entityId, token, plan.expectedNowCents)
      : await setAdSetDailyBudget(plan.entityId, token, plan.expectedNowCents)
  return ok
    ? { ok: true, rollbackKind: 'provider_native', detail: { entity_id: plan.entityId, reverted: true } }
    : { ok: false, rollbackKind: 'provider_native', detail: { entity_id: plan.entityId }, failure_reason: '平台没有确认改回' }
}

/** `recheckMs` 只给测试调成 0。 */
export function createUndoAutoActionCapability(sb: SupabaseClient, opts: { recheckMs?: number } = {}): CapabilityImplementation {
  const recheckMs = opts.recheckMs ?? RECHECK_MS
  return {
    actionKey: 'ads.undo_auto_action',
    version: 1,
    steps: {
      snapshot_pre: makeSnapshotPreStep(sb),
      hold: (step) => hold(sb, step),
      apply: (step) => apply(sb, step),
      readback: (step) => readback(sb, step),
    },
    rollback: (step, outputs) => rollback(sb, step, outputs, recheckMs),
  }
}
