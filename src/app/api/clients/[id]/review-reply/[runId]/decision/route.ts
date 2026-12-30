/**
 * 一条评价回复：发出 / 不发。
 *
 * POST { resolution: 'approve' | 'reject', expectedDecisionId, replyText? }
 * 点「发出」= 批准并立刻发到 Google（文字以 replyText 为准）。操作人只认登录会话里的邮箱。
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePlanApproverAccess } from '@/lib/auth/client-access'
import { createKernel } from '@/lib/kernel'
import { KernelError } from '@/lib/kernel/errors'
import type { ActionRun } from '@/lib/kernel/types'
import { approveReviewReply, rejectReviewReply, type ReviewReplyOutcome } from '@/lib/action-submission/review-reply'
import { assertActorMayApproveAction, parseExpectedDecisionId } from '@/lib/kernel-approval/service'
import { ApprovalError } from '@/lib/kernel-approval/errors'
import { REPLY_REVIEW_ACTION_KEY } from '@/lib/reputation/review-reply/keys'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

interface Body {
  readonly resolution: 'approve' | 'reject'
  readonly expectedDecisionId: string
  readonly replyText?: string
}

const fail = (error: string, status: number): NextResponse => NextResponse.json({ error }, { status })

function parseBody(raw: unknown): Body | null {
  if (typeof raw !== 'object' || raw === null) return null
  const o = raw as Record<string, unknown>
  if (o.resolution !== 'approve' && o.resolution !== 'reject') return null
  if (o.replyText !== undefined && (typeof o.replyText !== 'string' || o.replyText.trim() === '')) return null
  return {
    resolution: o.resolution,
    expectedDecisionId: parseExpectedDecisionId(o.expectedDecisionId),
    ...(typeof o.replyText === 'string' ? { replyText: o.replyText } : {}),
  }
}

function toResponse(outcome: ReviewReplyOutcome, resolution: Body['resolution']): NextResponse {
  const sent = outcome.kind === 'succeeded' || outcome.kind === 'idempotent_hit'
  if (resolution === 'reject' || sent) return NextResponse.json({ ok: true, sent, kind: outcome.kind })
  return NextResponse.json({ error: outcome.humanReason ?? '没有发出去，刷新一下看看', kind: outcome.kind }, { status: 409 })
}

export async function POST(req: NextRequest, { params }: { params: { id: string; runId: string } }): Promise<NextResponse> {
  const access = await requirePlanApproverAccess(params.id)
  if (!access.ok) return fail(access.error, access.status)
  const email = access.user.email
  if (!email) return fail('登录账号没有邮箱，没法记录是谁点的', 400)

  try {
    const body = parseBody(await req.json().catch(() => null))
    if (!body) return fail('提交的内容不完整，刷新一下再点', 400)
    const kernel = createKernel(supabaseAdmin)
    const run: ActionRun | null = await kernel.requireRun(params.runId).catch(() => null)
    if (!run || run.client_id !== params.id || run.action_key !== REPLY_REVIEW_ACTION_KEY) {
      return fail('找不到这条回复', 404)
    }
    if (body.resolution === 'reject') {
      return toResponse(await rejectReviewReply(kernel, run.id, email, '不发', body.expectedDecisionId), 'reject')
    }
    assertActorMayApproveAction(run, access.tier)
    return toResponse(await approveReviewReply(kernel, run, email, body.expectedDecisionId, body.replyText), 'approve')
  } catch (e) {
    if (e instanceof KernelError) return fail(e.humanReason, 409)
    if (e instanceof ApprovalError) return fail(e.humanReason, 403)
    // 可能已经发出去了才出的错，所以不说「没发」
    console.error('[review-reply/decision] 未预期的失败:', e)
    return fail('这次的结果不确定。先刷新看看这条还在不在，别连着再点', 500)
  }
}
