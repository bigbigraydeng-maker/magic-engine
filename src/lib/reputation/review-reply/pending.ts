/** 等人点的回复，给设置页和今日待办用。 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { listPendingRunsForActionForClient } from '@/lib/kernel-approval/action-pending'
import { REPLY_REVIEW_ACTION_KEY } from './keys'
import { loadReviewReplyRuns, newestPendingRunIds } from './runs'

export interface PendingReviewReply {
  readonly runId: string
  /** null = 审批记录对不上，谁都点不了，页面要如实说 */
  readonly expectedDecisionId: string | null
  readonly rating: number | null
  readonly author: string
  readonly reviewText: string
  readonly replyText: string
  readonly reasons: readonly string[]
  readonly createdAt: string
}

/** 等着点的多久以前排的都要看得到。 */
const HISTORY_SINCE = new Date('2026-01-01T00:00:00Z')

export async function listPendingReviewReplies(sb: SupabaseClient, clientId: string): Promise<PendingReviewReply[]> {
  const [pending, runs] = await Promise.all([
    listPendingRunsForActionForClient(sb, REPLY_REVIEW_ACTION_KEY, clientId),
    loadReviewReplyRuns(sb, clientId, HISTORY_SINCE),
  ])
  const current = newestPendingRunIds(runs)
  return pending.items
    .filter(({ run }) => current.has(run.id))
    .map(({ run, expectedDecisionId }) => {
      const reasons = (run.evidence as { person_reasons?: unknown } | null)?.person_reasons
      return {
        runId: run.id,
        expectedDecisionId,
        rating: typeof run.input.rating === 'number' && run.input.rating > 0 ? run.input.rating : null,
        author: String(run.input.author ?? ''),
        reviewText: String(run.input.review_text ?? ''),
        replyText: String(run.input.reply_text ?? ''),
        reasons: Array.isArray(reasons) ? reasons.map(String) : [],
        createdAt: run.created_at,
      }
    })
}
