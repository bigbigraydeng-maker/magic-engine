/**
 * Daily: guests in a written conversation with staff get no bulk mail; after N quiet days they are let back in
 * (lib/mailchimp/conversation-pause.ts). Knocked by the cron dispatcher at 18:50 UTC (07:50 NZDT), after the mailbox
 * sync and before the morning sends. Switch per client: leads_config.newsletter_pause (no entry = untouched).
 * Receipt → cron_run_logs. Manual look without writing: add ?dry_run=1.
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { startCronRun } from '@/lib/cron/run-logger'
import { runPauseForClients } from '@/lib/mailchimp/conversation-pause-run'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.CRON_SECRET
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const run = await startCronRun('mailchimp-conversation-pause')
  try {
    const apiKey = process.env.MAILCHIMP_API_KEY
    if (!apiKey) throw new Error('MAILCHIMP_API_KEY 没配')
    const receipt = await runPauseForClients(supabaseAdmin, { apiKey, forceDryRun: req.nextUrl.searchParams.get('dry_run') === '1', now: new Date() })
    const errors = receipt.clients.flatMap((c) => (c.error === null ? [] : [`${c.client_id}: ${c.error}`]))
    const changes = receipt.clients.flatMap((c) => (c.result === null ? [] : [...c.result.added, ...c.result.released]))
    const failed = changes.filter((c) => c.write === 'failed').length
    await run.finish({
      processed: changes.length + errors.length,
      completed: changes.length - failed,
      failed: failed + errors.length,
      summary: { ...receipt },
      ...(errors.length > 0 ? { error: errors.join('; ').slice(0, 500) } : {}),
    })
    return NextResponse.json(receipt)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await run.finish({ failed: 1, error: message.slice(0, 500) })
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
