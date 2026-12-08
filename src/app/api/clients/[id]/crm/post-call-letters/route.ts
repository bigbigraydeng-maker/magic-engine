/**
 * GET /api/clients/[id]/crm/post-call-letters — the after-call drafts that wait for a person (read-only).
 * 200 { enabled, letters } / 401 / 403 / 503
 */

import { NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { listPostCallLetters } from '@/lib/crm/post-call/board'
import { readPostCallDraftConfig } from '@/lib/crm/post-call/config'

export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const { data, error } = await supabaseAdmin.from('clients').select('leads_config').eq('id', params.id).maybeSingle()
    if (error) throw new Error(error.message)
    const config = readPostCallDraftConfig((data as { leads_config: unknown } | null)?.leads_config)
    // Drafts written while the switch was on stay visible after it is turned off: they still need a decision.
    const letters = await listPostCallLetters(supabaseAdmin, params.id, new Date(), config.maxAgeDays)
    return NextResponse.json({ enabled: config.enabled, letters })
  } catch (err) {
    console.error('[crm/post-call-letters] 读名单失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到电话后的信，稍后再试。' }, { status: 503 })
  }
}
