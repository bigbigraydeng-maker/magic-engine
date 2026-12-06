/**
 * Batch purge for `cron_run_logs` — same rules as `public.cron_run_logs_purge()` in
 * migration 20260907000001, but deletes in chunks so a single statement cannot hit
 * Postgres statement timeout on a large table.
 *
 * ① Noise: completed 7+ days ago, no summary/error/counts, not the latest row per job_name.
 * ② Expired: started_at older than 180 days (hard cap).
 *
 * Scan path: filter only by `started_at` (uses cron_run_logs_started_at_idx) and apply
 * status/summary/error/count rules in memory. Per-batch MAX(job_name) lookups were
 * removed in favour of one indexed lookup per registry job_name, refreshed only when
 * a delete touches the cached latest row.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { CRON_REGISTRY } from './registry'

export const NOISE_RETENTION_DAYS = 7
export const EXPIRED_RETENTION_DAYS = 180
export const PURGE_BATCH_SIZE = 3_000
/**
 * PostgREST sends `.in()` values in the request URL. A 3000-id DELETE is ~110KB
 * and gateways often reject that (414/400). Same cap as `IN_CHUNK` in
 * `crm-stage-signals-run.ts`. The 3000-row SELECT batch stays as-is.
 */
const IN_CHUNK = 100
/** Leave headroom under route `maxDuration` (120s) for abandon + finish. */
export const PURGE_TIME_BUDGET_MS = 95_000
/** Reserve wall time for footprint queries so a late exact count cannot fail the run. */
const FOOTPRINT_RESERVE_MS = 8_000
const LATEST_JOB_LOOKUP_CHUNK = 25

export interface CronRunLogsPurgeResult {
  purged_noise: number
  purged_expired: number
  /** Null only when `remaining_skipped` — exact count deferred to the next run. */
  remaining: number | null
  oldest_started_at: string | null
  stopped_early?: boolean
  stop_reason?: 'time_budget'
  /** Exact row count skipped because the time budget was nearly exhausted. */
  remaining_skipped?: boolean
}

export type ScanCursor = {
  startedAt: string
  id: string
}

interface PurgeOptions {
  now?: Date
  batchSize?: number
  timeBudgetMs?: number
  deadlineMs?: number
}

type ScanRow = {
  id: string
  job_name: string
  started_at: string
  processed: number | null
  completed_count: number | null
  failed_count: number | null
  status: string
  summary: unknown
  error_message: string | null
}

function msDays(days: number): number {
  return days * 24 * 60 * 60 * 1000
}

function isEmptyCounts(row: Pick<ScanRow, 'processed' | 'completed_count' | 'failed_count'>): boolean {
  return (row.processed ?? 0) === 0 && (row.completed_count ?? 0) === 0 && (row.failed_count ?? 0) === 0
}

function pastDeadline(deadlineMs: number): boolean {
  return Date.now() >= deadlineMs
}

function registryJobNames(): string[] {
  return [...new Set(CRON_REGISTRY.map((e) => e.jobName))]
}

async function deleteByIds(supabase: SupabaseClient, ids: readonly string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK)
    const { error } = await supabase.from('cron_run_logs').delete().in('id', part)
    if (error) throw new Error(error.message)
  }
}

async function fetchLatestStartedAtForJob(
  supabase: SupabaseClient,
  jobName: string,
): Promise<string | undefined> {
  const { data, error } = await supabase
    .from('cron_run_logs')
    .select('started_at')
    .eq('job_name', jobName)
    .order('started_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  return (data?.[0] as { started_at: string } | undefined)?.started_at
}

async function loadLatestStartedAtByJob(supabase: SupabaseClient): Promise<Map<string, string>> {
  const latest = new Map<string, string>()
  const names = registryJobNames()
  for (let i = 0; i < names.length; i += LATEST_JOB_LOOKUP_CHUNK) {
    const chunk = names.slice(i, i + LATEST_JOB_LOOKUP_CHUNK)
    await Promise.all(
      chunk.map(async (jobName) => {
        const startedAt = await fetchLatestStartedAtForJob(supabase, jobName)
        if (startedAt) latest.set(jobName, startedAt)
      }),
    )
  }
  return latest
}

async function ensureLatestForJobs(
  supabase: SupabaseClient,
  latestByJob: Map<string, string>,
  jobNames: Iterable<string>,
): Promise<void> {
  const missing = [...new Set(jobNames)].filter((name) => !latestByJob.has(name))
  if (missing.length === 0) return
  await Promise.all(
    missing.map(async (jobName) => {
      const startedAt = await fetchLatestStartedAtForJob(supabase, jobName)
      if (startedAt) latestByJob.set(jobName, startedAt)
    }),
  )
}

async function refreshLatestForJobs(
  supabase: SupabaseClient,
  latestByJob: Map<string, string>,
  jobNames: readonly string[],
): Promise<void> {
  await Promise.all(
    jobNames.map(async (jobName) => {
      const startedAt = await fetchLatestStartedAtForJob(supabase, jobName)
      if (startedAt) latestByJob.set(jobName, startedAt)
      else latestByJob.delete(jobName)
    }),
  )
}

function isNoiseCandidate(row: ScanRow, noiseBeforeIso: string): boolean {
  if (row.status !== 'completed') return false
  if (row.summary != null) return false
  if (row.error_message != null) return false
  if (!isEmptyCounts(row)) return false
  if (Date.parse(row.started_at) >= Date.parse(noiseBeforeIso)) return false
  return true
}

function idsEligibleNoise(
  rows: readonly ScanRow[],
  latestByJob: ReadonlyMap<string, string>,
  noiseBeforeIso: string,
): string[] {
  const out: string[] = []
  for (const row of rows) {
    if (!isNoiseCandidate(row, noiseBeforeIso)) continue
    const latest = latestByJob.get(row.job_name)
    if (!latest) continue
    if (Date.parse(row.started_at) < Date.parse(latest)) out.push(row.id)
  }
  return out
}

function jobsNeedingLatestRefresh(
  deletedRows: readonly ScanRow[],
  deletedIds: ReadonlySet<string>,
  latestByJob: ReadonlyMap<string, string>,
): string[] {
  const jobs = new Set<string>()
  for (const row of deletedRows) {
    if (!deletedIds.has(row.id)) continue
    const latest = latestByJob.get(row.job_name)
    if (!latest || Date.parse(row.started_at) >= Date.parse(latest)) jobs.add(row.job_name)
  }
  return [...jobs]
}

async function scanStartedAtBatch(
  supabase: SupabaseClient,
  beforeIso: string,
  batchSize: number,
  scanAfter?: ScanCursor,
): Promise<ScanRow[]> {
  let query = supabase
    .from('cron_run_logs')
    .select(
      'id, job_name, started_at, processed, completed_count, failed_count, status, summary, error_message',
    )
    .lt('started_at', beforeIso)
    .order('started_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(batchSize)

  if (scanAfter) {
    query = query.or(
      `started_at.gt.${scanAfter.startedAt},and(started_at.eq.${scanAfter.startedAt},id.gt.${scanAfter.id})`,
    )
  }

  const { data, error } = await query
  if (error) throw new Error(error.message)
  return (data ?? []) as ScanRow[]
}

interface NoiseBatchOutcome {
  deleted: number
  nextCursor: ScanCursor | null
}

async function purgeNoiseBatch(
  supabase: SupabaseClient,
  noiseBeforeIso: string,
  batchSize: number,
  latestByJob: Map<string, string>,
  scanAfter?: ScanCursor,
): Promise<NoiseBatchOutcome> {
  const rows = await scanStartedAtBatch(supabase, noiseBeforeIso, batchSize, scanAfter)
  if (rows.length === 0) return { deleted: 0, nextCursor: null }

  await ensureLatestForJobs(
    supabase,
    latestByJob,
    rows.map((r) => r.job_name),
  )
  const ids = idsEligibleNoise(rows, latestByJob, noiseBeforeIso)
  const last = rows[rows.length - 1]!
  const nextCursor: ScanCursor = { startedAt: last.started_at, id: last.id }

  if (ids.length === 0) {
    return { deleted: 0, nextCursor }
  }

  await deleteByIds(supabase, ids)
  const deletedSet = new Set(ids)
  const refreshJobs = jobsNeedingLatestRefresh(rows, deletedSet, latestByJob)
  if (refreshJobs.length > 0) {
    await refreshLatestForJobs(supabase, latestByJob, refreshJobs)
  }

  return { deleted: ids.length, nextCursor }
}

async function purgeExpiredBatch(
  supabase: SupabaseClient,
  expiredBeforeIso: string,
  batchSize: number,
): Promise<number> {
  const { data, error } = await supabase
    .from('cron_run_logs')
    .select('id')
    .lt('started_at', expiredBeforeIso)
    .order('started_at', { ascending: true })
    .limit(batchSize)

  if (error) throw new Error(error.message)
  const ids = (data ?? []).map((r) => (r as { id: string }).id)
  if (ids.length === 0) return 0

  await deleteByIds(supabase, ids)
  return ids.length
}

async function readTableFootprint(
  supabase: SupabaseClient,
  deadlineMs: number,
): Promise<{
  remaining: number | null
  oldest_started_at: string | null
  remaining_skipped: boolean
}> {
  const oldestRes = await supabase
    .from('cron_run_logs')
    .select('started_at')
    .order('started_at', { ascending: true })
    .limit(1)
  if (oldestRes.error) throw new Error(oldestRes.error.message)
  const oldestRow = (oldestRes.data ?? [])[0] as { started_at: string } | undefined

  if (pastDeadline(deadlineMs - FOOTPRINT_RESERVE_MS)) {
    return {
      remaining: null,
      oldest_started_at: oldestRow?.started_at ?? null,
      remaining_skipped: true,
    }
  }

  const countRes = await supabase.from('cron_run_logs').select('id', { count: 'exact', head: true })
  if (countRes.error) throw new Error(countRes.error.message)
  return {
    remaining: countRes.count ?? 0,
    oldest_started_at: oldestRow?.started_at ?? null,
    remaining_skipped: false,
  }
}

/**
 * Purge until work is done or `timeBudgetMs` elapses. Hitting the budget is success:
 * caller should surface `stopped_early` + `remaining`, not treat it as failure.
 */
export async function purgeCronRunLogsBatched(
  supabase: SupabaseClient,
  options: PurgeOptions = {},
): Promise<CronRunLogsPurgeResult> {
  const now = options.now ?? new Date()
  const batchSize = options.batchSize ?? PURGE_BATCH_SIZE
  const timeBudgetMs = options.timeBudgetMs ?? PURGE_TIME_BUDGET_MS
  const deadlineMs = options.deadlineMs ?? Date.now() + timeBudgetMs

  const noiseBeforeIso = new Date(now.getTime() - msDays(NOISE_RETENTION_DAYS)).toISOString()
  const expiredBeforeIso = new Date(now.getTime() - msDays(EXPIRED_RETENTION_DAYS)).toISOString()

  const latestByJob = await loadLatestStartedAtByJob(supabase)

  let purged_noise = 0
  let purged_expired = 0
  let stopped_early = false

  let noiseScanAfter: ScanCursor | undefined
  for (;;) {
    if (pastDeadline(deadlineMs)) {
      stopped_early = true
      break
    }
    const batch = await purgeNoiseBatch(
      supabase,
      noiseBeforeIso,
      batchSize,
      latestByJob,
      noiseScanAfter,
    )
    if (batch.nextCursor === null) break
    noiseScanAfter = batch.nextCursor
    purged_noise += batch.deleted
  }

  if (!stopped_early) {
    for (;;) {
      if (pastDeadline(deadlineMs)) {
        stopped_early = true
        break
      }
      const n = await purgeExpiredBatch(supabase, expiredBeforeIso, batchSize)
      purged_expired += n
      if (n === 0) break
    }
  }

  const footprint = await readTableFootprint(supabase, deadlineMs)
  return {
    purged_noise,
    purged_expired,
    remaining: footprint.remaining,
    oldest_started_at: footprint.oldest_started_at,
    ...(footprint.remaining_skipped ? { remaining_skipped: true } : {}),
    ...(stopped_early ? { stopped_early: true, stop_reason: 'time_budget' as const } : {}),
  }
}