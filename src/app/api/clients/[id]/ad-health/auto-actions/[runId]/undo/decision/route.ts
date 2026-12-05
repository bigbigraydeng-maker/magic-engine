/**
 * POST /api/clients/[id]/ad-health/auto-actions/[runId]/undo/decision
 *
 * body: { undoRunId, resolution: 'approve' | 'reject', expectedDecisionId, reason? }
 *
 * PM 本人批准 → 内核执行撤回（原样恢复到 AI 改之前）、回读、记回执。驳回 → 广告不变。
 * 批准只认加钱审批名单里的人；`expectedDecisionId` 是页面上那条等批记录的审批请求 id，对不上就不批。
 * 操作者身份只来自登录会话。
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { createKernel } from '@/lib/kernel'
import { KernelError } from '@/lib/kernel/errors'
import { requirePlanApproverAccess } from '@/lib/auth/client-access'
import { parseExpectedDecisionId } from '@/lib/kernel-approval/service'
import { ApprovalError } from '@/lib/kernel-approval/errors'
import { isUuid } from '@/lib/validation-utils'
import { decideUndo } from '@/lib/action-submission/undo-auto-action'

export const dynamic = 'force-dynamic'

interface Body { undoRunId: string; resolution: 'approve' | 'reject'; expectedDecisionId: string; reason?: string }

function parseBody(raw: unknown): Body | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: '请求内容不是合法的 JSON 对象' }
  const r = raw as Record<string, unknown>
  if (typeof r.undoRunId !== 'string' || !isUuid(r.undoRunId)) return { error: '缺少撤回记录编号' }
  if (r.resolution !== 'approve' && r.resolution !== 'reject') return { error: 'resolution 只能是 approve 或 reject' }
  if (r.reason !== undefined && typeof r.reason !== 'string') return { error: 'reason 必须是文字' }
  try {
    const expectedDecisionId = parseExpectedDecisionId(r.expectedDecisionId)
    return { undoRunId: r.undoRunId, resolution: r.resolution, expectedDecisionId, ...(r.reason ? { reason: r.reason.slice(0, 200) } : {}) }
  } catch (e) {
    return { error: e instanceof ApprovalError ? e.humanReason : '缺少 expectedDecisionId' }
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string; runId: string } },
): Promise<NextResponse> {
  const access = await requirePlanApproverAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const body = parseBody(await req.json().catch(() => null))
  if ('error' in body) return NextResponse.json({ error: body.error }, { status: 400 })
  try {
    const result = await decideUndo(createKernel(supabaseAdmin), {
      clientId: params.id, access, sourceRunId: params.runId, ...body,
    })
    return NextResponse.json(result, { status: result.status })
  } catch (e) {
    if (e instanceof KernelError) return NextResponse.json({ error: e.humanReason, code: e.code, wroteMeta: false }, { status: 409 })
    // 结果不确定就说不确定：失败可能发生在写平台之后。
    console.error('[ad-health/auto-actions/undo/decision] 未预期的失败', { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: '这次结果不确定——刷新看这条记录现在是什么状态，别连着再点。' }, { status: 500 })
  }
}
