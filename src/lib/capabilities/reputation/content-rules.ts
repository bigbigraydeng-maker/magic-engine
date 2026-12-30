/**
 * 「好评自动回」凭什么这一次能自动发。内核在授权时、发出前各问一遍。
 *
 * 🔴 事实全部现读：设置从库里读、评价从 Google 读。提交方在 input 里写的星级不采信。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ContentRulesResolver } from '@/lib/kernel/deps'
import { isReviewReplyKilled, loadReviewReplyConfig, type ReviewReplyConfig } from '@/lib/reputation/review-reply/config'
import { REPLY_REVIEW_PRAISE_ACTION_KEY } from '@/lib/reputation/review-reply/keys'
import { checkReplyText } from '@/lib/reputation/review-reply/rules'
import { sameReplyText, type GbpReview } from '@/lib/gbp/reviews'
import { defaultReviewAccessDeps, readLiveReview, type ReviewAccessDeps } from './review-access'

export function contentRuleProblems(args: {
  readonly config: ReviewReplyConfig
  readonly live: GbpReview
  readonly replyText: string
  readonly reviewUpdateTime: string
}): string[] {
  const { config, live, replyText } = args
  const problems = checkReplyText(replyText, config.forbiddenPhrases)
  if (config.mode !== 'auto') problems.push('这个客户现在没开「好评自动回」')
  if (live.rating === null || live.rating < Math.max(4, config.autoMinRating)) problems.push('线上的星级没到自动回的线')
  if (live.updateTime !== args.reviewUpdateTime) problems.push('客人改过这条评价')
  if (live.reply && !sameReplyText(live.reply.comment, replyText)) problems.push('这条评价已经有别的回复')
  return problems
}

export function createReviewReplyRulesResolver(args: {
  readonly sb: SupabaseClient
  readonly access?: ReviewAccessDeps
  readonly env?: NodeJS.ProcessEnv
}): ContentRulesResolver {
  return async ({ clientId, actionKey, input }) => {
    if (actionKey !== REPLY_REVIEW_PRAISE_ACTION_KEY) return { unavailable: `没有给「${actionKey}」写内容规则` }
    if (isReviewReplyKilled(args.env)) return { within: false, reasons: ['评价回复的总刹车拉着'] }
    try {
      const config = await loadReviewReplyConfig(args.sb, clientId)
      const live = await readLiveReview(args.access ?? defaultReviewAccessDeps(), clientId, String(input.review_name))
      if (!live.ok) return { unavailable: live.reason }
      const reasons = contentRuleProblems({
        config,
        live: live.review,
        replyText: String(input.reply_text),
        reviewUpdateTime: String(input.review_update_time),
      })
      return reasons.length === 0 ? { within: true } : { within: false, reasons }
    } catch (e) {
      return { unavailable: e instanceof Error ? e.message : String(e) }
    }
  }
}
