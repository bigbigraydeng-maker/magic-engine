/**
 * GET /api/cron/monthly-deck-drafts
 *
 * Daily knock (dispatcher). Real work happens only on NZ day 1–5: for every active client it
 * creates a DRAFT of last month's interactive deck. It never publishes a link and never sends
 * anything to a client — FDE reviews and publishes by hand.
 *
 * Off by default: set MONTHLY_DECK_DRAFTS=on to enable. `?dry_run=1` counts, writes nothing.
 * Auth: Bearer ${CRON_SECRET}
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { startCronRun } from '@/lib/cron/run-logger'
import { buildMonthlyReport } from '@/lib/reports/monthly-aggregator'
import { hasDraft, insertDraftIfMissing } from '@/lib/reports/monthly-deck-store'
import { isDraftGenerationEnabled, runMonthlyDeckDrafts } from '@/lib/reports/monthly-deck-cron'

export const maxDuration = 300
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json({ error: 'Server misconfiguration: CRON_SECRET not set' }, { status: 500 })
  }
  if (req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const dryParam = req.nextUrl.searchParams.get('dry_run')
  const dryRun = dryParam === '1' || dryParam === 'true'
  const cronRun = dryRun ? null : await startCronRun('monthly-deck-drafts')

  if (!isDraftGenerationEnabled(process.env.MONTHLY_DECK_DRAFTS)) {
    await cronRun?.finish({ processed: 0, summary: { status: 'skipped_disabled' } })
    return NextResponse.json({ ok: true, status: 'skipped_disabled' })
  }

  try {
    const result = await runMonthlyDeckDrafts({
      now: new Date(),
      dryRun,
      listActiveClientIds: async () => {
        const { data, error } = await supabaseAdmin
          .from('clients')
          .select('id')
          .eq('client_status', 'active')
          .order('id', { ascending: true })
        if (error) throw new Error(`Failed to load clients: ${error.message}`)
        return ((data ?? []) as Array<{ id: string }>).map((c) => c.id)
      },
      hasDraft,
      buildReport: buildMonthlyReport,
      insertDraft: insertDraftIfMissing,
    })
    await cronRun?.finish({
      processed: result.created + result.existing + result.failed,
      completed: result.created,
      failed: result.failed,
      summary: { ...result, errors: result.errors.slice(0, 10) },
      error: result.failed > 0 ? result.errors[0] : undefined,
    })
    return NextResponse.json({ ok: true, dry_run: dryRun, ...result })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown error'
    await cronRun?.finish({ failed: 1, error: message })
    return NextResponse.json({ ok: false, error: message }, { status: 500 })
  }
}
