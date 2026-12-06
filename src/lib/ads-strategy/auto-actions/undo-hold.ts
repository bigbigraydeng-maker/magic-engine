/**
 * 撤回之后：同一类动作对这个客户改成「要人批」，直到 PM 回「恢复」。
 *
 * 不新建表。用的是内核唯一认的那张规则表 `client_automation_policies`：
 *   · 撤回成功前，把这个客户这个动作键的当前规则从 auto_approve 改成 require_approval，
 *     并在 metadata.undo_hold 里记下改前是什么、因为哪一条撤回。
 *   · 规则一改，数据库触发器把 policy_version +1，已经签出去的自动放行全部作废。
 *   · 之后 AI 或健康页按钮再提交这一类动作，内核只会出一张等人批的卡，不会自己动手。
 *   · PM 回「恢复」= 按这个客户**现在**的自动档位重算这一类该是什么（同步程序同一套映射，
 *     观察档 / 加钱类仍是要人批），写回去，并去掉 undo_hold。不盲目改回 prior_mode：
 *     撤回之后客户可能已经被改成观察档，那时改回自动就错了（复审 2026-12-06）。
 *   · 撤回没写成平台（被拒 / 有人改过 / 超上限），内核回滚时按本次撤回编号解除限制，
 *     不留一个「撤回之后」的限制在那里，可撤回其实没发生。
 *
 * 自治开关同步程序（ads-autonomy-sync）看到 undo_hold、且要把这一行改成自动时会跳过，
 * 不会在有人改设置面板时把它悄悄改回自动；改成要人批的照常写（只改 mode，标记留着）。
 *
 * 只改 mode 和 metadata，不碰花费上限、有效期等其它字段。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { LIVE_UNDO_STATUSES, UNDO_ACTION_KEY } from './undo-plan'
import { targetModeFor, type AutonomyMode } from '@/lib/ads-strategy/autonomy/sync-policy'

const TABLE = 'client_automation_policies'
/** 撤回动作自己的规则：永远要人批（加钱类），审批有效 30 分钟，跟确认卡一样。 */
const UNDO_POLICY_TTL_SECONDS = 30 * 60

export interface UndoHoldMark {
  readonly prior_mode: 'auto_approve'
  readonly source_run_id: string
  readonly undo_run_id: string
  readonly held_at: string
  readonly held_by: string
}

export interface UndoHoldRow {
  readonly actionKey: string
  readonly mark: UndoHoldMark
}

interface PolicyRow {
  id: string
  action_key: string
  mode: string
  metadata: unknown
}

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** 读一行规则里的撤回标记。形状不对就当没有。 */
export function undoHoldOf(metadata: unknown): UndoHoldMark | null {
  const mark = obj(obj(metadata).undo_hold)
  if (mark.prior_mode !== 'auto_approve') return null
  if (typeof mark.source_run_id !== 'string' || typeof mark.undo_run_id !== 'string') return null
  if (typeof mark.held_at !== 'string' || typeof mark.held_by !== 'string') return null
  return {
    prior_mode: 'auto_approve',
    source_run_id: mark.source_run_id,
    undo_run_id: mark.undo_run_id,
    held_at: mark.held_at,
    held_by: mark.held_by,
  }
}

async function activeRow(sb: SupabaseClient, clientId: string, actionKey: string): Promise<PolicyRow | null> {
  const { data, error } = await sb.from(TABLE).select('id, action_key, mode, metadata')
    .eq('client_id', clientId).eq('action_key', actionKey).is('effective_to', null).maybeSingle()
  if (error) throw new Error(`读自动化规则失败：${error.message}`)
  return (data as PolicyRow | null) ?? null
}

export type HoldOutcome = 'held' | 'already_manual' | 'no_rule'

/**
 * 把这一类动作改成要人批。已经是要人批 / 明确关掉 → 不动（已经比「要人批」更严或一样严）。
 * 没有规则 → 内核本来就不许做，不动。
 */
export async function applyUndoHold(
  sb: SupabaseClient,
  args: { clientId: string; actionKey: string; sourceRunId: string; undoRunId: string; by: string; now: Date },
): Promise<HoldOutcome> {
  const row = await activeRow(sb, args.clientId, args.actionKey)
  if (!row) return 'no_rule'
  if (row.mode !== 'auto_approve') return 'already_manual'
  const mark: UndoHoldMark = {
    prior_mode: 'auto_approve',
    source_run_id: args.sourceRunId,
    undo_run_id: args.undoRunId,
    held_at: args.now.toISOString(),
    held_by: args.by,
  }
  const { data, error } = await sb.from(TABLE)
    .update({ mode: 'require_approval', metadata: { ...obj(row.metadata), undo_hold: mark }, updated_by: `undo-hold:${args.by}` })
    .eq('id', row.id).eq('mode', 'auto_approve').select('id').maybeSingle()
  if (error) throw new Error(`改成要人批失败：${error.message}`)
  if (data) return 'held'
  // 跟别人撞了：重读一次，只要现在已经不是自动就算达成。
  const again = await activeRow(sb, args.clientId, args.actionKey)
  if (again && again.mode !== 'auto_approve') return 'already_manual'
  throw new Error('改成要人批没有写进去，没有撤')
}

/** released = 改回自动；released_still_manual = 标记去掉了，但按客户现在的档位这一类仍要人批。 */
export type ReleaseOutcome = 'released' | 'released_still_manual' | 'not_held'

/** 这个客户现在的自动档位。读不到 / 没配 = 当观察档（要人批，往严里算）。 */
async function currentAutonomy(sb: SupabaseClient, clientId: string): Promise<AutonomyMode> {
  const { data, error } = await sb.from('ad_strategy_configs').select('autonomy_mode').eq('client_id', clientId).maybeSingle()
  if (error) throw new Error(`读自动档位失败：${error.message}`)
  const mode = (data as { autonomy_mode?: unknown } | null)?.autonomy_mode
  return mode === 'bounded_auto' ? 'bounded_auto' : 'observe'
}

async function clearHold(sb: SupabaseClient, clientId: string, row: PolicyRow, updatedBy: string): Promise<ReleaseOutcome> {
  const target = targetModeFor(row.action_key, await currentAutonomy(sb, clientId))
  const rest = { ...obj(row.metadata) }
  delete rest.undo_hold
  const { data, error } = await sb.from(TABLE)
    .update({ mode: target, metadata: rest, updated_by: updatedBy })
    .eq('id', row.id).eq('mode', 'require_approval').select('id').maybeSingle()
  if (error) throw new Error(`解除撤回后的限制失败：${error.message}`)
  if (!data) return 'not_held'
  return target === 'auto_approve' ? 'released' : 'released_still_manual'
}

/**
 * 加限制之后，这个客户还有没有别的撤回在路上或已经撤成。有 = 限制要留着：
 * 别的撤回（同一类、不同对象）可能拿到「已经是要人批」就撤成了，这一条失败不能顺手把它的限制也解掉（复审 2026-12-06）。
 * 不细分动作类型：多留一个限制只是要 PM 点一下恢复，少留一个就是撤回白撤。
 */
async function otherUndoSince(sb: SupabaseClient, clientId: string, undoRunId: string, heldAt: string): Promise<boolean> {
  const { data, error } = await sb.from('action_runs').select('id, status, finished_at')
    .eq('client_id', clientId).eq('action_key', UNDO_ACTION_KEY).in('status', [...LIVE_UNDO_STATUSES]).limit(200)
  if (error) throw new Error(`读别的撤回记录失败：${error.message}`)
  const rows: Array<{ id: string; status: string; finished_at: string | null }> = data ?? []
  return rows.some(r => r.id !== undoRunId && (r.status !== 'succeeded' || (r.finished_at ?? '') >= heldAt))
}

/** PM 回「恢复」：去掉撤回标记，按客户现在的档位定这一类是自动还是要人批。只认带撤回标记、当前仍是要人批的那一行。 */
export async function releaseUndoHold(
  sb: SupabaseClient,
  args: { clientId: string; actionKey: string; by: string },
): Promise<ReleaseOutcome> {
  const row = await activeRow(sb, args.clientId, args.actionKey)
  const mark = row ? undoHoldOf(row.metadata) : null
  if (!row || !mark || row.mode !== 'require_approval') return 'not_held'
  return clearHold(sb, args.clientId, row, `undo-release:${args.by}`)
}

/** 撤回没写成平台：只解除**这一次撤回自己加的**限制（按撤回编号对上），别的撤回加的不动。 */
export async function releaseHoldOfFailedUndo(
  sb: SupabaseClient,
  args: { clientId: string; actionKey: string; undoRunId: string },
): Promise<ReleaseOutcome> {
  const row = await activeRow(sb, args.clientId, args.actionKey)
  const mark = row ? undoHoldOf(row.metadata) : null
  if (!row || !mark || mark.undo_run_id !== args.undoRunId || row.mode !== 'require_approval') return 'not_held'
  if (await otherUndoSince(sb, args.clientId, args.undoRunId, mark.held_at)) return 'not_held'
  return clearHold(sb, args.clientId, row, `undo-failed:${args.undoRunId}`)
}

/** 这个客户现在有哪些动作因为撤回被改成了要人批。 */
export async function listUndoHolds(sb: SupabaseClient, clientId: string, actionKeys: readonly string[]): Promise<UndoHoldRow[]> {
  if (actionKeys.length === 0) return []
  const { data, error } = await sb.from(TABLE).select('action_key, mode, metadata')
    .eq('client_id', clientId).in('action_key', [...actionKeys]).is('effective_to', null)
  if (error) throw new Error(`读自动化规则失败：${error.message}`)
  const rows: Array<{ action_key: string; mode: string; metadata: unknown }> = data ?? []
  return rows.flatMap(r => {
    const mark = r.mode === 'require_approval' ? undoHoldOf(r.metadata) : null
    return mark ? [{ actionKey: r.action_key, mark }] : []
  })
}

/**
 * 撤回动作自己的规则：没有就开一条「要人批」。已有但不是要人批 → 拒绝（不覆盖别人的设置）。
 * 同步程序以后也会把它写成要人批（加钱类一律如此），两边一致。
 */
export async function ensureUndoPolicy(sb: SupabaseClient, clientId: string, by: string, now: Date): Promise<string | null> {
  const row = await activeRow(sb, clientId, UNDO_ACTION_KEY)
  if (row) return row.mode === 'require_approval' ? null : '这个客户「撤回」的规则不是要人批，没有出卡'
  const { error } = await sb.from(TABLE).insert({
    client_id: clientId,
    action_key: UNDO_ACTION_KEY,
    mode: 'require_approval',
    policy_version: 1,
    spend_cap_per_run_usd: 0,
    decision_ttl_seconds: UNDO_POLICY_TTL_SECONDS,
    effective_from: now.toISOString(),
    effective_to: null,
    updated_by: `undo-card:${by}`,
  })
  if (!error) return null
  const again = await activeRow(sb, clientId, UNDO_ACTION_KEY)
  return again?.mode === 'require_approval' ? null : '「撤回」的规则没能写上，没有出卡'
}
