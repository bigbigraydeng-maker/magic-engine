/** 等人点的评价回复。只给内部人员。 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePlanApproverAccess } from '@/lib/auth/client-access'
import { listPendingReviewReplies } from '@/lib/reputation/review-reply/pending'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePlanApproverAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    return NextResponse.json({ items: await listPendingReviewReplies(supabaseAdmin, params.id) })
  } catch (e) {
    console.error('[review-reply/pending] 读取失败:', e)
    return NextResponse.json({ error: '等你点的回复读不出来，稍后再试' }, { status: 500 })
  }
}
