/**
 * POST /api/admin/prospecting/factory-email/batches/[batchId]/dispatch — advance a confirmed batch by at most one letter.
 *
 * The pace and the rolling daily cap are enforced on the server; calling more often only returns "wait".
 * The transport is the dry run: it records the attempt and sends nothing.
 */

import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { dispatchNext } from '@/lib/prospecting/factory-email/service'
import { createFactoryEmailStore } from '@/lib/prospecting/factory-email/store'
import { resolveFactoryTransport } from '@/lib/prospecting/factory-email/transport'
import { supabaseAdmin } from '@/lib/supabase'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

export async function POST(_req: Request, { params }: { params: { batchId: string } }): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!isUuid(params.batchId)) return NextResponse.json({ error: '找不到这一批。' }, { status: 404 })
  const transport = resolveFactoryTransport()
  try {
    const result = await dispatchNext(createFactoryEmailStore(supabaseAdmin), transport, {
      batchId: params.batchId.toLowerCase(), now: new Date(),
    })
    if (result.kind === 'not_found') return NextResponse.json({ error: '找不到这一批。' }, { status: 404 })
    if (result.kind === 'not_confirmed') {
      return NextResponse.json({ error: '这一批还没有人确认放行，一封都不会发。', reason: 'not_confirmed' }, { status: 409 })
    }
    if (result.kind === 'changed_after_confirm') {
      return NextResponse.json({ error: '这一批的名单或信件在确认之后被改过，已停下，一封都不会再发。', reason: 'changed_after_confirm' }, { status: 409 })
    }
    return NextResponse.json({ ...result, mode: transport.mode })
  } catch (err) {
    console.error('[factory-email/dispatch] 推进失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '这一步没跑成，结果先当作不明，不要重复点。', reason: 'store_failed' }, { status: 503 })
  }
}
