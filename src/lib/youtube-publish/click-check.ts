/**
 * Is a YouTube go-public request backed by a real authorization for this film?
 *
 * The queued event is never trusted on its own: the job re-reads the film's Facebook promote record.
 * - A person's click (no `weekCard` on the event): this click's claim must be there — same request id, same person,
 *   same claim time, same film, authorized at the moment of the claim — and it must not be a scheduled run (that
 *   claim reuses its request id as the schedule's attempt id and is dated at the week-card grant, not at a click).
 * - A week-card scheduled run (`weekCard` on the event, PM 2026-12-07 「跟」): that run's claim must be there — same
 *   run id on both the claim and the schedule's attempt, same film, claimed at the event's time — and the schedule
 *   must carry the week card's nod for YouTube from that same week card run, clicked by that same person at that
 *   same time. A schedule without the nod (or from another card) never passes.
 * Platform-shared; nothing client-specific.
 */

import { PROMOTE_AUTH_KEY, readPromoteClickRecords, SCHEDULED_GO_PUBLIC_KEY, type PromoteClickRecord } from './store'
import type { GoPublicEventData } from './workflow'

/** A click's claim is `claimed` until the Facebook close-out marks it `consumed`; either still names the click. */
const CLICK_CLAIM_STATUSES = new Set(['claimed', 'consumed'])

const objOrNull = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** The same two fields readPromoteClickRecords selects, taken from a whole promote-record payload. */
export function clickRecordFromPayload(payload: Record<string, unknown>): PromoteClickRecord {
  return { auth: objOrNull(payload[PROMOTE_AUTH_KEY]), scheduled: objOrNull(payload[SCHEDULED_GO_PUBLIC_KEY]) }
}

export function isRecordedClick(records: PromoteClickRecord[], ev: GoPublicEventData): boolean {
  if (records.length !== 1) return false
  if (ev.weekCard) return isRecordedWeekCardRun(records[0], ev, ev.weekCard)
  const { auth, scheduled } = records[0]
  if (!auth) return false
  return CLICK_CLAIM_STATUSES.has(String(auth['status']))
    && auth['request_id'] === ev.nonce
    && auth['work_order_id'] === ev.workOrderId
    && auth['authorized_by'] === ev.clickedBy
    && auth['claimed_at'] === ev.clickedAt
    && auth['authorized_at'] === ev.clickedAt
    && scheduled?.['attempt_id'] !== ev.nonce
}

function isRecordedWeekCardRun(record: PromoteClickRecord, ev: GoPublicEventData, card: { cardRunId: string; approvedAt: string }): boolean {
  const { auth, scheduled } = record
  if (!auth || !scheduled) return false
  const nod = objOrNull(scheduled['youtube_follows'])
  return CLICK_CLAIM_STATUSES.has(String(auth['status']))
    && auth['request_id'] === ev.nonce
    && auth['work_order_id'] === ev.workOrderId
    && auth['authorized_by'] === ev.clickedBy
    && auth['authorized_at'] === card.approvedAt
    && auth['claimed_at'] === ev.clickedAt
    && CLICK_CLAIM_STATUSES.has(String(scheduled['status']))
    && scheduled['attempt_id'] === ev.nonce
    && scheduled['work_order_id'] === ev.workOrderId
    && scheduled['authorized_by'] === ev.clickedBy
    && scheduled['authorized_at'] === card.approvedAt
    && typeof nod?.['week_card_run_id'] === 'string'
    && nod['week_card_run_id'] === card.cardRunId
}

export async function verifyRecordedClick(
  ev: GoPublicEventData,
  read: typeof readPromoteClickRecords = readPromoteClickRecords,
): Promise<boolean> {
  return isRecordedClick(await read(ev.clientId, ev.workOrderId), ev)
}
