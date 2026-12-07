/**
 * The YouTube side of a Facebook go-public on a factory Reel (the promote action calls in through `PromoteYouTube`).
 *
 * - A person confirmed and the Facebook side claimed this film's authorization → queue ONE YouTube go-public
 *   request. That event is the only source of YouTube's one-time grant: bound to this work order, carrying who
 *   clicked and when; its id is the click id, so the same click can never queue two runs.
 * - A scheduled go-public ran at its time and really turned the film public on Facebook:
 *   - its grant carries the week card's nod (PM 2026-12-07 「跟」: 「同意这一周」 also nods YouTube for the films it
 *     approved) → queue ONE YouTube go-public request for this run, labelled as a week-card run, bound to the person
 *     who clicked the week card; its id is the run id, so the same run can never queue two;
 *   - no nod → YouTube does not follow; one receipt says why.
 *
 * Never throws and never delays, changes or fails the Facebook side: every outcome is written into a YouTube
 * receipt instead. Only clients whose YouTube outlet is truly connected (outlet.ts) are touched; a client with no
 * channel bound is a silent no-op, one with a channel bound but no live authorization gets a "not sent" receipt.
 */

import { randomUUID } from 'node:crypto'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import type { PromoteClick, PromoteYouTube, ScheduledRun } from '@/lib/factory/publish/promote/types'
import { readYouTubeOutlet, type YouTubeOutlet } from './outlet'
import { insertReceipt, type ReceiptRow } from './store'
import { WEEK_CARD_BASIS, YOUTUBE_GO_PUBLIC_REQUESTED_EVENT, type GoPublicEventData } from './workflow'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type GoPublicTriggerResult = 'queued' | 'no_channel' | 'not_connected' | 'invalid' | 'queue_failed'
export type ScheduledSkipResult = 'recorded' | 'no_channel' | 'invalid' | 'failed'

export interface GoPublicTriggerDeps {
  outlet: (clientId: string) => Promise<YouTubeOutlet>
  send: typeof sendInngestEvent
  saveReceipt: (row: ReceiptRow) => Promise<void>
  log: (message: string) => void
}

/** The queue call gets less than the promote action's own wait, so a slow queue ends as a receipt, not a hang. */
export const QUEUE_SEND_TIMEOUT_MS = 2_500

const boundedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(QUEUE_SEND_TIMEOUT_MS) })

const productionDeps: GoPublicTriggerDeps = {
  outlet: (clientId) => readYouTubeOutlet(clientId),
  send: (event, options) => sendInngestEvent(event, { ...options, fetcher: options?.fetcher ?? boundedFetch }),
  saveReceipt: insertReceipt,
  log: (message) => console.error(`[youtube-go-public] ${message}`),
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200)

type NotSent = Pick<ReceiptRow, 'status' | 'reason' | 'channelId'> & Partial<ReceiptRow>

/** A "not sent" receipt for this film. Best effort: a failed write is logged, never thrown. */
async function notSent(deps: GoPublicTriggerDeps, clientId: string, workOrderId: string, r: NotSent): Promise<boolean> {
  try {
    await deps.saveReceipt({ requestId: randomUUID(), clientId, stage: 'public_step', noPublish: true, workOrderId, ...r })
    return true
  } catch (err) {
    deps.log(`receipt not written (${r.reason}) for work order ${workOrderId}: ${errText(err)}`)
    return false
  }
}

async function outletOrReceipt(deps: GoPublicTriggerDeps, clientId: string, workOrderId: string, extra: Partial<ReceiptRow>): Promise<YouTubeOutlet | null> {
  try {
    return await deps.outlet(clientId)
  } catch (err) {
    await notSent(deps, clientId, workOrderId, { status: 'failed', reason: 'queue_failed', channelId: 'unknown', ...extra, detail: { ...extra.detail, step: 'outlet_read', error: errText(err) } })
    return null
  }
}

export async function requestYouTubeGoPublic(click: GoPublicEventData, deps: GoPublicTriggerDeps = productionDeps): Promise<GoPublicTriggerResult> {
  if (!UUID.test(click.nonce) || !UUID.test(click.workOrderId) || !click.clickedBy || !Number.isFinite(Date.parse(click.clickedAt))) {
    deps.log(`malformed click for work order ${String(click.workOrderId).slice(0, 40)}; not queued`)
    return 'invalid'
  }
  const who = {
    authorizationNonce: click.nonce, authorizedBy: click.clickedBy,
    ...(click.weekCard ? { detail: { authorizationBasis: WEEK_CARD_BASIS, weekCardRunId: click.weekCard.cardRunId } } : {}),
  }
  const outlet = await outletOrReceipt(deps, click.clientId, click.workOrderId, who)
  if (!outlet) return 'queue_failed'
  if (!outlet.channelId) return 'no_channel'
  if (!outlet.connected) {
    await notSent(deps, click.clientId, click.workOrderId, { status: 'blocked', reason: 'outlet_not_connected', channelId: outlet.channelId, ...who })
    return 'not_connected'
  }
  try {
    await deps.send({ id: `youtube-go-public:${click.nonce}`, name: YOUTUBE_GO_PUBLIC_REQUESTED_EVENT, data: { ...click } })
    return 'queued'
  } catch (err) {
    await notSent(deps, click.clientId, click.workOrderId, { status: 'failed', reason: 'queue_failed', channelId: outlet.channelId, ...who, detail: { ...who.detail, step: 'queue', error: errText(err) } })
    return 'queue_failed'
  }
}

/** A scheduled go-public ran with nobody clicking: that is not this film's direct authorization, so YouTube stays put. */
export async function recordScheduledNoClick(run: PromoteClick, deps: GoPublicTriggerDeps = productionDeps): Promise<ScheduledSkipResult> {
  if (!UUID.test(run.workOrderId)) return 'invalid'
  const detail = { facebookRequestId: run.requestId, weekCardGrantedBy: run.by, ranAt: run.at }
  const outlet = await outletOrReceipt(deps, run.clientId, run.workOrderId, { detail })
  if (!outlet) return 'failed'
  if (!outlet.channelId) return 'no_channel'
  const ok = await notSent(deps, run.clientId, run.workOrderId, { status: 'blocked', reason: 'scheduled_no_click', channelId: outlet.channelId, detail })
  return ok ? 'recorded' : 'failed'
}

/** The Facebook side's claimed click -> the YouTube request it queues (the click id is the request's nonce). */
export function goPublicEventFromClick(click: PromoteClick): GoPublicEventData {
  return { clientId: click.clientId, nonce: click.requestId, workOrderId: click.workOrderId, clickedBy: click.by, clickedAt: click.at }
}

/**
 * A scheduled run under the week card's nod -> the YouTube request it queues. The run id is the nonce; "clicked by"
 * is the person who clicked the week card; "clicked at" is the run's claim time (the one-time grant is dated from it,
 * so it is still fresh when the job runs right after). The job re-checks all of it against the Facebook record.
 */
export function goPublicEventFromWeekCardRun(run: ScheduledRun & { weekCard: NonNullable<ScheduledRun['weekCard']> }): GoPublicEventData {
  return {
    clientId: run.clientId, nonce: run.requestId, workOrderId: run.workOrderId, clickedBy: run.weekCard.approvedBy, clickedAt: run.at,
    weekCard: { cardRunId: run.weekCard.weekCardRunId, approvedAt: run.weekCard.approvedAt },
  }
}

/** The production `PromoteYouTube` port (wired in promote/deps.ts). Both methods resolve, never reject. */
export function createPromoteYouTube(deps: GoPublicTriggerDeps = productionDeps): PromoteYouTube {
  return {
    personConfirmed: async (click) => {
      await requestYouTubeGoPublic(goPublicEventFromClick(click), deps)
    },
    scheduledRan: async (run) => {
      if (run.weekCard) await requestYouTubeGoPublic(goPublicEventFromWeekCardRun({ ...run, weekCard: run.weekCard }), deps)
      else await recordScheduledNoClick(run, deps)
    },
  }
}
