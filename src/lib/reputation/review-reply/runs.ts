/** 读这个客户回评价的内核记录。`action_runs` 是唯一真相，不另记一张账。 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { RunStatus } from '@/lib/kernel/types'
import { REPLY_REVIEW_ACTION_KEY, REPLY_REVIEW_PRAISE_ACTION_KEY } from './keys'

const READ_LIMIT = 1000

export interface ReviewReplyRun {
  readonly id: string
  readonly actionKey: string
  readonly status: RunStatus
  readonly reviewName: string
  readonly reviewUpdateTime: string
  readonly replyText: string
  readonly createdAt: string
}

interface Row {
  id: string
  action_key: string
  status: RunStatus
  input: Record<string, unknown> | null
  created_at: string
}

/** 新的在前。读失败或读满都抛：少看一条旧记录就可能重复回一遍。 */
export async function loadReviewReplyRuns(sb: SupabaseClient, clientId: string, since: Date): Promise<ReviewReplyRun[]> {
  const { data, error } = await sb
    .from('action_runs')
    .select('id, action_key, status, input, created_at')
    .eq('client_id', clientId)
    .in('action_key', [REPLY_REVIEW_ACTION_KEY, REPLY_REVIEW_PRAISE_ACTION_KEY])
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false })
    .limit(READ_LIMIT)
  if (error) throw new Error(`读不到以前回过哪些评价：${error.message}`)
  const rows = (data ?? []) as unknown as Row[]
  if (rows.length >= READ_LIMIT) throw new Error('评价回复记录太多，一次读不完，这次先不发')
  return rows.map((r) => ({
    id: r.id,
    actionKey: r.action_key,
    status: r.status,
    reviewName: String(r.input?.review_name ?? ''),
    reviewUpdateTime: String(r.input?.review_update_time ?? ''),
    replyText: String(r.input?.reply_text ?? ''),
    createdAt: r.created_at,
  }))
}

export type ReviewHistory =
  | { readonly state: 'handled' }
  | { readonly state: 'new' }
  /** 自动回没发成，改请人看。字是现成的，不重写。 */
  | { readonly state: 'auto_failed'; readonly replyText: string }

/** 线上**还没有回复**的这条评价，我们处理到哪一步了。 */
export function historyOf(runs: readonly ReviewReplyRun[], reviewName: string, updateTime: string): ReviewHistory {
  const mine = runs.filter((r) => r.reviewName === reviewName && r.reviewUpdateTime === updateTime)
  if (mine.length === 0) return { state: 'new' }
  if (mine.some((r) => r.actionKey === REPLY_REVIEW_ACTION_KEY)) return { state: 'handled' }
  const auto = mine[0]
  if (auto.status === 'denied' || auto.status === 'dead_letter') return { state: 'auto_failed', replyText: auto.replyText }
  return { state: 'handled' }
}

/** 同一条评价可能排过几次。只留每条评价最新的一份，而且它还在等人点。 */
export function newestPendingRunIds(runs: readonly ReviewReplyRun[]): Set<string> {
  const seen = new Set<string>()
  const ids = new Set<string>()
  for (const run of runs) {
    if (run.actionKey !== REPLY_REVIEW_ACTION_KEY || run.status === 'dead_letter' || seen.has(run.reviewName)) continue
    seen.add(run.reviewName)
    if (run.status === 'pending_approval') ids.add(run.id)
  }
  return ids
}
