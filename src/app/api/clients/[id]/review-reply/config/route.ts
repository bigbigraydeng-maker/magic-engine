/**
 * 谷歌评价自动回复 · 设置。
 *
 * GET   当前设置（没有行 = 关）+ Google 商家页连上没有 + 总刹车拉没拉。
 * PATCH 存设置，并把内核的放行规则改成同一档。
 *       打开、或在开着的时候改内容，只有内部管理员能做；关掉，谁都能做。
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireDashboardClientAccess } from '@/lib/auth/client-access'
import { loadGbpConnection } from '@/lib/gbp/auth'
import {
  isReviewReplyKilled,
  isReviewReplyMode,
  loadReviewReplyConfig,
  parseReviewReplyConfig,
  saveReviewReplyConfig,
  toReviewReplyRow,
  type ReviewReplyConfig,
} from '@/lib/reputation/review-reply/config'
import { syncReviewReplyPolicies } from '@/lib/reputation/review-reply/policy'

export const dynamic = 'force-dynamic'

interface RouteParams { params: { id: string } }

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  const access = await requireDashboardClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const [config, connection] = await Promise.all([
      loadReviewReplyConfig(supabaseAdmin, params.id),
      loadGbpConnection(params.id),
    ])
    return NextResponse.json({
      config: toReviewReplyRow(config),
      connected: connection !== null,
      store_picked: Boolean(connection?.location_name),
      killed: isReviewReplyKilled(),
      can_edit: access.tier === 'admin',
    })
  } catch (e) {
    console.error('[review-reply/config] 读设置失败:', e)
    return NextResponse.json({ error: '设置读不出来，稍后再试' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  const access = await requireDashboardClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const email = access.user.email
  if (!email) return NextResponse.json({ error: '登录账号没有邮箱，没法记录是谁改的' }, { status: 400 })

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body || typeof body !== 'object' || !isReviewReplyMode(body.mode)) {
    return NextResponse.json({ error: '档位只能是关、先给人看、好评自动回' }, { status: 400 })
  }
  const isAdmin = access.tier === 'admin'
  if (!isAdmin && body.mode !== 'off') {
    return NextResponse.json({ error: '只有 Magic Engine 内部人员可以打开或改这个功能，你可以把它关掉。' }, { status: 403 })
  }

  try {
    const next: ReviewReplyConfig = isAdmin
      ? parseReviewReplyConfig(body)
      : { ...(await loadReviewReplyConfig(supabaseAdmin, params.id)), mode: 'off' }
    // 先存设置再改放行规则：发出前那道检查读的是设置，所以「关」存上的那一刻就已经停了
    await saveReviewReplyConfig(supabaseAdmin, params.id, next, email)
    await syncReviewReplyPolicies(supabaseAdmin, params.id, next.mode, `review-reply:${email}`)
    return NextResponse.json({ ok: true, config: toReviewReplyRow(next) })
  } catch (e) {
    console.error('[review-reply/config] 存设置失败:', e)
    return NextResponse.json({ error: '没有完全存好，请再点一次保存。没存好之前不会自动发。' }, { status: 500 })
  }
}
