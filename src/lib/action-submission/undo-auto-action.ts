/**
 * 撤回一条「自动处理记录」（PM 2026-12-06 回「允许」）。
 *
 * 三步，各自一个入口：
 *   1. 申请：内部人员点「撤回」→ 出一条等 PM 批的内核动作（`ads.undo_auto_action`，不碰平台）。
 *   2. 批准：只有 PM 本人（加钱审批名单里的人）能批；批了内核才执行撤回、回读、记回执。
 *   3. 恢复：撤回之后，同一类动作对这个客户改成「要人批」；PM 回「恢复」才改回自动。
 *
 * PM 的三个条件在哪里守：
 *   - 只加回到 AI 减之前那个数、不多一分 —— 撤回的数只从源记录算（undo-plan），执行时再对一遍；
 *   - 必须 PM 本人点 —— 本文件 `decideUndo` + 内核加钱闸（approveRun 只认加钱审批名单）；
 *   - 减完后有人动过就不撤 —— 申请、批准、执行三处都重读平台对一遍（undo-live / liveBlock）。
 *
 * 本文件不直接调平台写接口；真正写平台只在内核 capability 里。
 */

import type { KernelDeps } from '@/lib/kernel/deps'
import { approveAndRun, rejectPendingRun, runAction, type ActionRunOutcome } from '@/lib/kernel/runner'
import { requirePaidClientAccess, type ClientAccessResult } from '@/lib/auth/client-access'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { isSpendApproverEmail } from '@/lib/auth/whitelist'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { nzDateString } from '@/lib/market-intel/nz-date'
import { loadUndoPlan } from '@/lib/ads-strategy/auto-actions/undo-source'
import { UNDO_ACTION_KEY, isUndoableKey, liveBlock, undoInput, type LiveTarget, type UndoPlan } from '@/lib/ads-strategy/auto-actions/undo-plan'
import { readUndoLive, undoCapBlock } from '@/lib/ads-strategy/auto-actions/undo-live'
import { ensureUndoPolicy, releaseUndoHold } from '@/lib/ads-strategy/auto-actions/undo-hold'

type Access = Extract<ClientAccessResult, { ok: true }>
type Db = KernelDeps['supabase']

export interface UndoResult {
  readonly status: number
  readonly reason: string
  readonly wroteMeta: boolean
  readonly undoRunId?: string
  readonly expectedDecisionId?: string
}

/** 读平台 / 读上限的两处可以在测试里换掉；默认读真的。 */
export interface UndoIo {
  live(clientId: string, plan: UndoPlan): Promise<LiveTarget | null>
  cap(clientId: string, plan: UndoPlan): Promise<string | null>
  now(): Date
}

export const PM_ONLY_REASON = '撤回会把钱加回去（或重新开投），只有 PM 本人能批。'

/** 申请撤回：付费客户 + Magic Lab 内部账号，两道都要过（同人工止损）。 */
export async function requireUndoRequestAccess(clientId: string): Promise<ClientAccessResult> {
  const paid = await requirePaidClientAccess(clientId)
  if (!paid.ok) return paid
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return { ok: false, status: 403, error: '撤回需要 Magic Lab 内部账号', reason: 'approver_only' }
  return paid
}

export function defaultUndoIo(sb: Db): UndoIo {
  return {
    live: async (clientId, plan) => {
      const token = await getMetaTokenForClient(clientId)
      return token ? readUndoLive(plan, token).catch(() => null) : null
    },
    cap: (clientId, plan) => undoCapBlock(sb, clientId, plan).catch(() => '每日上限读不到，没有撤。'),
    now: () => new Date(),
  }
}

function emailOf(access: Access): string | null {
  const email = access.user.email?.trim().toLowerCase()
  return email && email.includes('@') ? email : null
}

function stop(status: number, reason: string): UndoResult {
  return { status, reason, wroteMeta: false }
}

/** 平台上现在还是 AI 改完的样子，加回去也不超每日上限。 */
async function precheck(io: UndoIo, clientId: string, plan: UndoPlan): Promise<string | null> {
  const block = liveBlock(plan, await io.live(clientId, plan))
  return block ?? io.cap(clientId, plan)
}

function submitInput(args: { clientId: string; email: string; plan: UndoPlan; now: Date }) {
  return {
    clientId: args.clientId,
    actionKey: UNDO_ACTION_KEY,
    purpose: 'maintenance' as const,
    goalId: null,
    triggeredBy: 'human' as const,
    triggeredByRef: args.email,
    rationale: '广告健康页「自动处理记录」人工撤回：原样恢复到 AI 改之前',
    // 每次申请都是一次新的意图；同一条源记录同时只能有一条在撤（undo-plan 的 liveUndoCount 管）。
    idempotencyNonce: `${args.plan.sourceRunId}:${args.now.toISOString()}`,
    evidence: { source: 'ads_health_auto_actions_undo', source_run_id: args.plan.sourceRunId, source_key: args.plan.sourceKey },
    input: undoInput(args.plan, nzDateString(args.now)),
  }
}

/** 第 1 步：申请撤回。只出一条等 PM 批的内核动作，不碰平台。 */
export async function requestUndo(
  kernel: KernelDeps,
  args: { clientId: string; access: Access; sourceRunId: string },
  io: UndoIo = defaultUndoIo(kernel.supabase),
): Promise<UndoResult> {
  const email = emailOf(args.access)
  if (!email) return stop(400, '登录账号没有邮箱，没有出撤回。')
  const planned = await loadUndoPlan(kernel.supabase, args.clientId, args.sourceRunId)
  if (!planned.ok) return stop(409, planned.reason)
  const block = await precheck(io, args.clientId, planned.plan)
  if (block) return stop(409, block)
  const now = io.now()
  const policy = await ensureUndoPolicy(kernel.supabase, args.clientId, email, now)
  if (policy) return stop(409, policy)
  const outcome = await runAction(kernel, submitInput({ clientId: args.clientId, email, plan: planned.plan, now }))
  const decisionId = outcome.run.authorization_decision_id
  if (outcome.kind === 'pending_approval' && decisionId) {
    return { status: 202, reason: '撤回等 PM 本人批准，批之前广告不会变。', wroteMeta: false, undoRunId: outcome.run.id, expectedDecisionId: decisionId }
  }
  if (outcome.kind === 'succeeded') {
    // 规则被人改成了自动：内核已经执行了（不应发生，ensureUndoPolicy 只认要人批）。如实报。
    return { status: 200, reason: outcome.humanReason ?? '已撤回。', wroteMeta: true, undoRunId: outcome.run.id }
  }
  return stop(409, outcome.humanReason ?? '没有出撤回，广告没有变。')
}

interface PendingUndo { readonly id: string }

async function loadPendingUndo(sb: Db, clientId: string, sourceRunId: string, undoRunId: string): Promise<PendingUndo | null> {
  const { data, error } = await sb.from('action_runs').select('id, status, input')
    .eq('client_id', clientId).eq('id', undoRunId).eq('action_key', UNDO_ACTION_KEY).maybeSingle()
  if (error) throw new Error(`读撤回记录失败：${error.message}`)
  const row = data as { id?: unknown; status?: unknown; input?: unknown } | null
  if (!row || typeof row.id !== 'string' || row.status !== 'pending_approval') return null
  const input = row.input && typeof row.input === 'object' ? row.input as Record<string, unknown> : {}
  return input.source_run_id === sourceRunId ? { id: row.id } : null
}

export interface UndoDecision {
  readonly clientId: string
  readonly access: Access
  readonly sourceRunId: string
  readonly undoRunId: string
  readonly resolution: 'approve' | 'reject'
  readonly expectedDecisionId: string
  readonly reason?: string
}

/** 第 2 步：PM 批准（执行撤回）或驳回。批准只认 PM 本人。 */
export async function decideUndo(
  kernel: KernelDeps,
  args: UndoDecision,
  io: UndoIo = defaultUndoIo(kernel.supabase),
): Promise<UndoResult> {
  const email = emailOf(args.access)
  if (!email) return stop(400, '登录账号没有邮箱，无法记录是谁批的。')
  const pending = await loadPendingUndo(kernel.supabase, args.clientId, args.sourceRunId, args.undoRunId)
  if (!pending) return stop(404, '找不到这条等批的撤回（可能已经批过、过期或被驳回），刷新再看。')
  if (args.resolution === 'reject') {
    const outcome = await rejectPendingRun(kernel, pending.id, email, args.reason ?? '不撤回', { expectedDecisionId: args.expectedDecisionId })
    return stop(outcome.kind === 'denied' ? 200 : 409, outcome.kind === 'denied' ? '不撤回，广告没有变。' : outcome.humanReason ?? '没有驳回成功。')
  }
  if (!isSpendApproverEmail(email)) return stop(403, PM_ONLY_REASON)
  const planned = await loadUndoPlan(kernel.supabase, args.clientId, args.sourceRunId, pending.id)
  if (!planned.ok) return stop(409, planned.reason)
  const block = await precheck(io, args.clientId, planned.plan)
  if (block) return stop(409, block)
  return mapApproved(await approveAndRun(kernel, pending.id, email, { expectedDecisionId: args.expectedDecisionId }))
}

function mapApproved(outcome: ActionRunOutcome): UndoResult {
  if (outcome.kind === 'succeeded') {
    return { status: 200, reason: '已撤回，回读和改之前一致。同一类自动处理对这个客户改成要人批，等 PM 回「恢复」。', wroteMeta: true, undoRunId: outcome.run.id }
  }
  const wrote = outcome.execution?.steps.some(s => s.step_key === 'apply' && s.status === 'succeeded') ?? false
  if (outcome.kind === 'dead_letter') {
    return { status: 502, reason: outcome.humanReason ?? '撤回写到一半，回读对不上，没有再写一次。', wroteMeta: wrote, undoRunId: outcome.run.id }
  }
  return { status: 409, reason: outcome.humanReason ?? '没有撤回，广告没有变。', wroteMeta: wrote, undoRunId: outcome.run.id }
}

/** 第 3 步：PM 回「恢复」——把撤回时改成要人批的那一类动作改回自动。只认 PM 本人。 */
export async function releaseUndoHoldByPm(
  sb: Db,
  args: { clientId: string; access: Access; actionKey: string },
): Promise<UndoResult> {
  const email = emailOf(args.access)
  if (!email || !isSpendApproverEmail(email)) return stop(403, '恢复自动处理只有 PM 本人能点。')
  if (!isUndoableKey(args.actionKey)) return stop(400, '这类动作没有撤回后的限制可恢复。')
  const outcome = await releaseUndoHold(sb, { clientId: args.clientId, actionKey: args.actionKey, by: email })
  if (outcome === 'released') return stop(200, '已恢复：这类动作对这个客户重新自动处理。')
  if (outcome === 'released_still_manual') {
    return stop(200, '撤回后的限制已去掉；这个客户现在是「只观察」档（或这类本来就要人批），所以这类动作仍然要人批。')
  }
  return stop(409, '这类动作现在没有撤回后的限制，不用恢复。')
}
