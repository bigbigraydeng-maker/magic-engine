/**
 * Test fakes for the prospect pool collector: an in-memory store, a scripted network and a scripted judge.
 * Fixture company names and domains are invented; no real company or contact appears here.
 */

import type { safeFetchText, SafeFetchTextResponse } from '@/lib/net/safe-fetch'
import { CN_EXPORT_PROFILE } from '../profiles/cn-export'
import type { JudgeCall, PoolDeps, PoolStore } from '../run'
import type { Candidate, PoolRowInput, SearchHit } from '../types'

export interface FakeStoreState {
  tables: boolean
  known: Set<string>
  dnc: Set<string>
  spent: number
  dryRunSearches: number
  rows: Map<string, PoolRowInput>
  spendRows: Array<{ id: string; kind: string; dryRun: boolean; est: number; status: string; queryKey: string | null }>
  recheck: Array<Candidate & { retryCount: number }>
  calls: string[]
}

export function makeStore(over: Partial<FakeStoreState> = {}): { store: PoolStore; state: FakeStoreState } {
  const state: FakeStoreState = {
    tables: true, known: new Set(), dnc: new Set(), spent: 0, dryRunSearches: 0, rows: new Map(), spendRows: [],
    recheck: [], calls: [], ...over,
  }
  const store: PoolStore = {
    async tablesExist() { state.calls.push('tablesExist'); return state.tables },
    async knownDomains() { state.calls.push('knownDomains'); return new Set([...state.known, ...state.dnc]) },
    async isDoNotContact(d) { state.calls.push('isDoNotContact'); return state.dnc.has(d) },
    async lastQueryRuns() { state.calls.push('lastQueryRuns'); return {} },
    async spentLast24h() { state.calls.push('spentLast24h'); return state.spent },
    async dryRunSearchesLast24h() { state.calls.push('dryRunSearches'); return state.dryRunSearches },
    async recordSpend(r) {
      state.calls.push('recordSpend')
      state.spent += r.estCostUsd
      if (r.kind === 'search' && r.dryRun) state.dryRunSearches++
      const id = `spend-${state.spendRows.length + 1}`
      state.spendRows.push({ id, kind: r.kind, dryRun: r.dryRun, est: r.estCostUsd, status: 'started', queryKey: r.queryKey })
      return id
    },
    async finishSpend(id, patch) {
      const row = state.spendRows.find((r) => r.id === id)
      if (row) row.status = patch.status
    },
    async recheckDue() { state.calls.push('recheckDue'); return state.recheck },
    async upsertRow(row) { state.calls.push('upsertRow'); state.rows.set(row.domain, row) },
  }
  return { store, state }
}

export interface FakePage {
  status?: number
  contentType?: string
  body: string
  /** final URL after redirects, defaults to the requested URL */
  finalUrl?: string
}

/** Scripted network keyed by exact URL. Unknown URLs fail like an unreachable host. */
export function makeFetch(pages: Record<string, FakePage>): { fetchText: typeof safeFetchText; requested: string[] } {
  const requested: string[] = []
  const fetchText: typeof safeFetchText = async (input): Promise<SafeFetchTextResponse> => {
    const url = String(input)
    requested.push(url)
    const page = pages[url]
    if (!page) throw new Error(`connect ECONNREFUSED ${url}`)
    const status = page.status ?? 200
    return {
      ok: status >= 200 && status < 300, status, statusText: '', url: page.finalUrl ?? url, hops: 0,
      headers: new Headers({ 'content-type': page.contentType ?? 'text/html; charset=utf-8' }), text: page.body,
    }
  }
  return { fetchText, requested }
}

export function companyPage(opts: { title?: string; extra?: string; links?: string } = {}): string {
  const title = opts.title ?? '示例国际货运代理有限公司'
  const sentence = '我们是一家位于深圳的国际货运代理公司，主营海运和空运出口业务，服务欧美客户，提供订舱、报关、拖车一站式服务。'
  return `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${sentence.repeat(6)}</p>${opts.links ?? '<a href="/contact">联系我们</a>'}${opts.extra ?? ''}</body></html>`
}

export const QUOTE = '国际货运代理公司，主营海运和空运出口业务'

export function judgeJson(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'forwarder', size: 'small_medium', is_own_site: true, verdict: 'qualified', reason: 'ok', region: '深圳',
    company_name: '示例国际货运代理有限公司', quotes: [QUOTE], ...over,
  })
}

export function makeDeps(opts: {
  store: PoolStore
  fetchText: typeof safeFetchText
  hits?: SearchHit[] | ((q: string) => SearchHit[])
  judge?: (user: string) => string | Error
  searchError?: Error
}): { deps: PoolDeps; counters: { searches: number; judges: number; judgeInputs: string[] } } {
  const counters = { searches: 0, judges: 0, judgeInputs: [] as string[] }
  const deps: PoolDeps = {
    profile: CN_EXPORT_PROFILE,
    store: opts.store,
    fetchText: opts.fetchText,
    nowMs: () => Date.parse('2026-12-03T10:00:00Z'),
    async search() {
      counters.searches++
      if (opts.searchError) throw opts.searchError
      const h = opts.hits ?? []
      return typeof h === 'function' ? h('') : h
    },
    async judge({ user }): Promise<JudgeCall> {
      counters.judges++
      counters.judgeInputs.push(user)
      const out = opts.judge ? opts.judge(user) : judgeJson()
      if (out instanceof Error) throw out
      return { text: out, inputTokens: 1500, outputTokens: 150 }
    },
  }
  return { deps, counters }
}

export function hit(domain: string, title = '示例公司'): SearchHit {
  return { url: `https://${domain}/`, domain, title }
}

export function siteUrls(domain: string, page: FakePage, extra: Record<string, FakePage> = {}): Record<string, FakePage> {
  return {
    [`https://${domain}/robots.txt`]: { status: 404, body: '' },
    [`https://${domain}/`]: page,
    ...extra,
  }
}
