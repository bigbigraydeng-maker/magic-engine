import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Records every query-builder call; awaiting the chain gives `db.result`. */
const db = vi.hoisted(() => {
  const state = { calls: [] as Array<[string, unknown[]]>, result: { data: null as unknown, error: null as unknown } }
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'select', 'eq', 'order', 'limit', 'maybeSingle']) {
    chain[name] = (...args: unknown[]) => {
      state.calls.push([name, args])
      return chain
    }
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(state.result)
  return { state, chain }
})
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: (...a: unknown[]) => (db.chain.from as (...x: unknown[]) => unknown)(...a) } }))

import { latestStagingReceipt } from '../store'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const WO = '11111111-1111-4111-8111-111111111111'

beforeEach(() => {
  db.state.calls.length = 0
  db.state.result = { data: null, error: null }
})

describe('latestStagingReceipt', () => {
  it('reads only this client\'s newest upload attempt of this film', async () => {
    db.state.result = { data: { status: 'blocked', reason: 'gates_not_passed', detail: { preflight: true } }, error: null }
    expect(await latestStagingReceipt(CLIENT, WO)).toEqual({ status: 'blocked', reason: 'gates_not_passed', detail: { preflight: true } })
    expect(db.state.calls).toContainEqual(['eq', ['client_id', CLIENT]])
    expect(db.state.calls).toContainEqual(['eq', ['stage', 'staging']])
    expect(db.state.calls).toContainEqual(['eq', ['work_order_id', WO]])
    expect(db.state.calls).toContainEqual(['order', ['created_at', { ascending: false }]])
    expect(db.state.calls).toContainEqual(['limit', [1]])
  })

  it('no attempt -> null; a malformed detail reads as null detail', async () => {
    expect(await latestStagingReceipt(CLIENT, WO)).toBeNull()
    db.state.result = { data: { status: 'pending', reason: null, detail: ['x'] }, error: null }
    expect(await latestStagingReceipt(CLIENT, WO)).toEqual({ status: 'pending', reason: null, detail: null })
  })

  it('a database error is thrown, never read as "no attempt"', async () => {
    db.state.result = { data: null, error: new Error('db down') }
    await expect(latestStagingReceipt(CLIENT, WO)).rejects.toThrow('db down')
  })
})
