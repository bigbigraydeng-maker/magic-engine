import { NextRequest, NextResponse } from 'next/server'
import { partitionExternalDataPull } from '@/lib/clients/external-data-pull-allowlist'
import { supabaseAdmin } from '@/lib/supabase'
import {
  snapshotRankedKeywordsForClient,
  type KeywordSnapshotClient,
} from '@/lib/seo-intelligence/keyword-snapshots'
import {
  captureSerpForClient,
  type SerpCaptureClient,
  type SerpCaptureResult,
} from '@/lib/seo-intelligence/serp-capture'
import {
  repairAiOverviewCitations,
  type CitationRepairResult,
} from '@/lib/seo-intelligence/ai-overview-citations'
import {
  parseWatchKeywords,
  snapshotWatchedKeywordsForClient,
  type WatchSnapshotResult,
} from '@/lib/seo-intelligence/watch-keywords'
import { startCronRun } from '@/lib/cron/run-logger'

/**
 * GET /api/cron/keyword-snapshots-weekly
 *
 * Weekly cron — stores DataForSEO ranked keyword snapshots for every client
 * with a configured domain. P12.I.9 uses this table for New/Lost/Improved/
 * Declined position changes.
 *
 * Step 2 (DataForSEO 计划 阶段 1): weekly SERP capture per client — writes
 * local_pack_rank onto today's keyword_snapshots rows and AI Overview /
 * top-organic-domain snapshots into serp_ai_overview_snapshots.
 *
 * Step 2b: resolve AI Overview sources that arrived as Google redirect links and
 * recompute client_cited; unreadable sources are reported as unknown, not zero.
 *
 * Auth: Bearer ${CRON_SECRET}
 */

export const maxDuration = 900

interface ClientRow {
  id: string
  domain: string | null
  semrush_db: string | null
  name: string | null
  brand_aliases: string[] | null
  seo_config: unknown
}

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json(
      { error: 'Server misconfiguration: CRON_SECRET not set' },
      { status: 500 },
    )
  }

  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const cronRun = await startCronRun('keyword-snapshots-weekly')

  // 真客户闸门：周期性监测只对 active 客户跑（DataForSEO 计划 阶段 0）
  const { data: clients, error: clientErr } = await supabaseAdmin
    .from('clients')
    .select('id, domain, semrush_db, name, brand_aliases, seo_config')
    .eq('client_status', 'active')
    .not('domain', 'is', null)

  if (clientErr) {
    await cronRun.finish({ failed: 1, error: clientErr.message })
    return NextResponse.json(
      { error: `Failed to load clients: ${clientErr.message}` },
      { status: 500 },
    )
  }

  const roster = partitionExternalDataPull(
    ((clients ?? []) as ClientRow[])
      .filter((c): c is ClientRow & KeywordSnapshotClient =>
        typeof c.id === 'string' &&
        typeof c.domain === 'string' &&
        c.domain.trim().length > 0
      )
      .map(c => ({
        id: c.id,
        domain: c.domain,
        semrush_db: c.semrush_db,
        name: c.name ?? '',
        brand_aliases: c.brand_aliases ?? null,
      })),
    (client) => client.id,
  )
  const eligibleClients: SerpCaptureClient[] = roster.kept

  const watchKeywordsByClient = new Map<string, string[]>(
    ((clients ?? []) as ClientRow[]).map(c => [c.id, parseWatchKeywords(c.seo_config)]),
  )

  if (eligibleClients.length === 0) {
    await cronRun.finish({
      processed: 0,
      completed: 0,
      failed: 0,
      summary: { skipped_by_allowlist: roster.skippedCount },
    })
    return NextResponse.json({
      success: true,
      message: 'No clients with a domain — nothing to snapshot',
      clients_processed: 0,
      snapshots_written: 0,
      failed: 0,
      results: [],
    })
  }

  const results: Array<{
    client_id: string
    domain: string
    location_code?: number
    keywords_seen: number
    snapshots_written: number
    serp?: SerpCaptureResult
    serp_error?: string
    citations?: CitationRepairResult
    citations_error?: string
    watch?: WatchSnapshotResult
    watch_error?: string
    error?: string
  }> = []

  for (const client of eligibleClients) {
    try {
      const result = await snapshotRankedKeywordsForClient(client)

      // Step 2 — SERP capture rides on the fresh snapshot. Its failure must
      // not undo step 1 (snapshots already written), so it's caught separately.
      const entry: (typeof results)[number] = { ...result }
      try {
        entry.serp = await captureSerpForClient(client)
      } catch (serpErr) {
        entry.serp_error = serpErr instanceof Error ? serpErr.message : 'Unknown error'
      }

      // Step 2b — hidden AI Overview sources. On failure the rows keep the redirect
      // links, so they still read as "unknown" and the next run retries them.
      try {
        entry.citations = await repairAiOverviewCitations(client)
      } catch (citationErr) {
        entry.citations_error = citationErr instanceof Error ? citationErr.message : 'Unknown error'
      }

      // Step 3 — per-client watch keywords (seo_config.rank_watch_keywords). Runs after
      // SERP capture so the extra rows never trigger a second SERP per word; its failure
      // must not undo steps 1-2.
      try {
        const watchKeywords = watchKeywordsByClient.get(client.id) ?? []
        if (watchKeywords.length > 0) {
          entry.watch = await snapshotWatchedKeywordsForClient(client, watchKeywords)
        }
      } catch (watchErr) {
        entry.watch_error = watchErr instanceof Error ? watchErr.message : 'Unknown error'
      }
      results.push(entry)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      results.push({
        client_id: client.id,
        domain: client.domain,
        keywords_seen: 0,
        snapshots_written: 0,
        error: message,
      })
    }
  }

  const totalWritten = results.reduce((sum, r) => sum + r.snapshots_written, 0)
  const serpRowsWritten = results.reduce((sum, r) => sum + (r.serp?.serp_rows_written ?? 0), 0)
  const localPackHits = results.reduce((sum, r) => sum + (r.serp?.local_pack_hits ?? 0), 0)
  const failedCount = results.filter(r => r.error !== undefined).length
  const serpFailedCount = results.filter(r => r.serp_error !== undefined).length
  const watchRowsWritten = results.reduce((sum, r) => sum + (r.watch?.rows_written ?? 0), 0)
  const watchFailedCount = results.filter(r => r.watch_error !== undefined).length

  const citationReceipts = results
    .filter(r => r.citations !== undefined || r.citations_error !== undefined)
    .map(r => ({
      client_id: r.client_id,
      hidden_links: r.citations?.hidden_links ?? null,
      resolved_links: r.citations?.resolved_links ?? null,
      latest: r.citations?.by_date[0] ?? null,
      errors: r.citations_error ? [r.citations_error] : r.citations?.errors ?? [],
    }))

  await cronRun.finish({
    processed: results.length,
    completed: results.length - failedCount,
    failed: failedCount,
    summary: {
      snapshots_written: totalWritten,
      serp_rows_written: serpRowsWritten,
      local_pack_hits: localPackHits,
      serp_failed_clients: serpFailedCount,
      ai_overview_citations: citationReceipts,
      watch_rows_written: watchRowsWritten,
      watch_failed_clients: watchFailedCount,
      skipped_by_allowlist: roster.skippedCount,
    },
  })
  return NextResponse.json({
    success: true,
    clients_processed: results.length,
    snapshots_written: totalWritten,
    serp_rows_written: serpRowsWritten,
    failed: failedCount,
    serp_failed: serpFailedCount,
    results,
  })
}
