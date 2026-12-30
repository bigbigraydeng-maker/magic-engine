/**
 * 「先看看」：用页面上还没保存的设置，真读评价、真写回复，**不提交、不发**。最多 5 条。
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requirePlanApproverAccess } from '@/lib/auth/client-access'
import { parseReviewReplyConfig } from '@/lib/reputation/review-reply/config'
import { loadReviewReplyClient, reviewReplyEngineDeps } from '@/lib/reputation/review-reply/production'
import { runReviewReplyForClient } from '@/lib/reputation/review-reply/run'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const PREVIEW_LIMIT = 5

export async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePlanApproverAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const asked = parseReviewReplyConfig(body)
  // 关着的时候看的是「打开好评自动回之后会怎样」
  const config = { ...asked, mode: asked.mode === 'off' ? ('auto' as const) : asked.mode, maxRepliesPerRun: PREVIEW_LIMIT }
  try {
    const client = await loadReviewReplyClient(supabaseAdmin, params.id)
    const receipt = await runReviewReplyForClient(reviewReplyEngineDeps(supabaseAdmin), {
      client, config, now: new Date(), dryRun: true, ref: 'settings-preview',
    })
    return NextResponse.json({ receipt })
  } catch (e) {
    console.error('[review-reply/preview] 失败:', e)
    return NextResponse.json({ error: '没看成，稍后再试。没有发出任何东西。' }, { status: 500 })
  }
}
