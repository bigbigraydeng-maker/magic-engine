/**
 * POST /api/clients/[id]/ad-health/auto-actions/[runId]/undo
 *
 * 申请撤回一条「自动处理记录」（暂停广告组 / 减预算）。只出一条等 PM 本人批准的内核动作，
 * 这一步不碰平台。仅 Magic Lab 内部账号。请求体不读。
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { createKernel } from '@/lib/kernel'
import { requestUndo, requireUndoRequestAccess } from '@/lib/action-submission/undo-auto-action'

export const dynamic = 'force-dynamic'

export async function POST(
  _req: NextRequest,
  { params }: { params: { id: string; runId: string } },
): Promise<NextResponse> {
  const access = await requireUndoRequestAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const result = await requestUndo(createKernel(supabaseAdmin), { clientId: params.id, access, sourceRunId: params.runId })
    return NextResponse.json(result, { status: result.status })
  } catch (e) {
    console.error('[ad-health/auto-actions/undo] 申请失败', { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: '这次没申请成，广告没有变。刷新再看。', wroteMeta: false }, { status: 500 })
  }
}
