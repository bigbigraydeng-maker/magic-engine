// Automatic retry for material-only orders whose three checks did not pass.
// The checks (picture, official-site facts, music) already run on their own once a render
// finishes; before this file a failed run was never repeated, so a fixed platform gap
// (for example a music clearance record) left the order stuck until a person clicked.
// This retries the cheap deterministic part only: the picture verdict (the paid model call)
// is read from the order, never re-run. It approves nothing itself: a pass goes through the
// same path as a first-run pass (archive, upload to the ad account, pool entry).

import type { UploadState } from '@/lib/ads-strategy/video-upload'
import { isAssetOnly } from './deliverable'
import { runAssetDualReview, type DualReviewIo, type DualReviewReceipt } from './asset-dual-review-run'

export const RETRY_AFTER_MS = 6 * 60 * 60 * 1000
// A render that the picture check passed but whose dual review never started (the event was lost).
export const NEVER_RUN_AFTER_MS = 30 * 60 * 1000
export const RETRY_LIMIT = 4
export const MAX_PER_RUN = 10
export const UNREADABLE = '读不到'

export interface StuckRow {
  id: string
  client_id: string
  brief: unknown
  review_ref: unknown
  output?: unknown
}

export type RetryDecision = 'retry' | 'wait' | 'exhausted' | 'skip'

export interface RetryStore {
  list(): Promise<{ ok: true; rows: StuckRow[] } | { ok: false; reason: string }>
  /**
   * `waiting` = an upload card from before 2026-12-21 was left open; `busy` = an upload is in progress
   * or the ledger could not be read.
   */
  uploadState(id: string): Promise<UploadState>
  /** Count the attempt before it runs, so a crash in the run can never loop forever. */
  bump(id: string, count: number, at: string): Promise<'ok' | 'conflict' | 'error'>
}

export interface RetrySummary {
  ok: boolean
  dryRun: boolean
  scanned: number
  planned: number
  retried: number
  passed: number
  stillFailing: number
  waiting: number
  uploading: number
  exhausted: string[]
  failed: number
  reason?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function retryCount(reviewRef: unknown): number {
  if (!isRecord(reviewRef) || !isRecord(reviewRef.dual_review_retry)) return 0
  const count = reviewRef.dual_review_retry.count
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : 0
}

/** Picture check passed and old enough, but the dual review never recorded anything. */
function decideNeverRun(row: StuckRow, nowMs: number): RetryDecision {
  const check = isRecord(row.output) && isRecord(row.output.maliang_check) ? row.output.maliang_check : null
  if (!check || check.status !== 'pass') return 'skip'
  if (retryCount(row.review_ref) >= RETRY_LIMIT) return 'exhausted'
  const at = typeof check.checked_at === 'string' ? Date.parse(check.checked_at) : NaN
  if (!Number.isFinite(at)) return 'retry'
  return nowMs - at >= NEVER_RUN_AFTER_MS ? 'retry' : 'wait'
}

export function decideRetry(row: StuckRow, nowMs: number): RetryDecision {
  if (!isAssetOnly(row.brief)) return 'skip'
  const ref = row.review_ref
  if (!isRecord(ref) || !isRecord(ref.dual_review)) return decideNeverRun(row, nowMs)
  if (ref.dual_review.passed !== false) return 'skip'
  if (retryCount(ref) >= RETRY_LIMIT) return 'exhausted'
  const checked = typeof ref.dual_review.checked_at === 'string' ? Date.parse(ref.dual_review.checked_at) : NaN
  if (!Number.isFinite(checked)) return 'retry'
  return nowMs - checked >= RETRY_AFTER_MS ? 'retry' : 'wait'
}

function passedReceipt(receipt: DualReviewReceipt): boolean {
  return receipt.passed && receipt.status === 'pooled'
}

export async function runAssetDualReviewRetry(
  store: RetryStore,
  io: DualReviewIo,
  options: { dryRun: boolean; nowMs: number; maxPerRun?: number },
): Promise<RetrySummary> {
  const listed = await store.list()
  const summary: RetrySummary = {
    ok: true, dryRun: options.dryRun, scanned: 0, planned: 0, retried: 0, passed: 0,
    stillFailing: 0, waiting: 0, uploading: 0, exhausted: [], failed: 0,
  }
  if (!listed.ok) return { ...summary, ok: false, reason: listed.reason || UNREADABLE }
  summary.scanned = listed.rows.length
  const limit = options.maxPerRun ?? MAX_PER_RUN
  const todo: StuckRow[] = []
  for (const row of listed.rows) {
    const decision = decideRetry(row, options.nowMs)
    if (decision === 'wait') {
      summary.waiting += 1
    } else if (decision === 'retry' || decision === 'exhausted') {
      const state = await store.uploadState(row.id)
      // An order parked behind an old card used its tries while it could not move; it gets one more round.
      const parked = state === 'waiting' && retryCount(row.review_ref) < RETRY_LIMIT * 2
      if (state === 'busy') summary.uploading += 1
      else if (decision === 'exhausted' && !parked) summary.exhausted.push(row.id.slice(0, 8))
      else if (todo.length < limit) todo.push(row)
    }
  }
  summary.planned = todo.length
  if (options.dryRun) return summary
  const at = new Date(options.nowMs).toISOString()
  for (const row of todo) {
    const bumped = await store.bump(row.id, retryCount(row.review_ref) + 1, at)
    if (bumped !== 'ok') {
      summary.failed += 1
      continue
    }
    summary.retried += 1
    try {
      const receipt = await runAssetDualReview(io, { workOrderId: row.id, clientId: row.client_id })
      if (passedReceipt(receipt)) summary.passed += 1
      else summary.stillFailing += 1
    } catch {
      summary.failed += 1
    }
  }
  return summary
}
