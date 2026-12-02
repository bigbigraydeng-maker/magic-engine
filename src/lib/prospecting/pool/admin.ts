/**
 * Admin-side operations on the pool (list, mark, import contacted). Used by the admin API only.
 * A "refused" mark writes the append-only do-not-contact list; nothing here can undo it.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { hostOf } from './domain'
import { CN_EXPORT_PROFILE } from './profiles/cn-export'
import { isMissingTable } from './store'
import type { HumanVerdict } from './types'

const POOL_KEY = CN_EXPORT_PROFILE.poolKey

export interface PoolListRow {
  id: string
  domain: string
  company_name: string | null
  company_type: string | null
  region: string | null
  check_state: string
  verdict: string | null
  reason_code: string | null
  evidence: string[]
  contact_page_url: string | null
  business_email: string | null
  business_email_source_url: string | null
  business_email_seen_on: string | null
  refusal_found: boolean
  human_verdict: string | null
  contacted_at: string | null
  created_at: string
}

export interface PoolListResult {
  tableMissing: boolean
  rows: PoolListRow[]
  counts: Record<string, number>
  spentTodayUsd: number
}

const COLUMNS =
  'id, domain, company_name, company_type, region, check_state, verdict, reason_code, evidence, contact_page_url, business_email, business_email_source_url, business_email_seen_on, refusal_found, human_verdict, contacted_at, created_at'

async function refusedDomains(): Promise<Set<string>> {
  const out = new Set<string>()
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await supabaseAdmin.from('prospect_do_not_contact').select('domain').order('domain', { ascending: true }).range(from, from + 999)
    if (error) throw new Error(error.message)
    const rows: Array<{ domain: string }> = data ?? []
    for (const r of rows) out.add(r.domain)
    if (rows.length < 1000) break
  }
  return out
}

export async function listPool(filter: { verdict?: string; human?: string }, limit = 200): Promise<PoolListResult> {
  let q = supabaseAdmin.from('prospect_pool').select(COLUMNS).eq('pool_key', POOL_KEY)
    .order('created_at', { ascending: false }).limit(Math.min(Math.max(limit, 1), 500))
  if (filter.verdict) q = q.eq('verdict', filter.verdict)
  if (filter.human === 'none') q = q.is('human_verdict', null)
  else if (filter.human) q = q.eq('human_verdict', filter.human)
  const { data, error } = await q
  if (isMissingTable(error)) return { tableMissing: true, rows: [], counts: {}, spentTodayUsd: 0 }
  if (error) throw new Error(error.message)

  const counts: Record<string, number> = {}
  for (const key of ['qualified', 'unsure', 'rejected']) {
    const { count } = await supabaseAdmin.from('prospect_pool').select('id', { count: 'exact', head: true }).eq('pool_key', POOL_KEY).eq('verdict', key)
    counts[key] = count ?? 0
  }
  const { count: unreadable } = await supabaseAdmin.from('prospect_pool').select('id', { count: 'exact', head: true }).eq('pool_key', POOL_KEY).eq('check_state', 'unreadable')
  counts.unreadable = unreadable ?? 0

  const since = new Date(Date.now() - 24 * 3_600_000).toISOString()
  const { data: spend } = await supabaseAdmin.from('prospect_pool_spend').select('est_cost_usd, actual_usd').eq('pool_key', POOL_KEY).gte('started_at', since)
  const spendRows: Array<{ est_cost_usd: number | string; actual_usd: number | string | null }> = spend ?? []
  const spentTodayUsd = spendRows.reduce((s, r) => s + Number(r.actual_usd ?? r.est_cost_usd ?? 0), 0)
  const refused = await refusedDomains()
  // A refused company never shows a mailbox, whatever the row says.
  const rows: PoolListRow[] = (data ?? []).map((r: PoolListRow) => (refused.has(r.domain) ? { ...r, business_email: null, human_verdict: 'refused' } : r))
  return { tableMissing: false, rows, counts, spentTodayUsd: Math.round(spentTodayUsd * 1000) / 1000 }
}

export async function applyHumanAction(
  id: string, action: HumanVerdict, operator: string, note?: string,
): Promise<{ ok: boolean; error?: string }> {
  const { data: row, error: readError } = await supabaseAdmin.from('prospect_pool').select('id, domain, human_verdict').eq('id', id).eq('pool_key', POOL_KEY).maybeSingle()
  if (readError) return { ok: false, error: readError.message }
  if (!row) return { ok: false, error: 'not found' }
  // "Refused" is final: a later click must not turn the page back to normal.
  if ((row as { human_verdict: string | null }).human_verdict === 'refused') return { ok: false, error: '这家已标记对方拒收，不能再改' }
  const now = new Date().toISOString()
  const patch: Record<string, unknown> = { human_verdict: action, human_note: note?.slice(0, 300) ?? null, human_verdict_at: now, updated_at: now }
  if (action === 'contacted') Object.assign(patch, { contacted_at: now, contacted_by: operator })
  if (action === 'refused') {
    // Write the append-only list FIRST: if it fails, the row is not marked and the click can be retried.
    const { error } = await supabaseAdmin.from('prospect_do_not_contact')
      .upsert({ domain: (row as { domain: string }).domain, reason: 'marked refused by operator', source: 'admin' }, { onConflict: 'domain', ignoreDuplicates: true })
    if (error) return { ok: false, error: error.message }
    Object.assign(patch, { business_email: null })
  }
  const { error } = await supabaseAdmin.from('prospect_pool').update(patch).eq('id', id)
  return error ? { ok: false, error: error.message } : { ok: true }
}

/** Companies already contacted by hand: stored as `imported` so they are never found again. */
export async function importContacted(lines: string[], operator: string): Promise<{ imported: number; skipped: number }> {
  const hosts = new Set<string>()
  let skipped = 0
  for (const line of lines.slice(0, 2000)) {
    const host = hostOf(line.trim())
    if (host) hosts.add(host)
    else if (line.trim()) skipped++
  }
  if (hosts.size === 0) return { imported: 0, skipped }
  const now = new Date().toISOString()
  const rows = [...hosts].map((domain) => ({
    pool_key: POOL_KEY, domain, check_state: 'imported', human_verdict: 'contacted', human_verdict_at: now,
    contacted_at: now, contacted_channel: 'imported', contacted_by: operator,
  }))
  const { data: inserted, error } = await supabaseAdmin.from('prospect_pool')
    .upsert(rows, { onConflict: 'pool_key,domain', ignoreDuplicates: true }).select('domain')
  if (error) throw new Error(error.message)
  // Companies already in the pool from an earlier run: mark them contacted too (insert above skipped them).
  const list = [...hosts]
  for (let i = 0; i < list.length; i += 200) {
    const { error: markError } = await supabaseAdmin.from('prospect_pool')
      .update({ human_verdict: 'contacted', human_verdict_at: now, contacted_at: now, contacted_channel: 'imported', contacted_by: operator })
      .eq('pool_key', POOL_KEY).in('domain', list.slice(i, i + 200)).is('human_verdict', null)
    if (markError) throw new Error(markError.message)
  }
  return { imported: (inserted ?? []).length, skipped }
}
