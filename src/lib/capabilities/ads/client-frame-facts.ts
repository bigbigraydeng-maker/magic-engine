/**
 * 客户框（PM 2026-12-04「给框」、12-08「开工」）给内核信封的两条事实。从 envelope-facts.ts 拆出来：
 * 那个文件早就超过 800 行，框相关的新事实放这里，不让它再变长。
 *
 *   · clientFrameAiActs：框今天是不是明写「框里的事 AI 可以自己做」（服务端读库，提交方改不了）
 *   · otherDeliveringAdsetsInAccount：停完这个组，同一个账户还剩几个在投的组（只在框放开的停组时算）
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { EnvelopeFactsResolver } from '@/lib/kernel/deps'
import { CLIENT_FRAME_SPEND_DOWN_ACTION_KEYS, type EnvelopeFacts } from '@/lib/kernel/autonomy-envelope'
import { loadClientAdsFrame } from '@/lib/ads-strategy/frame/client-frame'
import { DELIVERING_STATUSES } from '@/lib/ads-strategy/portfolio/diagnostics/context'

type ResolveAt = Parameters<EnvelopeFactsResolver>[0]['at']

export interface FrameSnapRow {
  level: string
  entity_id: string
  effective_status: string | null
  capture_reason: string
  captured_at: string
}

/**
 * 只对暂停 / 减一个广告组日预算这两种动作读框，其余动作不读库、恒为 false。
 * 读不到 / 格式不对 / 没配 / 只是要审批 → false（退回严格信封，不是放行）。
 * authorize 和碰平台之前各读一次：中间框被收回，碰平台之前那一次就拦下。
 */
async function readClientFrameAiActs(sb: SupabaseClient, clientId: string, actionKey: string, now: Date): Promise<boolean> {
  if (!CLIENT_FRAME_SPEND_DOWN_ACTION_KEYS.some((key) => key === actionKey)) return false
  const frame = await loadClientAdsFrame(sb, clientId, now)
  return frame.ok && frame.value !== null && frame.value.aiActsInside
}

/**
 * 停完 `targetAdsetId`，这个账户还剩几个在投的广告组。纯函数。
 * 每个组取最新一行；最新一行是「消失了」的不算；所属系列停了的（CAMPAIGN_PAUSED）不在在投状态里，也不算。
 */
export function countOtherDeliveringAdsets(rows: readonly FrameSnapRow[], targetAdsetId: string): number {
  const latest = new Map<string, FrameSnapRow>()
  for (const r of rows) {
    if (r.level !== 'adset') continue
    const prev = latest.get(r.entity_id)
    if (!prev || Date.parse(r.captured_at) > Date.parse(prev.captured_at)) latest.set(r.entity_id, r)
  }
  let n = 0
  for (const r of latest.values()) {
    if (r.entity_id === targetAdsetId || r.capture_reason === 'disappeared') continue
    if (DELIVERING_STATUSES.has(r.effective_status ?? '')) n += 1
  }
  return n
}

/** 碰平台之前只认刚抓的那一整份 kernel_pre（行按抓取时间倒序、每个实体都写一行），不拿更早几份里的组凑数。 */
export function latestCaptureOnly<T extends { captured_at: string }>(rows: readonly T[]): T[] {
  const first = rows[0]?.captured_at
  return first === undefined ? [] : rows.filter(r => r.captured_at === first)
}

/**
 * 两条框事实一起算。`rows` = 解析器已经按 `at` 读出来的这个账户的快照（按抓取时间倒序）：
 * 授权时是全部最新快照，碰平台之前只有 kernel_pre。
 */
export async function clientFrameFacts(
  sb: SupabaseClient,
  a: { clientId: string; actionKey: string; at: ResolveAt; rows: readonly FrameSnapRow[]; targetEntityId: string; now: Date },
): Promise<Pick<EnvelopeFacts, 'clientFrameAiActs' | 'otherDeliveringAdsetsInAccount'>> {
  const clientFrameAiActs = await readClientFrameAiActs(sb, a.clientId, a.actionKey, a.now)
  if (!clientFrameAiActs || a.actionKey !== 'ads.pause_unit') return { clientFrameAiActs }
  const rows = a.at === 'pre_provider' ? latestCaptureOnly(a.rows) : a.rows
  return { clientFrameAiActs, otherDeliveringAdsetsInAccount: countOtherDeliveringAdsets(rows, a.targetEntityId) }
}
