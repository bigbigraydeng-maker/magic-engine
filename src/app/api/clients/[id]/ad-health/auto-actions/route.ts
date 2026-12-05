/**
 * GET /api/clients/[id]/ad-health/auto-actions
 *
 * 最近 30 天经 ME 内核真实执行过的广告收缩动作（暂停 / 减预算）：
 * 改前改后、读回、前后各 7 天的花费和结果。只读。仅内部人员。
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { loadAutoActions } from '@/lib/ads-strategy/auto-actions/load'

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
    const { records, truncated } = await loadAutoActions(params.id, supabaseAdmin)
    return NextResponse.json({ success: true, records, truncated })
  } catch (e) {
    console.warn('[api/ad-health/auto-actions] 读取失败', {
      error: e instanceof Error ? e.message : String(e),
    })
    return NextResponse.json({ error: '读不到自动处理记录，稍后再试' }, { status: 500 })
  }
}
