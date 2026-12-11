import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { mergeTouchpointMetadata } from '@/lib/crm/touchpoint-metadata'
import { HANDOFF_RULE_VERSION, type HandoffFeedback } from '@/lib/crm/call-handoff-verdict'

/**
 * PATCH /api/clients/[id]/crm/call-analyses/[aid]/handoff-feedback
 *
 * Staff mark the shadow "keep with staff / hand to AI" verdict on one call as right or wrong (PM 2026-12-11).
 * Only writes `ai_handoff_feedback` on the call's CRM touch: no stage change, no AI takeover, nothing sent.
 * Body: { verdict: 'to_ai' | 'stay_staff', correct: boolean | null }  (null = take the mark back)
 * Responses: 200 { saved } / 400 / 401 / 403 / 404 / 500
 */

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, { params }: { params: { id: string; aid: string } }): Promise<NextResponse> {
  const { id: clientId, aid } = params
  const access = await requirePaidClientAccess(clientId)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  let body: { verdict?: unknown; correct?: unknown }
  try {
    body = (await req.json()) as typeof body
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const { verdict, correct } = body
  if ((verdict !== 'to_ai' && verdict !== 'stay_staff') || (typeof correct !== 'boolean' && correct !== null)) {
    return NextResponse.json({ error: 'verdict 必须是 to_ai / stay_staff，correct 必须是 true / false / null' }, { status: 400 })
  }

  const { data, error } = await supabaseAdmin
    .from('contact_touchpoints')
    .select('id')
    .eq('client_id', clientId)
    .eq('metadata->>call_analysis_id', aid)
  if (error) {
    console.error('[crm/handoff-feedback] 找触点失败:', error.message)
    return NextResponse.json({ error: '操作失败' }, { status: 500 })
  }
  const rows = (data ?? []) as { id: string }[]
  if (rows.length === 0) return NextResponse.json({ error: '找不到这通电话' }, { status: 404 })

  const mark: HandoffFeedback | null = correct === null
    ? null
    : { verdict, correct, rule: HANDOFF_RULE_VERSION, by: access.user.email ?? null, at: new Date().toISOString() }
  let saved = 0
  for (const r of rows) {
    try {
      const outcome = await mergeTouchpointMetadata({
        touchpointId: r.id,
        clientId,
        decide: (md) => (md.call_analysis_id === aid ? { ai_handoff_feedback: mark } : null),
      })
      if (outcome === 'written') saved++
    } catch (e) {
      console.error('[crm/handoff-feedback] 写入失败:', e instanceof Error ? e.message : 'unknown')
      return NextResponse.json({ error: '操作失败' }, { status: 500 })
    }
  }
  return NextResponse.json({ saved })
}
