import { describe, expect, it, vi } from 'vitest'
import { createClient } from '@supabase/supabase-js'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
import { loadAutoActions, MAX_RUNS } from '../load'

type Body = unknown[]
function stubFetch(handler: (url: URL) => Body): { fetch: typeof fetch; urls: URL[] } {
  const urls: URL[] = []
  const fetchStub: typeof fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    urls.push(url)
    return new Response(JSON.stringify(handler(url)), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { fetch: fetchStub, urls }
}

const RUN = { id: 'run-1', action_key: 'ads.pause_unit', input: { adset_id: 'a1', ad_account_id: 'act_9' }, evidence: {}, rationale: null, status: 'succeeded', triggered_by: 'agent', last_error: null, created_at: '2026-12-01T00:00:00Z', finished_at: null }

// Real supabase-js, stubbed network: proves the query filters the SDK actually sends.
describe('loadAutoActions with the real SDK', () => {
  it('reads one client’s shrink actions, steps, daily rows, coverage and account timezone', async () => {
    const { fetch, urls } = stubFetch((url) => {
      const table = url.pathname.split('/').pop()
      if (table === 'action_runs') return [RUN]
      if (table === 'action_run_steps') return [{ run_id: 'run-1', step_key: 'apply', status: 'succeeded', output: { prior_effective_status: 'ACTIVE' }, verification: null }]
      if (table === 'ad_entity_snapshots') return [{ ad_account_id: 'act_9', timezone_name: 'Pacific/Auckland', captured_at: '2026-12-01T00:00:00Z' }]
      if (url.searchParams.get('level') === 'eq.campaign') return [{ insight_date: '2026-11-29' }, { insight_date: '2026-11-30' }]
      return [{ entity_id: 'a1', insight_date: '2026-11-30', spend: '10', leads: 1, messaging_conversations: 2, entity_name: 'Set A' }]
    })
    const sb = createClient('http://stub.test', 'stub-key', { global: { fetch } })
    const { records, truncated } = await loadAutoActions('client-1', sb, new Date('2026-12-06T00:00:00Z'))

    expect(truncated).toBe(false)
    expect(records).toHaveLength(1)
    // 2026-12-01T00:00Z is 12-01 13:00 in Auckland → action day 12-01; before window 11-24..11-30
    expect(records[0]).toMatchObject({ actionDate: '2026-12-01', entityName: 'Set A', beforeStatus: 'ACTIVE', afterStatus: 'PAUSED', initiator: 'system' })
    // 11-29 pulled with no row for a1 → $0 day; 11-30 has the row
    expect(records[0].before7d).toEqual({ days: 2, spend: 10, leads: 1, messaging: 2 })

    const byTable = (t: string) => urls.filter(u => u.pathname === `/rest/v1/${t}`)
    const [runs] = byTable('action_runs')
    expect(runs.searchParams.get('client_id')).toBe('eq.client-1')
    expect(runs.searchParams.get('action_key')).toContain('ads.pause_unit')
    expect(runs.searchParams.get('action_key')).not.toContain('scale')
    expect(runs.searchParams.get('limit')).toBe(String(MAX_RUNS + 1))
    const [steps] = byTable('action_run_steps')
    expect(steps.searchParams.get('run_id')).toBe('in.(run-1)')
    expect(steps.searchParams.get('client_id')).toBe('eq.client-1')
    const daily = byTable('ad_daily_insights')
    expect(daily).toHaveLength(2)
    for (const d of daily) {
      expect(d.searchParams.get('client_id')).toBe('eq.client-1')
      expect(d.searchParams.get('platform')).toBe('eq.meta')
    }
    expect(daily[0].searchParams.get('level')).toBe('eq.adset')
    expect(daily[0].searchParams.get('entity_id')).toBe('in.(a1)')
    const [tz] = byTable('ad_entity_snapshots')
    expect(tz.searchParams.get('ad_account_id')).toBe('in.(act_9)')
    expect(tz.searchParams.get('level')).toBe('eq.account')
  })

  it('pages daily rows past 1000 so the newest days are not silently dropped', async () => {
    const page = (n: number) => Array.from({ length: n }, (_, i) => ({ entity_id: 'a1', insight_date: '2026-11-01', spend: 0, leads: 0, messaging_conversations: 0, entity_name: null, i }))
    let adsetCalls = 0
    const { fetch } = stubFetch((url) => {
      const table = url.pathname.split('/').pop()
      if (table === 'action_runs') return [RUN]
      if (table !== 'ad_daily_insights' || url.searchParams.get('level') !== 'eq.adset') return []
      adsetCalls += 1
      return adsetCalls === 1 ? page(1000) : page(3)
    })
    const sb = createClient('http://stub.test', 'stub-key', { global: { fetch } })
    await loadAutoActions('client-1', sb, new Date('2026-12-06T00:00:00Z'))
    expect(adsetCalls).toBe(2)
  })

  it('flags truncation when there are more runs than it lists', async () => {
    const { fetch } = stubFetch((url) => url.pathname.endsWith('/action_runs')
      ? Array.from({ length: MAX_RUNS + 1 }, (_, i) => ({ ...RUN, id: `run-${i}` }))
      : [])
    const sb = createClient('http://stub.test', 'stub-key', { global: { fetch } })
    const { records, truncated } = await loadAutoActions('client-1', sb, new Date('2026-12-06T00:00:00Z'))
    expect(records).toHaveLength(MAX_RUNS)
    expect(truncated).toBe(true)
  })
})
