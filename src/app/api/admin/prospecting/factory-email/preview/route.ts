/**
 * POST /api/admin/prospecting/factory-email/preview — vet an imported factory list and store it as a draft batch.
 * Sends nothing and queues nothing: a draft only moves after the confirm gate.
 */

import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { buildPreview } from '@/lib/prospecting/factory-email/service'
import { createFactoryEmailStore } from '@/lib/prospecting/factory-email/store'
import { resolveFactoryTransport } from '@/lib/prospecting/factory-email/transport'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function POST(req: Request): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  const actorEmail = admin.user.email?.trim().toLowerCase()
  if (!actorEmail) return NextResponse.json({ error: '无法确认操作人身份。' }, { status: 403 })

  const payload = (await req.json().catch(() => null)) as { text?: unknown; batchLimit?: unknown; minIntervalSeconds?: unknown } | null
  try {
    const result = await buildPreview(createFactoryEmailStore(supabaseAdmin), {
      text: payload?.text, batchLimit: payload?.batchLimit, minIntervalSeconds: payload?.minIntervalSeconds,
      actorEmail, now: new Date(),
    })
    if (!result.ok) return NextResponse.json({ error: result.error, reason: 'invalid_input' }, { status: 400 })
    return NextResponse.json({ ...result, mode: resolveFactoryTransport().mode })
  } catch (err) {
    console.error('[factory-email/preview] 核对名单失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到「不再联系」名单或发送记录，没有生成预览。稍后再试。' }, { status: 503 })
  }
}
