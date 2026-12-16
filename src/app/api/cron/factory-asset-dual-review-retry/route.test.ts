import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  finish: vi.fn(),
  startCronRun: vi.fn(),
  run: vi.fn(),
}))

vi.mock('@/lib/cron/run-logger', () => ({ startCronRun: mocks.startCronRun }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/factory/asset-dual-review-store', () => ({ supabaseDualReviewIo: () => ({}) }))
vi.mock('@/lib/factory/asset-dual-review-retry', async (original) => ({
  ...(await original<typeof import('@/lib/factory/asset-dual-review-retry')>()),
  runAssetDualReviewRetry: mocks.run,
}))

import { GET } from './route'

function request(secret?: string, dryRun = false) {
  const url = `http://localhost/api/cron/factory-asset-dual-review-retry${dryRun ? '?dry_run=1' : ''}`
  return new NextRequest(url, { headers: secret === undefined ? {} : { authorization: `Bearer ${secret}` } })
}

const SUMMARY = {
  ok: true, dryRun: false, scanned: 4, planned: 4, retried: 4, passed: 3,
  stillFailing: 1, waiting: 0, exhausted: [], failed: 0,
}

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'local-test')
  mocks.startCronRun.mockResolvedValue({ finish: mocks.finish })
  mocks.run.mockResolvedValue(SUMMARY)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})

describe('factory-asset-dual-review-retry', () => {
  it('rejects a missing or wrong secret before reading anything', async () => {
    expect((await GET(request())).status).toBe(401)
    expect((await GET(request('wrong'))).status).toBe(401)
    expect(mocks.startCronRun).not.toHaveBeenCalled()
    expect(mocks.run).not.toHaveBeenCalled()
  })

  it('passes dry_run through and logs nothing as completed', async () => {
    mocks.run.mockResolvedValue({ ...SUMMARY, dryRun: true, retried: 0, passed: 0 })
    const response = await GET(request('local-test', true))
    expect(response.status).toBe(200)
    expect(mocks.run.mock.calls[0]?.[2]).toMatchObject({ dryRun: true })
    expect(mocks.finish).toHaveBeenCalledWith(expect.objectContaining({ completed: 0, processed: 4 }))
  })

  it('logs the passes and returns 500 with the reason when the list is unreadable', async () => {
    const ok = await GET(request('local-test'))
    expect(ok.status).toBe(200)
    expect(mocks.finish).toHaveBeenLastCalledWith(expect.objectContaining({ completed: 3, failed: 0 }))
    mocks.run.mockResolvedValue({ ...SUMMARY, ok: false, reason: '读不到' })
    const bad = await GET(request('local-test'))
    expect(bad.status).toBe(500)
    expect(mocks.finish).toHaveBeenLastCalledWith(expect.objectContaining({ error: '读不到' }))
  })

  it('reports a thrown error as not ok', async () => {
    mocks.run.mockRejectedValue(new Error('boom'))
    const response = await GET(request('local-test'))
    expect(response.status).toBe(500)
    expect(mocks.finish).toHaveBeenLastCalledWith({ error: 'boom' })
  })
})
