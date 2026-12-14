import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { JobRunner } from '../job-runner'

const executeJob = vi.fn(async () => undefined)
vi.mock('../job-executor', () => ({ executeJob }))

const { retryKilledCrawl, CRAWL_KILLED_ERROR } = await import('../retry-killed-crawl')

const JOB = { client_id: 'client-1', domain: 'example.co.nz', max_pages: 200, rate_limit_ms: 3500 }

function db(earlierKills: Array<{ id: string }>) {
  const filters: Array<[string, unknown]> = []
  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
    neq: () => builder,
    gte: () => builder,
    single: async () => ({ data: JOB, error: null }),
    limit: async () => ({ data: earlierKills, error: null }),
  }
  return { supabase: { from: () => builder } as unknown as SupabaseClient, filters }
}

function runner(inProgress: unknown = null) {
  const createJob = vi.fn(async () => ({ id: 'job-2' }))
  return { runner: { createJob, getInProgressJob: async () => inProgress } as unknown as JobRunner, createJob }
}

describe('retryKilledCrawl', () => {
  beforeEach(() => executeJob.mockClear())

  it('re-runs the crawl with the same limits after the first kill', async () => {
    const d = db([])
    const r = runner()

    expect(await retryKilledCrawl(d.supabase, r.runner, 'job-1')).toBe('job-2')
    expect(r.createJob).toHaveBeenCalledWith('client-1', { domain: 'example.co.nz', maxPages: 200, rateLimitMs: 3500 })
    expect(executeJob).toHaveBeenCalledWith(d.supabase, 'job-2', { maxPages: 200, rateLimitMs: 3500 })
    expect(d.filters).toContainEqual(['error_message', CRAWL_KILLED_ERROR])
  })

  it('does not retry a second time in the same week', async () => {
    const r = runner()

    expect(await retryKilledCrawl(db([{ id: 'job-0' }]).supabase, r.runner, 'job-1')).toBeNull()
    expect(r.createJob).not.toHaveBeenCalled()
    expect(executeJob).not.toHaveBeenCalled()
  })

  it('leaves an already running crawl alone', async () => {
    const r = runner({ id: 'manual' })

    expect(await retryKilledCrawl(db([]).supabase, r.runner, 'job-1')).toBeNull()
    expect(r.createJob).not.toHaveBeenCalled()
  })
})
