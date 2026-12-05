import { describe, expect, it } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { loadAutoActions } from '../load'

// Real supabase-js, stubbed network: proves the query filters the SDK actually sends.
describe('loadAutoActions with the real SDK', () => {
  it('reads one client’s shrink actions, their steps and the matching daily rows', async () => {
    const urls: URL[] = []
    const stub: typeof fetch = async (input) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
      urls.push(url)
      const table = url.pathname.split('/').pop()
      const body = table === 'action_runs'
        ? [{ id: 'run-1', action_key: 'ads.pause_unit', input: { adset_id: 'a1' }, evidence: {}, rationale: null, status: 'succeeded', triggered_by: 'agent', last_error: null, created_at: '2026-12-01T00:00:00Z', finished_at: null }]
        : table === 'action_run_steps'
          ? [{ run_id: 'run-1', step_key: 'apply', status: 'succeeded', output: { prior_effective_status: 'ACTIVE' }, verification: null }]
          : [{ entity_id: 'a1', insight_date: '2026-11-30', spend: '10', results: 1, entity_name: 'Set A' }]
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const sb = createClient('http://stub.test', 'stub-key', { global: { fetch: stub } })
    const records = await loadAutoActions('client-1', sb, new Date('2026-12-06T00:00:00Z'))

    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({ entityName: 'Set A', beforeStatus: 'ACTIVE', afterStatus: 'PAUSED', initiator: 'system' })
    expect(records[0].before7d).toEqual({ days: 1, spend: 10, results: 1 })

    const [runs, steps, daily] = urls
    expect(runs.pathname).toBe('/rest/v1/action_runs')
    expect(runs.searchParams.get('client_id')).toBe('eq.client-1')
    expect(runs.searchParams.get('action_key')).toContain('ads.pause_unit')
    expect(runs.searchParams.get('action_key')).not.toContain('scale')
    expect(steps.searchParams.get('run_id')).toBe('in.(run-1)')
    expect(steps.searchParams.get('client_id')).toBe('eq.client-1')
    expect(daily.pathname).toBe('/rest/v1/ad_daily_insights')
    expect(daily.searchParams.get('platform')).toBe('eq.meta')
    expect(daily.searchParams.get('level')).toBe('eq.adset')
    expect(daily.searchParams.get('entity_id')).toBe('in.(a1)')
  })
})
