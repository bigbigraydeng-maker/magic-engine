/**
 * GET /api/clients/[id]/crm/ai-pickup — today's "交给 AI 跟进" list (lib/crm/ai-takeover/pickup-list.ts). Read-only.
 * Sending goes through the existing per-guest catalogue-send route, one guest at a time, from the page.
 * Same access as the catalogue button. `CRM_AI_PICKUP_DAILY_MAX` caps the day's list (default 30).
 */

import { NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { loadClientTimeZone } from '@/lib/crm/email-templates/time-zone'
import { pickupSwitches } from '@/lib/crm/ai-takeover/pickup-run'
import { loadAutoCatalogueConfig, loadCatalogue, loadPickupListProd } from '@/lib/crm/ai-takeover/pickup-list-prod'
import { pickupConfigFor } from '@/lib/crm/ai-takeover/auto-send-config'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(_req: Request, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const [catalogue, timeZone, auto] = await Promise.all([
      loadCatalogue(params.id), loadClientTimeZone(supabaseAdmin, params.id), loadAutoCatalogueConfig(params.id),
    ])
    const { dailyMax } = pickupSwitches(process.env)
    // A client whose unattended send is on: the page lists the same guests with the same waits as the system.
    const cfg = pickupConfigFor(auto)
    const rows = await loadPickupListProd({ clientId: params.id, timeZone, dailyMax, catalogue, withNames: true, ...(cfg === undefined ? {} : { cfg }) })
    return NextResponse.json({ catalogue, dailyMax, rows })
  } catch (err) {
    console.error('[crm/ai-pickup] 读名单失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到名单，请稍后再试。' }, { status: 503 })
  }
}
