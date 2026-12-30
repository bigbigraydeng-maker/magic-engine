/**
 * Capability · 回一条 Google 评价。`publish` 写，`readback` 从 Google 读回来逐字对。
 *
 * 🔴 发之前总是先读线上那条：评价被改过、已有别的回复 → 停手，不覆盖别人写的。
 * 🔴 撤回只删我们自己发的那一段：线上文字对不上就不删。
 */

import { KernelError, RetryableCapabilityError } from '@/lib/kernel/errors'
import type { CapabilityImplementation, CapabilityStepResult, OutwardRollbackResult } from '@/lib/kernel/types'
import { deleteGbpReviewReply, putGbpReviewReply } from '@/lib/gbp/review-replies'
import { sameReplyText } from '@/lib/gbp/reviews'
import { isReviewReplyKilled } from '@/lib/reputation/review-reply/config'
import { defaultReviewAccessDeps, readLiveReview, type LiveReviewResult, type ReviewAccessDeps } from './review-access'

/** Google 单条回复上限 4096 字节；人手改的字也要过这一条。 */
const MAX_REPLY_BYTES = 4096

export interface ReplyReviewDeps extends ReviewAccessDeps {
  putReply: typeof putGbpReviewReply
  deleteReply: typeof deleteGbpReviewReply
  isKilled: () => boolean
}

const defaultDeps = (): ReplyReviewDeps => ({
  ...defaultReviewAccessDeps(),
  putReply: putGbpReviewReply,
  deleteReply: deleteGbpReviewReply,
  isKilled: () => isReviewReplyKilled(),
})

interface ReplyInput { readonly reviewName: string; readonly updateTime: string; readonly replyText: string }

function parseInput(input: Readonly<Record<string, unknown>>): ReplyInput {
  const { review_name: reviewName, review_update_time: updateTime, reply_text: replyText } = input
  if (typeof reviewName !== 'string' || typeof updateTime !== 'string' || typeof replyText !== 'string') {
    throw new KernelError('INVALID_INPUT', '这条回复缺了评价编号或正文')
  }
  return { reviewName, updateTime, replyText }
}

function requireLive(live: LiveReviewResult): Extract<LiveReviewResult, { ok: true }> {
  if (live.ok) return live
  if (live.transient) throw new RetryableCapabilityError(live.reason)
  throw new KernelError('INVALID_STATE', live.reason)
}

async function publish(
  deps: ReplyReviewDeps,
  clientId: string,
  input: ReplyInput,
  attempt: number,
): Promise<CapabilityStepResult> {
  if (deps.isKilled()) throw new KernelError('INVALID_STATE', '评价回复的总刹车拉着，没有发')
  const bytes = new TextEncoder().encode(input.replyText).length
  if (input.replyText.trim() === '' || bytes > MAX_REPLY_BYTES) {
    throw new KernelError('INVALID_INPUT', '回复是空的，或超过 Google 允许的长度，没有发')
  }
  const live = requireLive(await readLiveReview(deps, clientId, input.reviewName))
  if (live.review.updateTime !== input.updateTime) {
    throw new KernelError('INVALID_STATE', '客人改过这条评价，这段回复是照旧内容写的，没有发')
  }
  if (live.review.reply) {
    if (!sameReplyText(live.review.reply.comment, input.replyText)) {
      throw new KernelError('INVALID_STATE', '这条评价已经有别的回复，没有覆盖它')
    }
    // 重试时看到的同一段字，是上一次发出去但没收到回音的那条，算我们发的
    return { costActualUsd: 0, output: { review_name: input.reviewName, published: true, already_present: attempt <= 1 } }
  }
  const sent = await deps.putReply(input.reviewName, input.replyText, live.accessToken)
  if (!sent.ok) {
    if (sent.reason === 'api_failed' || sent.reason === 'rate_limited') throw new RetryableCapabilityError(sent.detail)
    throw new KernelError('INVALID_STATE', `Google 没收下这条回复（${sent.detail}）`)
  }
  return { costActualUsd: 0, output: { review_name: input.reviewName, published: true, already_present: false } }
}

async function readback(deps: ReplyReviewDeps, clientId: string, input: ReplyInput): Promise<CapabilityStepResult> {
  const live = requireLive(await readLiveReview(deps, clientId, input.reviewName))
  // Google 刚收下时可能还读不到：抛可重试的错，等一下再读
  if (!live.review.reply) throw new RetryableCapabilityError('发出去了，但从 Google 还读不到这条回复')
  const passed = sameReplyText(live.review.reply.comment, input.replyText)
  return {
    costActualUsd: 0,
    output: { review_name: input.reviewName, published: true },
    verification: {
      method: 'review_reply_readback',
      passed,
      checks: [{ name: '线上回复和批准的文字一致', passed }],
      ...(passed ? {} : { failure_reason: '线上的回复和批准的文字不一样' }),
    },
  }
}

async function rollback(
  deps: ReplyReviewDeps,
  clientId: string,
  input: ReplyInput,
  priorOutputs: Readonly<Record<string, Record<string, unknown>>>,
): Promise<OutwardRollbackResult> {
  const noop = (reason: string): OutwardRollbackResult => ({ ok: true, rollbackKind: 'noop', detail: { reason } })
  const failed = (reason: string): OutwardRollbackResult => ({
    ok: false, rollbackKind: 'provider_native', detail: { review_name: input.reviewName }, failure_reason: reason,
  })
  if (!priorOutputs.publish) return noop('没有发出过')
  if (priorOutputs.publish.already_present === true) return noop('这段回复在我们动手之前就在，不是这次发的')
  const live = await readLiveReview(deps, clientId, input.reviewName)
  if (!live.ok) return failed(live.reason)
  if (!live.review.reply) return noop('线上没有回复，不用撤')
  if (!sameReplyText(live.review.reply.comment, input.replyText)) return noop('线上的回复不是这次发的，没有动它')
  const removed = await deps.deleteReply(input.reviewName, live.accessToken)
  if (!removed.ok) return failed(`Google 没删掉这条回复（${removed.detail}）`)
  return { ok: true, rollbackKind: 'provider_native', detail: { review_name: input.reviewName, deleted: true } }
}

export function createReplyReviewCapability(
  actionKey: 'reputation.reply_review' | 'reputation.reply_review_praise',
  overrides: Partial<ReplyReviewDeps> = {},
): CapabilityImplementation {
  const deps: ReplyReviewDeps = { ...defaultDeps(), ...overrides }
  return {
    actionKey,
    version: 1,
    steps: {
      publish: ({ ctx, runInput, attempt }) => publish(deps, ctx.clientId, parseInput(runInput), attempt),
      readback: ({ ctx, runInput }) => readback(deps, ctx.clientId, parseInput(runInput)),
    },
    rollback: (step, priorOutputs) => rollback(deps, step.ctx.clientId, parseInput(step.runInput), priorOutputs),
  }
}
