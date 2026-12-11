/**
 * `.delete().in('id', …)` goes in the request URL. A few thousand UUIDs blow past
 * the gateway limit (414/400). Query batches stay at PURGE_BATCH_SIZE; each DELETE
 * must stay at or under 100 ids.
 */
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  PURGE_BATCH_SIZE,
  purgeCronRunLogsBatched,
  type ScanCursor,
} from '../cron-run-logs-purge'

const DELETE_ID_CAP = 100
const NOW = new Date('2026-11-27T00:00:00.000Z')
const LATEST = '2099-01-01T00:00:00.000Z'

vi.mock('../registry', () => ({
  CRON_REGISTRY: [{ jobName: 'job-a', logsRuns: true }],
}))

function ids(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${i}`)
}

function noiseRows(count: number) {
  return ids('noise', count).map((id, i) => ({
    id,
    job_name: 'job-a',
    started_at: new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString(),
    processed: 0,
    completed_count: 0,
    failed_count: 0,
    status: 'completed',
    summary: null,
    error_message: null,
  }))
}

interface BuilderState {
  op: 'select' | 'delete'
  columns: string
  eqJob: string | null
  eqStatus: string | null
  head: boolean
}

function clientFor(rowCount: number) {
  const deleteIdBatches: string[][] = []
  const selectLimits: number[] = []
  const eqStatusCalls: string[] = []
  let noiseReads = 0
  let expiredReads = 0

  function answer(state: BuilderState) {
    if (state.op === 'delete') return { error: null }
    if (state.eqJob) return { data: [{ started_at: LATEST }], error: null }
    if (state.columns.includes('job_name')) {
      noiseReads += 1
      return { data: noiseReads === 1 ? noiseRows(rowCount) : [], error: null }
    }
    if (state.columns === 'id') {
      expiredReads += 1
      const data = expiredReads === 1 ? ids('expired', rowCount).map((id) => ({ id })) : []
      return { data, error: null }
    }
    if (state.head) return { count: 0, error: null, data: null }
    return { data: [{ started_at: '2026-06-01T00:00:00.000Z' }], error: null }
  }

  function from() {
    const state: BuilderState = { op: 'select', columns: '', eqJob: null, eqStatus: null, head: false }
    const builder: Record<string, unknown> = {
      select(columns: string, options?: { head?: boolean }) {
        state.columns = columns
        state.head = options?.head === true
        return builder
      },
      delete() {
        state.op = 'delete'
        return builder
      },
      eq(column: string, value: string) {
        if (column === 'job_name') state.eqJob = value
        if (column === 'status') eqStatusCalls.push(value)
        return builder
      },
      in(column: string, values: string[]) {
        if (state.op === 'delete' && column === 'id') deleteIdBatches.push([...values])
        return builder
      },
      limit(n: number) {
        const isPurgeRead = state.columns === 'id' || state.columns.includes('job_name')
        if (state.op === 'select' && isPurgeRead) selectLimits.push(n)
        return builder
      },
      lt() {
        return builder
      },
      gt() {
        return builder
      },
      is() {
        return builder
      },
      or() {
        return builder
      },
      order() {
        return builder
      },
      then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
        return Promise.resolve(answer(state)).then(resolve, reject)
      },
    }
    return builder
  }

  return {
    supabase: { from } as unknown as SupabaseClient,
    deleteIdBatches,
    selectLimits,
    eqStatusCalls,
  }
}

describe('purgeCronRunLogsBatched delete id chunks', () => {
  it('keeps the 3000-row read and never puts more than 100 ids in one delete', async () => {
    const rowCount = 250
    const db = clientFor(rowCount)

    const result = await purgeCronRunLogsBatched(db.supabase, { now: NOW })

    expect(result.purged_noise).toBe(rowCount)
    expect(result.purged_expired).toBe(rowCount)
    expect(db.selectLimits.length).toBeGreaterThan(0)
    expect(db.selectLimits.every((n) => n === PURGE_BATCH_SIZE)).toBe(true)
    expect(db.deleteIdBatches.length).toBeGreaterThan(2)
    expect(db.deleteIdBatches.every((batch) => batch.length > 0 && batch.length <= DELETE_ID_CAP)).toBe(
      true,
    )
    expect(db.deleteIdBatches.some((batch) => batch.length === DELETE_ID_CAP)).toBe(true)
    expect(db.deleteIdBatches.reduce((sum, batch) => sum + batch.length, 0)).toBe(rowCount * 2)
    expect(db.eqStatusCalls).toHaveLength(0)
  })
})

describe('purgeCronRunLogsBatched indexed noise scan', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('filters noise in memory and advances (started_at, id) cursor when nothing deletes', async () => {
    const scanFilters: string[] = []
    const scanCursors: Array<ScanCursor | undefined> = []
    let noiseBatch = 0

    const batch1 = [
      {
        id: 'r1',
        job_name: 'job-a',
        started_at: '2020-01-01T00:00:01.000Z',
        processed: 5,
        completed_count: 0,
        failed_count: 0,
        status: 'completed',
        summary: null,
        error_message: null,
      },
    ]

    function from(table: string) {
      if (table !== 'cron_run_logs') throw new Error(table)
      const state: BuilderState = {
        op: 'select',
        columns: '',
        eqJob: null,
        eqStatus: null,
        head: false,
      }
      const builder: Record<string, unknown> = {
        select(columns: string, options?: { head?: boolean }) {
          state.columns = columns
          state.head = options?.head === true
          return builder
        },
        delete() {
          state.op = 'delete'
          return builder
        },
        eq(column: string, value: string) {
          if (column === 'job_name') state.eqJob = value
          if (column === 'status') scanFilters.push(`status=${value}`)
          return builder
        },
        in() {
          return builder
        },
        limit() {
          return builder
        },
        lt() {
          return builder
        },
        gt() {
          return builder
        },
        is() {
          return builder
        },
        or(filter: string) {
          scanFilters.push(filter)
          return builder
        },
        order() {
          return builder
        },
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
          if (state.eqJob) {
            return Promise.resolve({ data: [{ started_at: LATEST }], error: null }).then(resolve, reject)
          }
          if (state.columns.includes('job_name')) {
            noiseBatch += 1
            scanCursors.push(undefined)
            if (noiseBatch === 1) {
              return Promise.resolve({ data: batch1, error: null }).then(resolve, reject)
            }
            scanCursors.push({ startedAt: batch1[0]!.started_at, id: batch1[0]!.id })
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          }
          if (state.columns === 'id' && !state.head) {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          }
          if (state.head) {
            return Promise.resolve({ count: 1, error: null, data: null }).then(resolve, reject)
          }
          return Promise.resolve({ data: [{ started_at: '2020-01-01T00:00:01.000Z' }], error: null }).then(
            resolve,
            reject,
          )
        },
      }
      return builder
    }

    const supabase = { from } as unknown as SupabaseClient
    const result = await purgeCronRunLogsBatched(supabase, { now: NOW, batchSize: 10 })

    expect(result.purged_noise).toBe(0)
    expect(scanFilters.filter((f) => f.startsWith('status='))).toHaveLength(0)
    expect(scanFilters.some((f) => f.includes('started_at.gt.'))).toBe(true)
    expect(result.remaining).toBe(1)
  })

  it('skips exact remaining count when the wall budget is exhausted', async () => {
    function from(table: string) {
      if (table !== 'cron_run_logs') throw new Error(table)
      const state: BuilderState = {
        op: 'select',
        columns: '',
        eqJob: null,
        eqStatus: null,
        head: false,
      }
      const builder: Record<string, unknown> = {
        select(columns: string, options?: { head?: boolean }) {
          state.columns = columns
          state.head = options?.head === true
          return builder
        },
        delete() {
          state.op = 'delete'
          return builder
        },
        eq(column: string) {
          if (column === 'job_name') state.eqJob = column
          return builder
        },
        in() {
          return builder
        },
        limit() {
          return builder
        },
        lt() {
          return builder
        },
        gt() {
          return builder
        },
        is() {
          return builder
        },
        or() {
          return builder
        },
        order() {
          return builder
        },
        then(resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) {
          if (state.eqJob) {
            return Promise.resolve({ data: [{ started_at: LATEST }], error: null }).then(resolve, reject)
          }
          if (state.columns.includes('job_name')) {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          }
          if (state.columns === 'id' && !state.head) {
            return Promise.resolve({ data: [], error: null }).then(resolve, reject)
          }
          if (state.head) {
            return Promise.resolve({ count: 999, error: null, data: null }).then(resolve, reject)
          }
          return Promise.resolve({ data: [{ started_at: '2020-01-01T00:00:01.000Z' }], error: null }).then(
            resolve,
            reject,
          )
        },
      }
      return builder
    }

    const supabase = { from } as unknown as SupabaseClient
    const almostDone = Date.now() + 500
    const result = await purgeCronRunLogsBatched(supabase, {
      now: NOW,
      deadlineMs: almostDone,
      timeBudgetMs: 95_000,
    })

    expect(result.remaining).toBeNull()
    expect(result.remaining_skipped).toBe(true)
    expect(result.oldest_started_at).toBe('2020-01-01T00:00:01.000Z')
  })
})