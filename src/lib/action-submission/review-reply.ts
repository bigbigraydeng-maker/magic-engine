/**
 * 回 Google 评价 → 内核提交、批准即执行、不发。只接这两个动作。
 *
 * 人改了字再发：先按新文字提交一份并立刻批准执行，成功了才把旧的那份标成不发。
 * 顺序反过来的话，中间断一次，这条评价就两头都没了。
 */

import { approveAndRun, rejectPendingRun, runAction, type ActionRunOutcome } from '@/lib/kernel/runner'
import { KernelError } from '@/lib/kernel/errors'
import type { KernelDeps } from '@/lib/kernel/deps'
import type { ActionRun } from '@/lib/kernel/types'
import { isUuid } from '@/lib/validation-utils'
import { REPLY_REVIEW_ACTION_KEY, REPLY_REVIEW_PRAISE_ACTION_KEY } from '@/lib/reputation/review-reply/keys'

/** 只要这几样。不引用读评价的模块：提交层不许认识任何平台。 */
export interface ReviewToAnswer {
  readonly name: string
  readonly updateTime: string
  readonly rating: number | null
  readonly author: string | null
  readonly text: string | null
}

export interface ReviewReplySubmission {
  readonly clientId: string
  readonly route: 'auto' | 'person'
  readonly review: ReviewToAnswer
  readonly replyText: string
  /** 为什么要人看；自动的为空。进 evidence，设置页会显示。 */
  readonly personReasons: readonly string[]
  readonly triggeredByRef: string
}

export interface ReviewReplyOutcome {
  readonly runId: string
  readonly kind: ActionRunOutcome['kind']
  readonly humanReason: string | null
}

const toOutcome = (o: ActionRunOutcome): ReviewReplyOutcome => ({ runId: o.run.id, kind: o.kind, humanReason: o.humanReason })

export async function submitReviewReply(deps: KernelDeps, s: ReviewReplySubmission): Promise<ReviewReplyOutcome> {
  const auto = s.route === 'auto'
  const outcome = await runAction(deps, {
    clientId: s.clientId,
    actionKey: auto ? REPLY_REVIEW_PRAISE_ACTION_KEY : REPLY_REVIEW_ACTION_KEY,
    purpose: 'maintenance',
    triggeredBy: 'signal',
    triggeredByRef: s.triggeredByRef,
    rationale: auto ? '好评，内容检查全过，自动回' : `要人看：${s.personReasons.join('；') || '按设置先给人看'}`,
    evidence: { person_reasons: [...s.personReasons] },
    input: {
      review_name: s.review.name,
      review_update_time: s.review.updateTime,
      rating: s.review.rating ?? 0,
      author: s.review.author ?? '',
      review_text: s.review.text ?? '',
      reply_text: s.replyText,
    },
  }, auto ? {} : { requireHumanApproval: true })
  return toOutcome(outcome)
}

function requireSeenDecisionId(id: unknown): string {
  if (typeof id !== 'string' || !isUuid(id.trim())) {
    throw new KernelError('INVALID_INPUT', '没法确认你批的是你看见的那一份，这次没有发。刷新一下再点')
  }
  return id.trim().toLowerCase()
}

export async function rejectReviewReply(
  deps: KernelDeps,
  runId: string,
  email: string,
  reason: string,
  expectedDecisionId: string,
): Promise<ReviewReplyOutcome> {
  const seen = requireSeenDecisionId(expectedDecisionId)
  return toOutcome(await rejectPendingRun(deps, runId, email, reason, { expectedDecisionId: seen }))
}

export async function approveReviewReply(
  deps: KernelDeps,
  run: ActionRun,
  email: string,
  expectedDecisionId: string,
  editedText?: string,
): Promise<ReviewReplyOutcome> {
  const seen = requireSeenDecisionId(expectedDecisionId)
  const text = editedText?.trim()
  if (!text || text === run.input.reply_text) {
    return toOutcome(await approveAndRun(deps, run.id, email, { expectedDecisionId: seen }))
  }
  // 改字也必须是对着现在这一份改的：别的窗口已经处理掉的，不能再借旧页面发一条
  if (run.status !== 'pending_approval' || run.authorization_decision_id?.toLowerCase() !== seen) {
    throw new KernelError('STALE_DECISION', '这一条刚被别人处理过，这次没有发。刷新一下再看')
  }
  return approveEdited(deps, run, email, seen, text)
}

async function approveEdited(
  deps: KernelDeps,
  run: ActionRun,
  email: string,
  oldDecisionId: string,
  text: string,
): Promise<ReviewReplyOutcome> {
  const submitted = await runAction(deps, {
    clientId: run.client_id,
    actionKey: REPLY_REVIEW_ACTION_KEY,
    purpose: 'maintenance',
    triggeredBy: 'signal',
    triggeredByRef: run.id,
    rationale: '人改过文字后发出',
    evidence: { edited_from_run_id: run.id },
    input: { ...run.input, reply_text: text },
  }, { requireHumanApproval: true })
  const decisionId = submitted.run.authorization_decision_id
  if (submitted.kind !== 'pending_approval' || !decisionId) return toOutcome(submitted)
  const done = await approveAndRun(deps, submitted.run.id, email, { expectedDecisionId: decisionId })
  if (done.kind === 'succeeded') {
    try {
      await rejectPendingRun(deps, run.id, email, '改过文字的那一版已经发出', { expectedDecisionId: oldDecisionId })
    } catch (e) {
      // 回复已经发出，旧草稿没标掉不影响结果：列表只认同一条评价最新的一份
      console.warn('[review-reply] 旧草稿没标掉:', e instanceof Error ? e.message : e)
    }
  }
  return toOutcome(done)
}
