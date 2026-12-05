/**
 * Is a YouTube go-public request backed by a real person's confirmed click on this film?
 *
 * The queued event is never trusted on its own: the job re-reads the film's Facebook promote record and requires
 * that this click's claim is there — same request id, same person, same claim time, same film — and that it was
 * not a week-card scheduled run (that claim reuses its request id as the schedule's attempt id; nobody clicked).
 * Platform-shared; nothing client-specific.
 */

import { readPromoteClickRecords, type PromoteClickRecord } from './store'
import type { GoPublicEventData } from './workflow'

/** A click's claim is `claimed` until the Facebook close-out marks it `consumed`; either still names the click. */
const CLICK_CLAIM_STATUSES = new Set(['claimed', 'consumed'])

export function isRecordedClick(records: PromoteClickRecord[], ev: GoPublicEventData): boolean {
  if (records.length !== 1) return false
  const { auth, scheduled } = records[0]
  if (!auth) return false
  return CLICK_CLAIM_STATUSES.has(String(auth['status']))
    && auth['request_id'] === ev.nonce
    && auth['work_order_id'] === ev.workOrderId
    && auth['authorized_by'] === ev.clickedBy
    && auth['claimed_at'] === ev.clickedAt
    && scheduled?.['attempt_id'] !== ev.nonce
}

export async function verifyRecordedClick(
  ev: GoPublicEventData,
  read: typeof readPromoteClickRecords = readPromoteClickRecords,
): Promise<boolean> {
  return isRecordedClick(await read(ev.clientId, ev.workOrderId), ev)
}
