import { NextRequest, NextResponse } from 'next/server'
import { guardGlobalAdmin } from '@/lib/auth/require-admin'
import { supabaseAdmin } from '@/lib/supabase'
import { repairAiOverviewCitations } from '@/lib/seo-intelligence/ai-overview-citations'

/**
 * POST /api/admin/ai-overview-citations/repair
 *
 * Manual run of the step the weekly keyword cron performs: resolve hidden AI
 * Overview source links already stored for one client and recompute "client cited".
 * Writes only serp_ai_overview_snapshots; never publishes or sends anything.
 *
 * Body: { client_id: uuid, days?: 1..120 (default 35), dry_run?: boolean (default true) }
 * Dry run: no vendor call, no write. Real run costs at most US$0.01.
 * Auth: global admin session.
 */

export const maxDuration = 300
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_DAYS = 120

export async function POST(req: NextRequest): Promise<NextResponse> {
  const guard = await guardGlobalAdmin()
  if (guard) return guard

  const body = await req.json().catch(() => null) as
    { client_id?: unknown; days?: unknown; dry_run?: unknown } | null
  const clientId = body?.client_id
  const days = body?.days ?? 35
  if (typeof clientId !== 'string' || !UUID.test(clientId)) {
    return NextResponse.json({ ok: false, error: 'client_id must be a UUID' }, { status: 400 })
  }
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return NextResponse.json({ ok: false, error: `days must be an integer in 1..${MAX_DAYS}` }, { status: 400 })
  }

  const { data: client, error } = await supabaseAdmin
    .from('clients')
    .select('id, domain')
    .eq('id', clientId)
    .maybeSingle()
  if (error) return NextResponse.json({ ok: false, error: 'client lookup failed' }, { status: 500 })
  if (!client?.domain) {
    return NextResponse.json({ ok: false, error: 'client not found or has no domain' }, { status: 404 })
  }

  try {
    const result = await repairAiOverviewCitations(
      { id: client.id as string, domain: client.domain as string },
      { days, dryRun: body?.dry_run !== false },
    )
    return NextResponse.json({ ok: result.errors.length === 0, ...result })
  } catch (err) {
    console.error('[ai-overview-citations/repair]', err)
    return NextResponse.json({ ok: false, error: 'repair failed' }, { status: 500 })
  }
}
