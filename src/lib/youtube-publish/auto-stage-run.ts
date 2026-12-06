/**
 * One morning round of the week-card auto-stage (auto-stage.ts has the rules). Dependencies are injected so the
 * round is tested with fakes; production wiring is in src/lib/inngest/functions/youtube-auto-stage.ts.
 *
 * log start -> per client: outlet, week-card films, copy state -> queue staging events (or not, on a dry run) -> log.
 * A client whose outlet or films cannot be read is recorded as unread and skipped; the others still run.
 * The only write of this round is its own run-log row; uploads happen in the staging job, one at a time.
 */

import { randomUUID } from 'node:crypto'
import { cronRunIdFromInngestRun, type CronRunFinishOpts } from '@/lib/cron/run-logger'
import type { YouTubeOutlet } from './outlet'
import {
  AUTO_STAGE_PER_RUN_CAP,
  copyStateOf,
  planClient,
  stagingEvent,
  type AutoStageFilm,
  type AutoStageSkip,
  type FilmCopyState,
  type ReceiptFact,
  type StagingEvent,
} from './auto-stage'
import { YOUTUBE_STAGING_REQUESTED_EVENT } from './workflow'

export interface AutoStageDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  /** Clients with the weekly social loop on. */
  listClients(): Promise<string[]>
  outlet(clientId: string): Promise<YouTubeOutlet>
  /** The upcoming week card's films dated inside that week; 'unread' when the list cannot be read. */
  weekFilms(clientId: string, now: Date): Promise<AutoStageFilm[] | 'unread'>
  receipts(clientId: string, workOrderIds: string[]): Promise<ReceiptFact[]>
  now(): Date
}

export interface AutoStageTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
  sendEvent(id: string, events: StagingEvent[]): Promise<unknown>
}

export interface AutoStageRequest {
  trigger: 'cron' | 'manual'
  /** Plan and record, queue nothing. */
  dryRun: boolean
  /** Off switch (YOUTUBE_AUTO_STAGE=off): record a disabled round, read and queue nothing. */
  enabled: boolean
}

export type ClientOutcome = 'queued' | 'nothing_to_do' | 'no_channel' | 'not_connected' | 'unread'

export interface AutoStageClientReceipt {
  client_id: string
  outcome: ClientOutcome
  films_on_card: number
  queued: Array<{ work_order_id: string; title: string }>
  skipped: Array<{ work_order_id: string; why: AutoStageSkip }>
  error?: string
}

export interface AutoStageReceipt {
  request_id: string
  round_started_at: string
  trigger: 'cron' | 'manual'
  dry_run: boolean
  enabled: boolean
  cap: number
  clients: AutoStageClientReceipt[]
  queued_total: number
  by_design: { private_upload_only: true; never_public: true; staging_job_checks_gates_and_documentary: true }
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200)

function receiptOf(clientId: string, outcome: ClientOutcome, rest: Partial<AutoStageClientReceipt> = {}): AutoStageClientReceipt {
  return { client_id: clientId, outcome, films_on_card: 0, queued: [], skipped: [], ...rest }
}

async function planOneClient(deps: AutoStageDeps, clientId: string, now: Date, budget: number): Promise<{ receipt: AutoStageClientReceipt; events: StagingEvent[] }> {
  try {
    const outlet = await deps.outlet(clientId)
    if (!outlet.channelId) return { receipt: receiptOf(clientId, 'no_channel'), events: [] }
    if (!outlet.connected) return { receipt: receiptOf(clientId, 'not_connected'), events: [] }
    const films = await deps.weekFilms(clientId, now)
    if (films === 'unread') return { receipt: receiptOf(clientId, 'unread', { error: 'week card films unreadable' }), events: [] }
    const facts = films.length > 0 ? await deps.receipts(clientId, films.map((f) => f.workOrderId)) : []
    const states = new Map<string, FilmCopyState>(
      films.map((f) => [f.workOrderId, copyStateOf(facts.filter((r) => r.workOrderId === f.workOrderId))]),
    )
    const plan = planClient(clientId, films, states, budget)
    const events = plan.queue.map((f) => stagingEvent(YOUTUBE_STAGING_REQUESTED_EVENT, clientId, f.workOrderId, randomUUID(), now))
    return {
      receipt: receiptOf(clientId, plan.queue.length > 0 ? 'queued' : 'nothing_to_do', {
        films_on_card: films.length,
        queued: plan.queue.map((f) => ({ work_order_id: f.workOrderId, title: f.title })),
        skipped: plan.skipped.map((s) => ({ work_order_id: s.workOrderId, why: s.why })),
      }),
      events,
    }
  } catch (err) {
    return { receipt: receiptOf(clientId, 'unread', { error: errText(err) }), events: [] }
  }
}

/** Read and plan every client. Pure data out (serialisable for Inngest step memo). */
export async function planRound(deps: AutoStageDeps, roundStartedAt: string): Promise<{ clients: AutoStageClientReceipt[]; events: StagingEvent[] }> {
  const now = new Date(roundStartedAt)
  const clients: AutoStageClientReceipt[] = []
  const events: StagingEvent[] = []
  for (const clientId of await deps.listClients()) {
    const one = await planOneClient(deps, clientId, now, AUTO_STAGE_PER_RUN_CAP - events.length)
    clients.push(one.receipt)
    events.push(...one.events)
  }
  return { clients, events }
}

export function finishOptsFor(receipt: AutoStageReceipt): CronRunFinishOpts {
  const unread = receipt.clients.filter((c) => c.outcome === 'unread')
  const opts: CronRunFinishOpts = {
    processed: receipt.clients.length,
    completed: receipt.clients.length - unread.length,
    failed: unread.length,
    summary: { ...receipt },
  }
  if (unread.length > 0) opts.error = unread.map((c) => `${c.client_id}: ${c.error ?? 'unread'}`).join('；').slice(0, 500)
  return opts
}

export async function runAutoStageRound(tools: AutoStageTools, deps: AutoStageDeps, runId: string, request: AutoStageRequest): Promise<AutoStageReceipt> {
  const started = await tools.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    const now = deps.now()
    return { runLogId, startedAtMs: now.getTime(), roundStartedAt: now.toISOString() }
  })
  const planned = request.enabled
    ? await tools.run('plan', () => planRound(deps, started.roundStartedAt))
    : { clients: [], events: [] }
  if (!request.dryRun && planned.events.length > 0) await tools.sendEvent('queue-private-uploads', planned.events)

  const receipt: AutoStageReceipt = {
    request_id: started.runLogId,
    round_started_at: started.roundStartedAt,
    trigger: request.trigger,
    dry_run: request.dryRun,
    enabled: request.enabled,
    cap: AUTO_STAGE_PER_RUN_CAP,
    clients: planned.clients,
    queued_total: request.dryRun ? 0 : planned.events.length,
    by_design: { private_upload_only: true, never_public: true, staging_job_checks_gates_and_documentary: true },
  }
  await tools.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOptsFor(receipt))
    return null
  })
  return receipt
}
