/**
 * Batch size, send pace and the content fingerprint a confirmation is bound to.
 */

import { createHash } from 'node:crypto'

export const DEFAULT_BATCH_LIMIT = 40
export const MAX_BATCH_LIMIT = 60
export const DEFAULT_INTERVAL_SECONDS = 90
export const MIN_INTERVAL_SECONDS = 30
export const MAX_INTERVAL_SECONDS = 3600
/** A preview must be confirmed within this window, like an urgent confirmation card. */
export const CONFIRM_TTL_MS = 30 * 60 * 1000
/** Across all batches: letters attempted in any rolling 24 hours never exceed one full batch. */
export const ROLLING_DAY_CAP = MAX_BATCH_LIMIT

function toInt(raw: unknown): number | null {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN
  return Number.isInteger(n) ? n : null
}

/** Anything unreadable or below 1 falls back to the default; anything above the ceiling is cut to it. */
export function clampBatchLimit(raw: unknown): number {
  const n = toInt(raw)
  if (n === null || n < 1) return DEFAULT_BATCH_LIMIT
  return Math.min(n, MAX_BATCH_LIMIT)
}

/** The pace can be slowed, never sped up past the floor. */
export function clampIntervalSeconds(raw: unknown): number {
  const n = toInt(raw)
  if (n === null) return DEFAULT_INTERVAL_SECONDS
  return Math.min(Math.max(n, MIN_INTERVAL_SECONDS), MAX_INTERVAL_SECONDS)
}

export interface FingerprintItem {
  email: string
  bodySha256: string
}

/**
 * Who gets which exact letter, in which order, under which limits. Any change — one mailbox,
 * one character of one letter, the limit or the pace — makes a different fingerprint, so an
 * earlier confirmation no longer matches.
 */
export function batchFingerprint(input: {
  templateVersion: string
  batchLimit: number
  minIntervalSeconds: number
  items: readonly FingerprintItem[]
}): string {
  const lines = [
    'factory-email-batch-v1',
    input.templateVersion,
    String(input.batchLimit),
    String(input.minIntervalSeconds),
    ...input.items.map((item) => `${item.email}\t${item.bodySha256}`),
  ]
  return createHash('sha256').update(lines.join('\n')).digest('hex')
}

export function isConfirmWindowOver(createdAtIso: string, now: Date): boolean {
  const created = Date.parse(createdAtIso)
  if (!Number.isFinite(created)) return true
  return now.getTime() - created >= CONFIRM_TTL_MS
}
