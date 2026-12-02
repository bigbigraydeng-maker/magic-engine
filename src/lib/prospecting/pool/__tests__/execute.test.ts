import { describe, expect, it } from 'vitest'
import { executePoolRun } from '../execute'
import type { ExecuteIo, StepRunner } from '../execute'
import type { RunOptions } from '../run'
import type { PoolReceipt } from '../types'
import { companyPage, hit, makeDeps, makeFetch, makeStore, siteUrls } from './fakes'

const LIVE: RunOptions = { dryRun: false, enabled: true, requestId: 'req-x' }
const D = 'alpha-freight.example'

function harness(over: { throwFor?: string } = {}) {
  const stepIds: string[] = []
  const step: StepRunner = {
    async plan(fn) { stepIds.push('plan-search'); return fn() },
    async site(domain, fn) {
      stepIds.push(`check:${domain}`)
      if (over.throwFor === domain) throw new Error('step failed after retries')
      return fn()
    },
    async mark(id, fn) { stepIds.push(id); await fn() },
  }
  const finished: Array<{ receipt: PoolReceipt; error?: string }> = []
  const emitted: PoolReceipt[] = []
  return { stepIds, finished, emitted, step, finish: async (receipt: PoolReceipt, error?: string) => { finished.push({ receipt, error }) }, emit: async (r: PoolReceipt) => { emitted.push(r) } }
}

function once<T>(first: T[]): () => T[] {
  let n = 0
  return () => (n++ === 0 ? first : [])
}

describe('production flow (same code the Inngest function runs)', () => {
  it('switch off: one finished record, no search/site steps, no store calls', async () => {
    const h = harness()
    const { store, state } = makeStore()
    const { deps } = makeDeps({ store, fetchText: makeFetch({}).fetchText })
    const io: ExecuteIo = { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit }
    const receipt = await executePoolRun({ ...LIVE, enabled: false }, io)
    expect(receipt.disabled).toBe(true)
    expect(h.finished).toHaveLength(1)
    expect(h.finished[0]!.error).toBeUndefined()
    expect(h.stepIds).toEqual([])
    expect(state.calls).toEqual([])
    expect(h.emitted).toHaveLength(0)
  })

  it('one site per step; a site step that throws is counted and the run carries on', async () => {
    const h = harness({ throwFor: 'bad-site.example' })
    const { store, state } = makeStore()
    const net = makeFetch(siteUrls(D, { body: companyPage() }))
    const { deps } = makeDeps({ store, fetchText: net.fetchText, hits: once([hit('bad-site.example'), hit(D)]) })
    const receipt = await executePoolRun(LIVE, { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit })
    expect(h.stepIds).toEqual(['plan-search', 'check:bad-site.example', `check:${D}`, 'emit-receipt'])
    expect(receipt.site_errors).toBe(1)
    expect(receipt.qualified).toBe(1)
    expect(state.rows.has(D)).toBe(true)
    expect(h.finished[0]!.error).toBeUndefined()
  })

  it('switch on but tables missing: the run record is a failure, not "0 found"', async () => {
    const h = harness()
    const { store } = makeStore({ tables: false })
    const { deps } = makeDeps({ store, fetchText: makeFetch({}).fetchText })
    const receipt = await executePoolRun(LIVE, { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit })
    expect(receipt.status).toBe('table_missing')
    expect(h.finished[0]!.error).toMatch(/table_missing/)
  })

  it('a dry run with tables missing only reports it', async () => {
    const h = harness()
    const { store } = makeStore({ tables: false })
    const { deps } = makeDeps({ store, fetchText: makeFetch({}).fetchText })
    await executePoolRun({ dryRun: true, enabled: false, requestId: 'd' }, { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit })
    expect(h.finished[0]!.error).toBeUndefined()
  })

  it('every search failing marks the run failed', async () => {
    const h = harness()
    const { store } = makeStore()
    const { deps } = makeDeps({ store, fetchText: makeFetch({}).fetchText, searchError: new Error('401') })
    const receipt = await executePoolRun(LIVE, { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit })
    expect(receipt.status).toBe('failed')
    expect(h.finished[0]!.error).toMatch(/failed/)
  })

  it('stops at the spend cap and says so; a malformed model answer is counted', async () => {
    const h = harness()
    const { store } = makeStore({ spent: 0.9996 })
    const net = makeFetch(siteUrls(D, { body: companyPage() }))
    const { deps } = makeDeps({ store, fetchText: net.fetchText, hits: once([hit(D)]) })
    expect((await executePoolRun(LIVE, { step: h.step, makeDeps: () => deps, finish: h.finish, emit: h.emit })).status).toBe('cap_reached')

    const h2 = harness()
    const s2 = makeStore()
    const d2 = makeDeps({ store: s2.store, fetchText: net.fetchText, hits: once([hit(D)]), judge: () => 'not json' })
    const receipt = await executePoolRun(LIVE, { step: h2.step, makeDeps: () => d2.deps, finish: h2.finish, emit: h2.emit })
    expect(receipt.ai_parse_errors).toBe(1)
  })
})
