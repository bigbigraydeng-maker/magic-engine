// Every few hours: re-run the three checks on material-only orders that failed them before.
// A fixed platform gap (for example a music clearance record) no longer leaves an order stuck
// until a person clicks. At most four tries per order, ten orders per run.
// dry_run=1 plans only and writes nothing.

import { NextRequest, NextResponse } from 'next/server'
import { startCronRun } from '@/lib/cron/run-logger'
import { supabaseAdmin } from '@/lib/supabase'
import { supabaseDualReviewIo } from '@/lib/factory/asset-dual-review-store'
import {
  runAssetDualReviewRetry,
  UNREADABLE,
  type RetryStore,
  type StuckRow,
} from '@/lib/factory/asset-dual-review-retry'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const PAGE_SIZE = 100
const MAX_PAGES = 10

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function store(): RetryStore {
  return {
    async list() {
      const rows: StuckRow[] = []
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const from = page * PAGE_SIZE
        const { data, error } = await supabaseAdmin
          .from('content_work_orders')
          .select('id, client_id, brief, review_ref, output')
          .eq('status', 'in_review')
          .eq('brief->remotion->>deliverable', 'asset_only')
          .order('id', { ascending: true })
          .range(from, from + PAGE_SIZE - 1)
        if (error) return { ok: false as const, reason: error.message?.trim() || UNREADABLE }
        const batch = (data ?? []) as StuckRow[]
        rows.push(...batch)
        if (batch.length < PAGE_SIZE) break
      }
      return { ok: true as const, rows }
    },
    async hasOpenUploadCard(id) {
      const { data, error } = await supabaseAdmin
        .from('flywheel_actions')
        .select('id')
        .eq('action_type', 'ads.video_upload_hold')
        .eq('payload->>workOrderId', id)
        .in('payload->>status', ['holding', 'writing'])
        .limit(1)
      if (error) return true
      return (data ?? []).length > 0
    },
    async bump(id, count, at) {
      const current = await supabaseAdmin
        .from('content_work_orders')
        .select('review_ref')
        .eq('id', id)
        .eq('status', 'in_review')
        .maybeSingle()
      if (current.error || !current.data) return 'error'
      const base = isRecord(current.data.review_ref) ? current.data.review_ref : {}
      const { data, error } = await supabaseAdmin
        .from('content_work_orders')
        .update({ review_ref: { ...base, dual_review_retry: { count, last_at: at } }, updated_at: at })
        .eq('id', id)
        .eq('status', 'in_review')
        .select('id')
      if (error) return 'error'
      return data && data.length === 1 ? 'ok' : 'conflict'
    },
  }
}

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const dryRun = req.nextUrl.searchParams.get('dry_run') === '1'
  const cronRun = await startCronRun('factory-asset-dual-review-retry')
  try {
    const summary = await runAssetDualReviewRetry(store(), supabaseDualReviewIo(supabaseAdmin), {
      dryRun,
      nowMs: Date.now(),
    })
    await cronRun.finish({
      processed: summary.scanned,
      completed: dryRun ? 0 : summary.passed,
      failed: summary.failed,
      error: summary.ok ? undefined : summary.reason,
      summary: { ...summary },
    })
    return NextResponse.json(summary, { status: summary.ok ? 200 : 500 })
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message : UNREADABLE
    await cronRun.finish({ error: message })
    return NextResponse.json({ ok: false, reason: message }, { status: 500 })
  }
}
