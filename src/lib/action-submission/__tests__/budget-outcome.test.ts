import { describe, expect, it } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { budgetOutcomes, outcomeFromPayload } from '@/lib/action-submission/budget-outcome'

const BASE_PAYLOAD = {
  kind: 'money_card',
  lane: 'budget',
  status: 'executed',
  cardRunId: 'run-1',
  wroteMeta: true,
  beforeCents: 20000,
  afterCents: 16000,
  readbackCents: 16000,
  resultLine: '已改。',
}

const BUDGET_WHAT = '把广告组 A 的日预算从 200.00 调到 160.00（-20%）'

interface FakeRow {
  readonly payload?: unknown
}

interface FakeResult {
  readonly data: readonly FakeRow[] | null
  readonly error: { readonly message: string } | null
}

interface FakeCalls {
  readonly from: string[]
  readonly select: string[]
  readonly eq: [string, unknown][]
  readonly in: [string, unknown][]
}

interface FakeOptions {
  readonly result?: FakeResult
  readonly throws?: boolean
}

function makeFakeSupabase(options: FakeOptions = {}): {
  readonly client: SupabaseClient
  readonly calls: FakeCalls
} {
  const calls: FakeCalls = { from: [], select: [], eq: [], in: [] }

  const finalIn = (): Promise<FakeResult> => {
    if (options.throws === true) {
      return Promise.reject(new Error('boom'))
    }
    return Promise.resolve(options.result ?? { data: [], error: null })
  }

  interface Chain {
    eq(column: string, value: unknown): Chain
    in(column: string, value: unknown): Chain | Promise<FakeResult>
  }

  const chain: Chain = {
    eq(column, value) {
      calls.eq.push([column, value])
      return chain
    },
    in(column, value) {
      calls.in.push([column, value])
      if (calls.in.length >= 2) {
        return finalIn()
      }
      return chain
    },
  }

  const builder = {
    select(columns: string): Chain {
      calls.select.push(columns)
      return chain
    },
  }

  const client = {
    from(table: string): typeof builder {
      calls.from.push(table)
      return builder
    },
  }

  return { client: client as unknown as SupabaseClient, calls }
}

describe('outcomeFromPayload', () => {
  it('reports done with before, after and readback amounts', () => {
    const outcome = outcomeFromPayload(BASE_PAYLOAD)
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('done')
    expect(outcome.line).toContain('200.00')
    expect(outcome.line).toContain('160.00')
    expect(outcome.line).toContain('Meta 读回 160.00')
  })

  it('is unknown when readbackCents is null', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, readbackCents: null })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('unknown')
    expect(outcome.state).not.toBe('done')
  })

  it('is unknown when readbackCents differs from afterCents', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, readbackCents: 20000 })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('unknown')
  })

  it('is unknown when wroteMeta is false on executed', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, wroteMeta: false })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('unknown')
  })

  it('reports failed with the reason', () => {
    const reason = '写到一半停了，没有再写一次。'
    const outcome = outcomeFromPayload({
      ...BASE_PAYLOAD,
      status: 'failed',
      resultLine: reason,
    })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('failed')
    expect(outcome.line).toContain(reason)
  })

  it('reports working for writing', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, status: 'writing' })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('working')
  })

  it('returns holding for holding', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, status: 'holding' })
    expect(outcome).toBe('holding')
  })

  it('returns null for declined', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, status: 'declined' })
    expect(outcome).toBeNull()
  })

  it('returns null for a non-budget lane', () => {
    const outcome = outcomeFromPayload({ ...BASE_PAYLOAD, lane: 'pause_adset' })
    expect(outcome).toBeNull()
  })

  it('returns null for a null payload', () => {
    const outcome = outcomeFromPayload(null)
    expect(outcome).toBeNull()
  })

  it('reports done for adset_daily_budget without a lane', () => {
    const outcome = outcomeFromPayload({
      kind: 'adset_daily_budget',
      status: 'executed',
      cardRunId: 'run-1',
      wroteMeta: true,
      beforeCents: 20000,
      afterCents: 16000,
      readbackCents: 16000,
      resultLine: '已改。',
    })
    expect(outcome).not.toBeNull()
    expect(outcome).not.toBe('holding')
    if (outcome === null || outcome === 'holding') return
    expect(outcome.state).toBe('done')
  })
})

describe('budgetOutcomes', () => {
  it('returns an empty map and never queries for a waiting card', async () => {
    const { client, calls } = makeFakeSupabase()
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'waiting' },
    ])
    expect(out.size).toBe(0)
    expect(calls.from).toEqual([])
  })

  it('returns an empty map and never queries for a non-budget card', async () => {
    const { client, calls } = makeFakeSupabase()
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: '暂停这个广告组', status: 'confirmed' },
    ])
    expect(out.size).toBe(0)
    expect(calls.from).toEqual([])
  })

  it('reports done for a confirmed budget card and queries correctly', async () => {
    const { client, calls } = makeFakeSupabase({
      result: { data: [{ payload: BASE_PAYLOAD }], error: null },
    })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    const outcome = out.get('run-1')
    expect(outcome).toBeDefined()
    if (outcome === undefined) return
    expect(outcome.state).toBe('done')
    expect(calls.eq).toEqual([['client_id', 'client-1']])
    expect(calls.in[calls.in.length - 1]).toEqual(['payload->>cardRunId', ['run-1']])
  })

  it('reports unknown when the query returns an error', async () => {
    const { client } = makeFakeSupabase({
      result: { data: null, error: { message: 'nope' } },
    })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    const outcome = out.get('run-1')
    expect(outcome).toBeDefined()
    if (outcome === undefined) return
    expect(outcome.state).toBe('unknown')
  })

  it('reports unknown when the query throws', async () => {
    const { client } = makeFakeSupabase({ throws: true })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    const outcome = out.get('run-1')
    expect(outcome).toBeDefined()
    if (outcome === undefined) return
    expect(outcome.state).toBe('unknown')
  })

  it('reports working for a holding row on a confirmed card', async () => {
    const { client } = makeFakeSupabase({
      result: {
        data: [{ payload: { ...BASE_PAYLOAD, status: 'holding' } }],
        error: null,
      },
    })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    const outcome = out.get('run-1')
    expect(outcome).toBeDefined()
    if (outcome === undefined) return
    expect(outcome.state).toBe('working')
  })

  it('reports unknown when two rows share a cardRunId', async () => {
    const { client } = makeFakeSupabase({
      result: {
        data: [{ payload: BASE_PAYLOAD }, { payload: BASE_PAYLOAD }],
        error: null,
      },
    })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    const outcome = out.get('run-1')
    expect(outcome).toBeDefined()
    if (outcome === undefined) return
    expect(outcome.state).toBe('unknown')
  })

  it('has no entry when no row matches', async () => {
    const { client } = makeFakeSupabase({
      result: { data: [], error: null },
    })
    const out = await budgetOutcomes(client, 'client-1', [
      { runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' },
    ])
    expect(out.has('run-1')).toBe(false)
  })
})

describe('real SDK, stub network', () => {
  it('asks the right table for this client and this run only', async () => {
    const urls: URL[] = []
    const stub: typeof fetch = async (input) => {
      urls.push(new URL(String(input instanceof Request ? input.url : input)))
      return new Response(JSON.stringify([{ payload: BASE_PAYLOAD }]), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const sb = createClient('http://stub.test', 'stub-key', { global: { fetch: stub } })
    const out = await budgetOutcomes(sb, 'client-1', [{ runId: 'run-1', what: BUDGET_WHAT, status: 'confirmed' }])
    expect(out.get('run-1')?.state).toBe('done')
    expect(urls).toHaveLength(1)
    expect(urls[0]?.pathname).toBe('/rest/v1/flywheel_actions')
    const q = urls[0]?.searchParams
    expect(q?.get('client_id')).toBe('eq.client-1')
    expect(q?.get('action_type')).toBe('in.(ads.money_card,ads.adjust_adset_daily_budget)')
    expect(q?.get('payload->>cardRunId')).toBe('in.(run-1)')
  })
})

describe('replayed write', () => {
  it('counts a matched read-back as done even when nothing new was written', () => {
    const out = outcomeFromPayload({ ...BASE_PAYLOAD, kind: 'adset_daily_budget', wroteMeta: false, readbackMatched: true })
    expect(out).toMatchObject({ state: 'done' })
  })
})
