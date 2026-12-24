/**
 * Daily staff → AI hand-back (lib/crm/ai-takeover/handback-run.ts). Knocked by the cron dispatcher at 18:40 UTC
 * (07:40 NZDT), after the stop line's 18:30 run. Switch per client: leads_config.ai_handback (no entry = untouched);
 * env CRM_AI_HANDBACK=off stops all. Receipt → cron_run_logs 'crm-ai-handback'. Manual dry run: add ?dry_run=1.
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { startCronRun } from '@/lib/cron/run-logger'
import { HANDBACK_JOB, runAiHandback } from '@/lib/crm/ai-takeover/handback-run'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest): Promise<NextResponse> {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const run = await startCronRun(HANDBACK_JOB)
  if ((process.env.CRM_AI_HANDBACK ?? '').trim().toLowerCase() === 'off') {
    await run.finish({ processed: 0, completed: 0, summary: { status: 'off' } })
    return NextResponse.json({ status: 'off' })
  }
  try {
    const receipt = await runAiHandback(supabaseAdmin, { forceDryRun: req.nextUrl.searchParams.get('dry_run') === '1', runId: run.id })
    const failed = receipt.clients.reduce((n, c) => n + c.handed.filter((h) => h.write === 'failed').length, 0)
    const read = receipt.clients.reduce((n, c) => n + c.read, 0)
    const unreadable = receipt.clients.filter((c) => c.error !== null).map((c) => `${c.client_id}: ${c.error}`)
    await run.finish({
      processed: read,
      completed: read - failed,
      failed: failed + unreadable.length,
      summary: { ...receipt },
      ...(unreadable.length > 0 ? { error: unreadable.join('; ').slice(0, 500) } : {}),
    })
    return NextResponse.json(receipt)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await run.finish({ failed: 1, error: message.slice(0, 500) })
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
