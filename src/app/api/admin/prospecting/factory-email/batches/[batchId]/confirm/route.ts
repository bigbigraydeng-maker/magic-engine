/**
 * POST /api/admin/prospecting/factory-email/batches/[batchId]/confirm — the single human confirmation.
 *
 * Body (nothing else is accepted): { resolution: 'confirm', fingerprint, confirmCount }
 *
 * Only a named internal person on FACTORY_OUTREACH_CONFIRMER_EMAILS may confirm; an agent-marked
 * request never can. Unset allowlist = nobody can. On success the batch's letters move to the queue.
 * This route sends nothing itself.
 *
 * 200 { ok } / 400 / 401 / 403 / 404 / 409 / 503
 */

import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { parseConfirmerAllowlist } from '@/lib/prospecting/factory-email/gate'
import { confirmBatch } from '@/lib/prospecting/factory-email/service'
import { createFactoryEmailStore } from '@/lib/prospecting/factory-email/store'
import { supabaseAdmin } from '@/lib/supabase'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: { batchId: string } }): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!isUuid(params.batchId)) return NextResponse.json({ error: '找不到这一批。' }, { status: 404 })
  const body = (await req.json().catch(() => null)) as unknown
  try {
    const verdict = await confirmBatch(createFactoryEmailStore(supabaseAdmin), {
      batchId: params.batchId.toLowerCase(),
      actor: {
        email: admin.user.email ?? null,
        globalAdmin: true,
        agentMarked: req.headers.get('x-me-actor') === 'agent',
      },
      allowlist: parseConfirmerAllowlist(process.env.FACTORY_OUTREACH_CONFIRMER_EMAILS),
      body,
      now: new Date(),
    })
    if (!verdict.ok) return NextResponse.json({ error: verdict.error, reason: verdict.reason }, { status: verdict.status })
    return NextResponse.json({ ok: true, confirmedBy: verdict.confirmedBy })
  } catch (err) {
    console.error('[factory-email/confirm] 放行失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '放行没有完成，没有任何信进入发送。请重新预览后再确认。', reason: 'store_failed' }, { status: 503 })
  }
}
