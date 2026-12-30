/**
 * AI Overview citation repair + honest counting.
 *
 * serp_ai_overview_snapshots.client_cited is computed at capture time, when many
 * sources are still Google redirect links. Those rows looked like "not cited"
 * although the source was simply unreadable. This step resolves the links that
 * are stored, recomputes client_cited, and reports three states so an unreadable
 * source is never counted as a zero.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { GOTO_COST_PER_TASK_USD, GOTO_URLS_PER_TASK, isGoogleGotoUrl, resolveGotoUrls } from '@/lib/dataforseo/goto-urls'
import { isClientCited } from './serp-capture'

export const DEFAULT_REPAIR_DAYS = 35
/** Spend cap per run: 1,000 links = 10 tasks = US$0.01. */
const MAX_LINKS_PER_RUN = 1000
const MAX_ROWS = 1000
const UPDATE_CONCURRENCY = 10

export type CitationStatus = 'no_overview' | 'cited' | 'not_cited' | 'unknown'

export interface CitationRow {
  id: string
  snapshot_date: string
  keyword: string
  has_ai_overview: boolean
  client_cited: boolean
  cited_sources: string[] | null
}

/** 'unknown' = no source recorded, or at least one source is still an unreadable redirect. */
export function citationStatus(
  row: Pick<CitationRow, 'has_ai_overview' | 'client_cited' | 'cited_sources'>,
): CitationStatus {
  if (!row.has_ai_overview) return 'no_overview'
  if (row.client_cited) return 'cited'
  const sources = row.cited_sources ?? []
  return sources.length === 0 || sources.some(isGoogleGotoUrl) ? 'unknown' : 'not_cited'
}

export interface CitationCounts {
  snapshot_date: string
  keywords: number
  with_overview: number
  cited: number
  not_cited: number
  unknown: number
}

/** Per snapshot date, newest first. */
export function countCitations(rows: CitationRow[]): CitationCounts[] {
  const byDate = new Map<string, CitationCounts>()
  for (const row of rows) {
    const c = byDate.get(row.snapshot_date) ?? {
      snapshot_date: row.snapshot_date, keywords: 0, with_overview: 0, cited: 0, not_cited: 0, unknown: 0,
    }
    c.keywords++
    const status = citationStatus(row)
    if (status !== 'no_overview') {
      c.with_overview++
      c[status]++
    }
    byDate.set(row.snapshot_date, c)
  }
  return Array.from(byDate.values()).sort((a, b) => b.snapshot_date.localeCompare(a.snapshot_date))
}

/** Swap resolved links into the row; null when nothing changed. */
export function applyResolutions(
  row: CitationRow,
  resolved: Map<string, string>,
  clientDomain: string,
): CitationRow | null {
  const before = row.cited_sources ?? []
  if (!before.some(u => resolved.has(u))) return null
  const sources = Array.from(new Set(before.map(u => resolved.get(u) ?? u)))
  return { ...row, cited_sources: sources, client_cited: isClientCited(sources, clientDomain) }
}

export interface CitationRepairResult {
  dry_run: boolean
  hidden_links: number
  resolved_links: number
  rows_updated: number
  est_cost_usd: number
  errors: string[]
  by_date: CitationCounts[]
}

async function loadRows(clientId: string, since: string): Promise<CitationRow[]> {
  const { data, error } = await supabaseAdmin
    .from('serp_ai_overview_snapshots')
    .select('id, snapshot_date, keyword, has_ai_overview, client_cited, cited_sources')
    .eq('client_id', clientId)
    .eq('has_ai_overview', true)
    .gte('snapshot_date', since)
    .order('snapshot_date', { ascending: false })
    .order('id')
    .limit(MAX_ROWS)
  if (error) throw new Error(`serp_ai_overview_snapshots read failed: ${error.message}`)
  return (data ?? []) as CitationRow[]
}

async function saveRows(rows: CitationRow[]): Promise<void> {
  for (let i = 0; i < rows.length; i += UPDATE_CONCURRENCY) {
    const outcomes = await Promise.all(
      rows.slice(i, i + UPDATE_CONCURRENCY).map(r =>
        supabaseAdmin
          .from('serp_ai_overview_snapshots')
          .update({ cited_sources: r.cited_sources, client_cited: r.client_cited })
          .eq('id', r.id),
      ),
    )
    const failed = outcomes.find(o => o.error)
    if (failed?.error) {
      throw new Error(`serp_ai_overview_snapshots citation update failed: ${failed.error.message}`)
    }
  }
}

/**
 * Resolve hidden citation links stored in the last `days` days for one client.
 * Dry run makes no vendor call and no write. `by_date[].keywords` counts only
 * rows that had an AI Overview.
 */
export async function repairAiOverviewCitations(
  client: { id: string; domain: string },
  options: { days?: number; dryRun?: boolean; now?: Date } = {},
): Promise<CitationRepairResult> {
  const days = options.days ?? DEFAULT_REPAIR_DAYS
  const now = options.now ?? new Date()
  const since = new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10)
  const dryRun = options.dryRun ?? false

  const rows = await loadRows(client.id, since)
  const hidden = Array.from(new Set(rows.flatMap(r => r.cited_sources ?? []).filter(isGoogleGotoUrl)))
  const batch = hidden.slice(0, MAX_LINKS_PER_RUN)
  const base: CitationRepairResult = {
    dry_run: dryRun,
    hidden_links: hidden.length,
    resolved_links: 0,
    rows_updated: 0,
    est_cost_usd: Math.ceil(batch.length / GOTO_URLS_PER_TASK) * GOTO_COST_PER_TASK_USD,
    errors: [],
    by_date: countCitations(rows),
  }
  if (dryRun || batch.length === 0) return base

  const { resolved, errors } = await resolveGotoUrls(batch)
  const changed = rows
    .map(r => applyResolutions(r, resolved, client.domain))
    .filter((r): r is CitationRow => r !== null)
  await saveRows(changed)

  const changedById = new Map(changed.map(r => [r.id, r]))
  return {
    ...base,
    resolved_links: resolved.size,
    rows_updated: changed.length,
    errors,
    by_date: countCitations(rows.map(r => changedById.get(r.id) ?? r)),
  }
}
