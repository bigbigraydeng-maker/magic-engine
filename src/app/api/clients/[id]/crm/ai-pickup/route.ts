/**
 * GET /api/clients/[id]/crm/ai-pickup — today's "交给 AI 跟进" list (lib/crm/ai-takeover/pickup-list.ts). Read-only.
 * Sending goes through the existing per-guest catalogue-send route, one guest at a time, from the page.
 * Same access as the catalogue button. `CRM_AI_PICKUP_DAILY_MAX` caps the day's list (default 30).
 */

import { NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { loadClientTimeZone } from '@/lib/crm/email-templates/time-zone'
import { previewCompose } from '@/lib/microsoft/mail-send-new'
import { createMailNewDeps } from '@/lib/microsoft/mail-send-new-prod'
import { loadPickupList } from '@/lib/crm/ai-takeover/pickup-list'
import { pickupSwitches } from '@/lib/crm/ai-takeover/pickup-run'
import { cataloguesSentToday } from '@/lib/crm/ai-takeover/sent-today'
import { loadCatalogue } from '@/lib/crm/ai-takeover/view'
import { createWeeklyMailCheck } from '@/lib/crm/ai-takeover/weekly-mail'
import { guestsWithCatalogue } from '@/lib/crm/catalogue-line/prod'
import { CATALOGUE_ONCE_DAYS } from '@/lib/crm/catalogue-line/send-catalogue'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function loadNames(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabaseAdmin.from('contacts').select('id, display_name').in('id', ids.slice(i, i + 100))
    if (error) throw new Error(`contacts: ${error.message}`)
    for (const r of (data ?? []) as Array<{ id: string; display_name: string | null }>) out.set(r.id, r.display_name ?? '')
  }
  return out
}

export async function GET(_req: Request, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  try {
    const [catalogue, timeZone] = await Promise.all([loadCatalogue(params.id), loadClientTimeZone(supabaseAdmin, params.id)])
    const { dailyMax } = pickupSwitches(process.env)
    const mailDeps = createMailNewDeps(params.id)
    const weekly = await createWeeklyMailCheck(supabaseAdmin, params.id, timeZone)
    const rows = await loadPickupList(supabaseAdmin, params.id, {
      timeZone,
      loadNames,
      sentToday: (today) => cataloguesSentToday(supabaseAdmin, params.id, timeZone, today),
      hasCatalogue: async (ids) => catalogue === null ? new Set<string>() : guestsWithCatalogue(supabaseAdmin, {
        clientId: params.id, templateKey: catalogue.templateKey, contactIds: ids,
        sinceIso: new Date(Date.now() - CATALOGUE_ONCE_DAYS * 86_400_000).toISOString(),
      }),
      compose: (contactId) => previewCompose({ clientId: params.id, contactId }, mailDeps),
      weekly,
    }, { dailyMax })
    return NextResponse.json({ catalogue, dailyMax, rows })
  } catch (err) {
    console.error('[crm/ai-pickup] 读名单失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到名单，请稍后再试。' }, { status: 503 })
  }
}
