/**
 * 撤回之后：同一类动作对这个客户改成「要人批」，直到 PM 回「恢复」。
 *
 * 不新建表。用的是内核唯一认的那张规则表 `client_automation_policies`：
 *   · 撤回成功前，把这个客户这个动作键的当前规则从 auto_approve 改成 require_approval，
 *     并在 metadata.undo_hold 里记下改前是什么、因为哪一条撤回。
 *   · 规则一改，数据库触发器把 policy_version +1，已经签出去的自动放行全部作废。
 *   · 之后 AI 或健康页按钮再提交这一类动作，内核只会出一张等人批的卡，不会自己动手。
 *   · PM 回「恢复」= 把 mode 改回 undo_hold.prior_mode，并去掉 undo_hold。
 *
 * 自治开关同步程序（ads-autonomy-sync）看到 undo_hold 会跳过这一行，
 * 不会在有人改设置面板时把它悄悄改回自动。
 *
 * 只改 mode 和 metadata，不碰花费上限、有效期等其它字段。
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { UNDO_ACTION_KEY } from './undo-plan'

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
  const { data, error } = await sb.from(TABLE).select('id, mode, metadata')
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

export type ReleaseOutcome = 'released' | 'not_held'

/** PM 回「恢复」：改回撤回前的规则。只认带撤回标记、当前仍是要人批的那一行。 */
export async function releaseUndoHold(
  sb: SupabaseClient,
  args: { clientId: string; actionKey: string; by: string },
): Promise<ReleaseOutcome> {
  const row = await activeRow(sb, args.clientId, args.actionKey)
  const mark = row ? undoHoldOf(row.metadata) : null
  if (!row || !mark || row.mode !== 'require_approval') return 'not_held'
  const rest = { ...obj(row.metadata) }
  delete rest.undo_hold
  const { data, error } = await sb.from(TABLE)
    .update({ mode: mark.prior_mode, metadata: rest, updated_by: `undo-release:${args.by}` })
    .eq('id', row.id).eq('mode', 'require_approval').select('id').maybeSingle()
  if (error) throw new Error(`恢复自动失败：${error.message}`)
  return data ? 'released' : 'not_held'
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
