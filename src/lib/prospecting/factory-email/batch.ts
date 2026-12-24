/**
 * Batch size, send pace and the content fingerprint a confirmation is bound to.
 */

import { createHash } from 'node:crypto'
import { CONFIRM_TTL_MS } from './limits'

export {
  CONFIRM_TTL_MS, DEFAULT_BATCH_LIMIT, DEFAULT_INTERVAL_SECONDS, MAX_BATCH_LIMIT, MAX_INTERVAL_SECONDS,
  MIN_INTERVAL_SECONDS, ROLLING_DAY_CAP, clampBatchLimit, clampIntervalSeconds,
} from './limits'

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
