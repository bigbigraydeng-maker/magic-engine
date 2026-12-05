/**
 * GET /api/clients/[id]/ad-health/auto-actions
 *
 * 最近 30 天经 ME 内核真实执行过的广告收缩动作（暂停 / 减预算）：
 * 改前改后、读回、前后各 7 天的花费和结果，以及每条能不能撤回、撤到哪一步。只读。仅内部人员。
 * `canApprove`：当前登录的人是不是 PM 本人（加钱审批名单）——只决定按钮显不显示，批准时服务端还会再判。
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { loadAutoActions } from '@/lib/ads-strategy/auto-actions/load'
import { isSpendApproverEmail } from '@/lib/auth/whitelist'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const access = await requireOperatorAccess(params.id)
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }
  try {
    const { records, truncated, undo, holds } = await loadAutoActions(params.id, supabaseAdmin)
    const canApprove = isSpendApproverEmail(access.user.email ?? '')
    return NextResponse.json({ success: true, records, truncated, undo, holds, canApprove })
  } catch (e) {
    console.warn('[api/ad-health/auto-actions] 读取失败', {
      error: e instanceof Error ? e.message : String(e),
    })
    return NextResponse.json({ error: '读不到自动处理记录，稍后再试' }, { status: 500 })
  }
}
