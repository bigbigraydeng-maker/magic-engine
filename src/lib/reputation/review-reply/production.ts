/** 把引擎接到真的 Google、内核和模型上。每日任务和设置页「先看看」共用。 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { callClaudeChat } from '@/lib/anthropic/client'
import { submitReviewReply } from '@/lib/action-submission/review-reply'
import { getGbpAccessToken } from '@/lib/gbp/auth'
import { resolveGbpLocation } from '@/lib/gbp/location'
import { listGbpReviews } from '@/lib/gbp/reviews'
import { createKernel } from '@/lib/kernel'
import type { ReviewReplyClient, ReviewReplyEngineDeps } from './run'
import { loadReviewReplyRuns } from './runs'

export function reviewReplyEngineDeps(sb: SupabaseClient): ReviewReplyEngineDeps {
  return {
    resolveLocation: resolveGbpLocation,
    getToken: getGbpAccessToken,
    listReviews: listGbpReviews,
    loadRuns: (clientId, since) => loadReviewReplyRuns(sb, clientId, since),
    llm: callClaudeChat,
    submit: (submission) => submitReviewReply(createKernel(sb), submission),
  }
}

export async function loadReviewReplyClient(sb: SupabaseClient, clientId: string): Promise<ReviewReplyClient> {
  const { data, error } = await sb.from('clients').select('id, name, domain').eq('id', clientId).maybeSingle()
  if (error) throw new Error(`读不到客户资料：${error.message}`)
  if (!data) throw new Error('找不到这个客户')
  return data as ReviewReplyClient
}
