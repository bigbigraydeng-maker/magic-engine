import { describe, expect, it } from 'vitest'
import type { CreativePoolEntry, ConfigVersion } from '@/lib/ads-strategy/config'
import type { AssetOrder, DualReviewIo } from './asset-dual-review-run'
import type { RemotionMusicClearance } from './remotion-music-options.mjs'
import {
  decideRetry,
  RETRY_AFTER_MS,
  RETRY_LIMIT,
  runAssetDualReviewRetry,
  type RetryStore,
  type StuckRow,
} from './asset-dual-review-retry'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const NOW = Date.parse('2026-12-17T12:00:00.000Z')
const URL = 'https://example.com/tours'
const BRIEF = {
  remotion: {
    deliverable: 'asset_only',
    props: { scenes: [{ line: 'Walk', sourceUrl: URL, sourceQuote: 'Walk the waterfront at dawn' }] },
  },
}

function failed(count?: number, checkedAgoMs = RETRY_AFTER_MS + 1000) {
  return {
    dual_review: { passed: false, checked_at: new Date(NOW - checkedAgoMs).toISOString() },
    ...(count === undefined ? {} : { dual_review_retry: { count } }),
  }
}

function row(id: string, ref: unknown, brief: unknown = BRIEF): StuckRow {
  return { id, client_id: CLIENT, brief, review_ref: ref }
}

describe('decideRetry · never-run', () => {
  const passedPicture = (minutesAgo: number) => ({
    maliang_check: { status: 'pass', checked_at: new Date(NOW - minutesAgo * 60_000).toISOString() },
  })
  const never = (output: unknown, ref: unknown = null): StuckRow => ({ ...row('n', ref), output })
  it('retries a picture-passed order whose dual review never ran, once it is 30 minutes old', () => {
    expect(decideRetry(never(passedPicture(45)), NOW)).toBe('retry')
    expect(decideRetry(never(passedPicture(5)), NOW)).toBe('wait')
  })
  it('leaves orders whose picture check did not pass or never ran alone', () => {
    expect(decideRetry(never({ maliang_check: { status: 'fail' } }), NOW)).toBe('skip')
    expect(decideRetry(never(null), NOW)).toBe('skip')
  })
  it('still stops after the limit', () => {
    expect(decideRetry(never(passedPicture(45), { dual_review_retry: { count: RETRY_LIMIT } }), NOW)).toBe('exhausted')
  })
  it('does not touch non material-only orders', () => {
    expect({ ...never(passedPicture(45)), brief: { remotion: { deliverable: 'reel' } } }).toBeDefined()
    expect(decideRetry({ ...never(passedPicture(45)), brief: { remotion: { deliverable: 'reel' } } }, NOW)).toBe('skip')
  })
})

describe('decideRetry', () => {
  it('retries an old failed material-only order and counts from zero', () => {
    expect(decideRetry(row('a', failed()), NOW)).toBe('retry')
  })
  it('waits when the last check is recent', () => {
    expect(decideRetry(row('a', failed(0, 60_000)), NOW)).toBe('wait')
  })
  it('stops after the limit and reports it as exhausted', () => {
    expect(decideRetry(row('a', failed(RETRY_LIMIT)), NOW)).toBe('exhausted')
    expect(decideRetry(row('a', failed(RETRY_LIMIT - 1)), NOW)).toBe('retry')
  })
  it('skips orders that are not material-only or never failed a check', () => {
    expect(decideRetry(row('a', failed(), { remotion: { deliverable: 'reel' } }), NOW)).toBe('skip')
    expect(decideRetry(row('a', { dual_review: { passed: true } }), NOW)).toBe('skip')
    expect(decideRetry(row('a', null), NOW)).toBe('skip')
  })
  it('treats a damaged counter as zero, never as a free pass', () => {
    expect(decideRetry(row('a', { ...failed(), dual_review_retry: { count: 'many' } }), NOW)).toBe('retry')
    expect(decideRetry(row('a', { ...failed(), dual_review_retry: { count: -3 } }), NOW)).toBe('retry')
  })
})

function harness(rows: StuckRow[], opts: { pass: boolean }, uploads: Record<string, 'waiting' | 'busy'> = {}) {
  const bumps: Array<{ id: string; count: number }> = []
  const writes: Array<{ id: string; patch: Record<string, unknown> }> = []
  const pools: CreativePoolEntry[][] = []
  const music: RemotionMusicClearance = opts.pass
    ? { verdict: 'pass', reason: 'ok', track_id: 't', clean_until_sec: 30 }
    : { verdict: 'fail', reason: '配乐没有人声核验', track_id: 't', clean_until_sec: null }
  const version: ConfigVersion = { exists: true, updatedAt: '2026-12-17T00:00:00.000Z' }
  const store: RetryStore = {
    list: async () => ({ ok: true, rows }),
    uploadState: async (id) => uploads[id] ?? 'none',
    bump: async (id, count) => {
      bumps.push({ id, count })
      return 'ok'
    },
  }
  const io: DualReviewIo = {
    loadOrder: async (id): Promise<AssetOrder> => {
      const found = rows.find((r) => r.id === id)!
      return {
        id, clientId: CLIENT, status: 'in_review', brief: found.brief, reviewRef: found.review_ref,
        output: { machine_reviewed: true, maliang_check: { status: 'pass', reasons: [] } },
      }
    },
    loadHosts: async () => ['example.com'],
    readPage: async () => 'Walk the waterfront at dawn',
    musicOf: () => music,
    loadPool: async () => ({ version, pool: [] }),
    writePool: async (_c, next) => { pools.push(next); return 'ok' },
    writeOrder: async (id, patch) => { writes.push({ id, patch }); return 'ok' },
    now: () => new Date(NOW).toISOString(),
  }
  return { store, io, bumps, writes, pools }
}

describe('runAssetDualReviewRetry', () => {
  it('dry run plans and writes nothing', async () => {
    const h = harness([row('a', failed())], { pass: true })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: true, nowMs: NOW })
    expect(summary).toMatchObject({ ok: true, dryRun: true, scanned: 1, planned: 1, retried: 0 })
    expect(h.bumps).toEqual([])
    expect(h.writes).toEqual([])
    expect(h.pools).toEqual([])
  })

  it('counts the try before running, and pools an order that now passes', async () => {
    const h = harness([row('a', failed(1))], { pass: true })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW })
    expect(h.bumps).toEqual([{ id: 'a', count: 2 }])
    expect(summary).toMatchObject({ retried: 1, passed: 1, stillFailing: 0 })
    expect(h.pools[0]?.find((e) => e.ref === 'a')).toMatchObject({ status: 'approved', approved_by: 'ai-dual-review' })
  })

  it('keeps a still-failing order in review and never pools it', async () => {
    const h = harness([row('a', failed())], { pass: false })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW })
    expect(summary).toMatchObject({ retried: 1, passed: 0, stillFailing: 1 })
    expect(h.pools).toEqual([])
    expect(h.writes.every((w) => w.patch.status === undefined)).toBe(true)
  })

  it('does not run an order whose try could not be counted', async () => {
    const h = harness([row('a', failed())], { pass: true })
    h.store.bump = async () => 'conflict'
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW })
    expect(summary).toMatchObject({ retried: 0, failed: 1 })
    expect(h.writes).toEqual([])
  })

  it('caps the orders per run and lists the exhausted ones', async () => {
    const rows = Array.from({ length: 5 }, (_, i) => row(`o${i}`, failed()))
    rows.push(row('dead0000-x', failed(RETRY_LIMIT)))
    const h = harness(rows, { pass: false })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW, maxPerRun: 2 })
    expect(summary.retried).toBe(2)
    expect(summary.exhausted).toEqual(['dead0000'])
  })

  it('leaves an order alone while its upload is in progress', async () => {
    const h = harness([row('a', failed()), row('b', failed())], { pass: true }, { a: 'busy' })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW })
    expect(h.bumps.map((b) => b.id)).toEqual(['b'])
    expect(summary).toMatchObject({ retried: 1, uploading: 1 })
  })

  it('gives an order parked behind an old upload card one more round, then stops', async () => {
    const rows = [row('parked', failed(RETRY_LIMIT)), row('spent', failed(RETRY_LIMIT * 2))]
    const h = harness(rows, { pass: true }, { parked: 'waiting', spent: 'waiting' })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: true, nowMs: NOW })
    expect(summary).toMatchObject({ planned: 1, exhausted: ['spent'] })
  })

  it('reports an unreadable list as not ok', async () => {
    const h = harness([], { pass: true })
    h.store.list = async () => ({ ok: false, reason: '' })
    const summary = await runAssetDualReviewRetry(h.store, h.io, { dryRun: false, nowMs: NOW })
    expect(summary).toMatchObject({ ok: false, reason: '读不到', retried: 0 })
  })
})
