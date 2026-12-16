/**
 * POST /api/clients/[id]/ad-health/auto-actions/undo-hold
 *
 * body: { actionKey }
 *
 * PM 回「恢复」：撤回之后同一类动作对这个客户改成了「要人批」，这里改回撤回前的规则。
 * 只认 PM 本人（加钱审批名单）。写规则在 lib 里做，这个路由不直接写表。
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePlanApproverAccess } from '@/lib/auth/client-access'
import { releaseUndoHoldByPm } from '@/lib/action-submission/undo-auto-action'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const access = await requirePlanApproverAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const raw: unknown = await req.json().catch(() => null)
  const actionKey = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).actionKey : null
  if (typeof actionKey !== 'string') return NextResponse.json({ error: '缺少动作类别' }, { status: 400 })
  try {
    const result = await releaseUndoHoldByPm(supabaseAdmin, { clientId: params.id, access, actionKey })
    return NextResponse.json(result, { status: result.status })
  } catch (e) {
    console.error('[ad-health/auto-actions/undo-hold] 恢复失败', { error: e instanceof Error ? e.message : String(e) })
    return NextResponse.json({ error: '这次没恢复成，规则没有变。刷新再看。' }, { status: 500 })
  }
}
