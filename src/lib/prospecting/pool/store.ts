/**
 * Supabase-backed PoolStore. The only file in the collector that talks to the database for runs.
 * Fail closed: if a spend row cannot be written, the paid call is not made.
 */

import { supabaseAdmin } from '@/lib/supabase'
import type { Candidate, PoolRowInput } from './types'
import type { PoolStore } from './run'
import { homepageUrl } from './domain'

type DbError = { code?: string; message?: string } | null

/** Table does not exist yet (migration not applied): Postgres 42P01 or PostgREST PGRST205. */
export function isMissingTable(error: DbError): boolean {
  if (!error) return false
  return error.code === '42P01' || error.code === 'PGRST205' || /does not exist|schema cache/i.test(error.message ?? '')
}

const PAGE = 1000

async function allDomains(table: string): Promise<string[]> {
  const out: string[] = []
  for (let from = 0; from < 100_000; from += PAGE) {
    const { data, error } = await supabaseAdmin.from(table).select('domain').order('domain', { ascending: true }).range(from, from + PAGE - 1)
    if (error) throw new Error(`${table}.domain read failed: ${error.message}`)
    const rows: Array<{ domain: string | null }> = data ?? []
    for (const r of rows) if (r.domain) out.push(r.domain)
    if (rows.length < PAGE) break
  }
  return out
}

function normalizeDomain(d: string): string {
  return d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] ?? ''
}

function toDbRow(row: PoolRowInput): Record<string, unknown> {
  return {
    pool_key: row.poolKey, domain: row.domain, company_name: row.companyName, company_type: row.companyType,
    region: row.region, check_state: row.checkState, verdict: row.verdict, reason_code: row.reasonCode,
    evidence: row.evidence, contact_page_url: row.contactPageUrl, business_email: row.businessEmail,
    business_email_source_url: row.businessEmailSourceUrl, business_email_seen_on: row.businessEmailSeenOn,
    refusal_found: row.refusalFound, source_query: row.sourceQuery, source_url: row.sourceUrl,
    retry_count: row.retryCount, next_check_at: row.nextCheckAt, updated_at: new Date().toISOString(),
  }
}

type SpendAmounts = Array<{ est_cost_usd: number | string; actual_usd: number | string | null }>

export function createSupabasePoolStore(poolKey: string): PoolStore {
  const since24h = () => new Date(Date.now() - 24 * 3_600_000).toISOString()
  return {
    async tablesExist() {
      for (const table of ['prospect_pool', 'prospect_pool_spend', 'prospect_do_not_contact']) {
        const { error } = await supabaseAdmin.from(table).select('*', { head: true, count: 'exact' }).limit(1)
        if (isMissingTable(error)) return false
        if (error) throw new Error(`${table} check failed: ${error.message}`)
      }
      return true
    },

    async knownDomains() {
      const [pool, dnc, outbound] = await Promise.all([
        allDomains('prospect_pool'),
        allDomains('prospect_do_not_contact'),
        allDomains('outbound_prospects'),
      ])
      return new Set([...pool, ...dnc, ...outbound].map(normalizeDomain).filter(Boolean))
    },

    async isDoNotContact(domain) {
      const { data, error } = await supabaseAdmin.from('prospect_do_not_contact').select('domain').eq('domain', domain).limit(1)
      if (error) throw new Error(`do-not-contact check failed: ${error.message}`)
      return (data ?? []).length > 0
    },

    async lastQueryRuns() {
      const { data, error } = await supabaseAdmin
        .from('prospect_pool_spend').select('query_key, started_at').eq('pool_key', poolKey).eq('kind', 'search')
        .order('started_at', { ascending: false }).limit(5000)
      if (error) throw new Error(`spend read failed: ${error.message}`)
      const last: Record<string, number> = {}
      const rows: Array<{ query_key: string | null; started_at: string }> = data ?? []
      for (const r of rows) {
        if (!r.query_key) continue
        const t = Date.parse(r.started_at)
        if (!(r.query_key in last) || t > (last[r.query_key] ?? 0)) last[r.query_key] = t
      }
      return last
    },

    async spentLast24h() {
      // Paged (PostgREST returns at most 1000 rows per request): an undercounted day would let the cap overshoot.
      let total = 0
      for (let from = 0; from < 100_000; from += PAGE) {
        const { data, error } = await supabaseAdmin
          .from('prospect_pool_spend').select('est_cost_usd, actual_usd').eq('pool_key', poolKey).gte('started_at', since24h())
          .order('started_at', { ascending: true }).order('id', { ascending: true }).range(from, from + PAGE - 1)
        if (error) throw new Error(`spend read failed: ${error.message}`)
        const rows: SpendAmounts = data ?? []
        total += rows.reduce((sum, r) => sum + Number(r.actual_usd ?? r.est_cost_usd ?? 0), 0)
        if (rows.length < PAGE) break
      }
      return total
    },

    async dryRunSearchesLast24h() {
      const { count, error } = await supabaseAdmin
        .from('prospect_pool_spend').select('id', { count: 'exact', head: true })
        .eq('pool_key', poolKey).eq('kind', 'search').eq('dry_run', true).gte('started_at', since24h())
      if (error) throw new Error(`spend read failed: ${error.message}`)
      return count ?? 0
    },

    async recordSpend(row) {
      const { data, error } = await supabaseAdmin
        .from('prospect_pool_spend')
        .insert({ pool_key: poolKey, kind: row.kind, query_key: row.queryKey, est_cost_usd: row.estCostUsd, dry_run: row.dryRun, run_id: row.runId })
        .select('id').single()
      if (error || !data) throw new Error(`spend row not written, call not made: ${error?.message ?? 'no row'}`)
      return (data as { id: string }).id
    },

    async finishSpend(id, patch) {
      const { error } = await supabaseAdmin.from('prospect_pool_spend').update({
        status: patch.status, results_count: patch.resultsCount ?? null, new_count: patch.newCount ?? null,
        actual_usd: patch.actualUsd ?? null, usage: patch.usage ?? null,
      }).eq('id', id)
      if (error) console.error(`[prospect-pool] spend row ${id} not finished: ${error.message}`)
    },

    async recheckDue(limit) {
      const { data, error } = await supabaseAdmin
        .from('prospect_pool').select('domain, source_query, source_url, retry_count')
        .eq('pool_key', poolKey).eq('check_state', 'unreadable').lte('next_check_at', new Date().toISOString())
        .order('next_check_at', { ascending: true }).limit(limit)
      if (error) throw new Error(`recheck read failed: ${error.message}`)
      const rows: Array<{ domain: string; source_query: string | null; source_url: string | null; retry_count: number }> = data ?? []
      return rows.map((r): Candidate & { retryCount: number } => ({
        domain: r.domain, homepage: homepageUrl(r.domain), sourceQuery: r.source_query ?? '', sourceUrl: r.source_url ?? '',
        title: '', retryCount: r.retry_count,
      }))
    },

    async upsertRow(row) {
      const { error } = await supabaseAdmin.from('prospect_pool').upsert(toDbRow(row), { onConflict: 'pool_key,domain' })
      if (error) throw new Error(`pool row not written (${row.domain}): ${error.message}`)
    },
  }
}
