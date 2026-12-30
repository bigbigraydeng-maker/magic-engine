/**
 * 谷歌评价回复的待办：等你点的（每个客户一条），和今天没跑成的。
 * 通用待办不再列这两个动作（登记在 `dedicated-approval-entries.ts`），所以这里读失败也必须出一条。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { REVIEW_REPLY_JOB } from '@/lib/inngest/functions/review-reply-daily'
import { listPendingRunsForActionAllClients } from '@/lib/kernel-approval/action-pending'
import { listPendingReviewReplies, type PendingReviewReply } from '@/lib/reputation/review-reply/pending'
import { REPLY_REVIEW_ACTION_KEY, reviewReplySettingsPath } from '@/lib/reputation/review-reply/keys'
import type { ReviewReplyReceipt } from '@/lib/reputation/review-reply/run'
import type { ManualItem } from './manual-item-types'

export type ReviewReplyItemKind = 'review_reply_pending' | 'review_reply_failed'

const APP_BASE = 'https://app.magicengine.com.au'
const RECEIPT_FRESH_DAYS = 2

export function pendingItem(clientId: string, clientName: string, pending: readonly PendingReviewReply[]): ManualItem {
  const low = pending.filter((p) => p.rating !== null && p.rating <= 3).length
  const stuck = pending.filter((p) => p.expectedDecisionId === null).length
  return {
    kind: 'review_reply_pending',
    client_id: clientId,
    client_name: clientName,
    what: `${clientName} 有 ${pending.length} 条谷歌评价的回复写好了，等你点${low > 0 ? `，其中 ${low} 条是 3 星以下` : ''}。你不点就不会发。`,
    how: '打开链接，每条都能先改字，再点「发出」或「不发」。' +
      (stuck > 0 ? `有 ${stuck} 条的审批记录对不上，点不了，回我一句「查一下评价回复」。` : ''),
    href: `${APP_BASE}${reviewReplySettingsPath(clientId)}`,
  }
}

function infraItem(what: string): ManualItem {
  return {
    kind: 'review_reply_failed', client_id: 'infra', client_name: 'Magic Engine 后台', what,
    how: '这条不用你动手，回我一句「查一下评价回复」，我去看。', href: '',
  }
}

async function pushPending(sb: SupabaseClient, items: ManualItem[], nameOf: (id: string) => string): Promise<void> {
  try {
    const all = await listPendingRunsForActionAllClients(sb, REPLY_REVIEW_ACTION_KEY)
    for (const clientId of Array.from(new Set(all.items.map((i) => i.run.client_id)))) {
      const pending = await listPendingReviewReplies(sb, clientId)
      if (pending.length > 0) items.push(pendingItem(clientId, nameOf(clientId), pending))
    }
    if (all.hasMore) items.push(infraItem('等你点的评价回复太多，今天没列全。'))
  } catch (e) {
    const why = (e instanceof Error ? e.message : String(e)).slice(0, 160)
    items.push(infraItem(`「等你点的评价回复」今天读不出来（${why}），可能有回复在等你，这里看不到。`))
  }
}

export function failedItem(r: ReviewReplyReceipt, clientName: string): ManualItem | null {
  if (r.status === 'done') return null
  return {
    kind: 'review_reply_failed',
    client_id: r.client_id,
    client_name: clientName,
    what: `${clientName} 的谷歌评价今天没回成：${r.error ?? '原因没记下来'}。新评价可能还没人回。`,
    how: r.status === 'not_connected'
      ? '打开链接看连接状态。要重新连接的话，用管理这家店的 Google 账号登录一次就行。'
      : '这条不用你动手，回我一句「查一下评价回复」，我去看。',
    href: r.status === 'not_connected' ? `${APP_BASE}${reviewReplySettingsPath(r.client_id)}` : '',
  }
}

async function pushFailures(sb: SupabaseClient, items: ManualItem[], now: Date, nameOf: (id: string) => string): Promise<void> {
  const { data, error } = await sb
    .from('cron_run_logs')
    .select('finished_at, summary')
    .eq('job_name', REVIEW_REPLY_JOB)
    .order('started_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  const run = (data ?? [])[0] as { finished_at: string | null; summary: { clients?: ReviewReplyReceipt[] } | null } | undefined
  const age = run?.finished_at ? (now.getTime() - Date.parse(run.finished_at)) / 86_400_000 : NaN
  // 该跑没跑归定时任务健康检查管，这里只说跑了但没成的
  if (!(age <= RECEIPT_FRESH_DAYS) || !Array.isArray(run?.summary?.clients)) return
  for (const receipt of run.summary.clients) {
    const item = failedItem(receipt, nameOf(receipt.client_id))
    if (item) items.push(item)
  }
}

export async function pushReviewReplyItems(
  sb: SupabaseClient,
  items: ManualItem[],
  now: Date,
  nameOf: (id: string) => string,
): Promise<void> {
  await pushPending(sb, items, nameOf)
  await pushFailures(sb, items, now, nameOf)
}
