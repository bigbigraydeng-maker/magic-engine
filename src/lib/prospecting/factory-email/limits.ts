/**
 * Batch size and send pace. No Node-only imports: the browser page uses these too.
 */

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
