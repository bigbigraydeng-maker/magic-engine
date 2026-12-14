/**
 * CRM: countdown letters that have no text yet are drafted by the system (lib/messaging/letters/draft).
 * PM 2026-12-04「排期开发」: the letter is drafted by itself; a person still releases it.
 *
 * Daily at 06:40 Pacific/Auckland, and on the event `crm/letter.autodraft.requested` (optional `client_id`, for a
 * run on demand). For every client whose `leads_config.letter_autodraft.mode` is dry_run or live: planned letters
 * of the coming weeks with no registered text are written from letters a person already registered, checked, and
 * (live only) stored as version 1, SWITCHED OFF. This function sends nothing and releases nothing.
 *
 * Receipts: one cron-run row per run. summary.per_client lists every letter: template key, outcome, the references
 * it was written from, the model, the body length. Never a body, a name or an address. `no_publish: true`.
 *
 * Cost: at most `max_per_run` letters (default 6, limit 12) per client per run, so at most 2 × `max_per_run` model
 * calls: one letter is one call, or two when the first answer is malformed (one provider only, no fail-over). A letter that was written but not stored is
 * left alone for 7 days, so a draft that keeps failing is not paid for every morning. A client with nothing to
 * draft, or switched off, costs nothing. `retries: 0`: the job itself never repeats a call.
 *
 * After deploy, re-Sync the Inngest app so the new cron is registered.
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { supabaseAdmin } from '@/lib/supabase'
import {
  cronRunHandle,
  cronRunIdFromInngestRun,
  finishCronRunIfOpen,
  startCronRunWithId,
  type CronRunFinishOpts,
} from '@/lib/cron/run-logger'
import { createAutodraftDeps } from '@/lib/messaging/letters/draft/prod'
import { draftOne, planAutodraft, type AutodraftDeps, type ClientReceipt, type LetterOutcome } from '@/lib/messaging/letters/draft/run'

export const CRM_LETTER_AUTODRAFT_FUNCTION_ID = `${CLOUD_FN_PREFIX}crm-letter-autodraft`
/** A literal on purpose (the run-log registry test reads it). prod.ts reads its own receipts under the same name; a test keeps the two equal. */
export const CRM_LETTER_AUTODRAFT_JOB = 'crm-letter-autodraft'
/** Daily 06:40. The registry entry copies this without the TZ prefix. */
export const CRM_LETTER_AUTODRAFT_CRON = 'TZ=Pacific/Auckland 40 6 * * *'
export const CRM_LETTER_AUTODRAFT_EVENT = 'crm/letter.autodraft.requested'

export interface StepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
}

export interface LetterAutodraftRunDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  listClients(): Promise<string[]>
  client: AutodraftDeps
  now(): Date
}

/** One client: plan in one step, then each letter in its own step (a model call can take most of a minute). */
export async function runOneClient(step: StepTools, clientId: string, deps: LetterAutodraftRunDeps): Promise<ClientReceipt> {
  const plan = await step.run(`plan-${clientId}`, () => planAutodraft(clientId, deps.client))
  const receipt = plan.receipt
  for (const item of plan.toWrite) {
    receipt.letters.push(await step.run(`draft-${clientId}-${item.target.templateKey}`, () => draftOne(clientId, receipt.mode, item, deps.client)))
  }
  return receipt
}

/** Outcomes that mean a person has to do something (write the letter, or look at why the draft was refused). */
const NEEDS_PERSON: readonly LetterOutcome[] = ['no_reference', 'check_failed', 'save_refused', 'model_failed', 'recently_tried']

export function finishOpts(results: readonly ClientReceipt[]): CronRunFinishOpts {
  const count = (o: LetterOutcome) => results.reduce((n, r) => n + r.letters.filter((l) => l.outcome === o).length, 0)
  const errors = results.filter((r) => r.error !== null).map((r) => `${r.clientId}: ${r.error}`)
  const failed = count('check_failed') + count('save_refused') + count('model_failed') + errors.length
  const opts: CronRunFinishOpts = {
    processed: results.reduce((n, r) => n + r.letters.length, 0),
    completed: count('drafted') + count('would_draft') + count('already_registered'),
    failed,
    summary: {
      no_publish: true,
      clients: results.length,
      drafted: count('drafted'),
      would_draft: count('would_draft'),
      no_reference: count('no_reference'),
      check_failed: count('check_failed'),
      save_refused: count('save_refused'),
      model_failed: count('model_failed'),
      already_registered: count('already_registered'),
      recently_tried: count('recently_tried'),
      not_tried: count('not_tried'),
      needs_person: NEEDS_PERSON.reduce((n, o) => n + count(o), 0),
      per_client: results,
    },
  }
  if (errors.length > 0) opts.error = errors.join('; ').slice(0, 500)
  return opts
}

export async function runLetterAutodraft(step: StepTools, deps: LetterAutodraftRunDeps, runId: string, onlyClientId: string | null): Promise<{ clients: number; drafted: number }> {
  const started = await step.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    return { runLogId, startedAtMs: deps.now().getTime() }
  })
  const listed = await step.run('list-clients', () => deps.listClients())
  // An on-demand run may narrow to one client; it can never widen past the clients that are switched on.
  const clientIds = onlyClientId === null ? listed : listed.filter((id) => id === onlyClientId)
  const results: ClientReceipt[] = []
  for (const clientId of clientIds) results.push(await runOneClient(step, clientId, deps))
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOpts(results))
    return null
  })
  return { clients: results.length, drafted: results.reduce((n, r) => n + r.letters.filter((l) => l.outcome === 'drafted').length, 0) }
}

/** Clients whose auto-draft is dry_run or live (exact lower-case spelling; anything else is off). */
export async function listLetterAutodraftClients(): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('id')
    .in('leads_config->letter_autodraft->>mode', ['dry_run', 'live'])
  if (error) throw new Error(`clients: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}

export function createProdRunDeps(): LetterAutodraftRunDeps {
  return {
    startRun: (id) => startCronRunWithId(CRM_LETTER_AUTODRAFT_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(CRM_LETTER_AUTODRAFT_JOB, id, startedAtMs).finish(opts),
    listClients: listLetterAutodraftClients,
    client: createAutodraftDeps(),
    now: () => new Date(),
  }
}

export async function handleLetterAutodraftFailure(
  input: { runId: string | null; message: string; failedAt: Date },
  closeRun: typeof finishCronRunIfOpen = finishCronRunIfOpen,
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  if (!input.runId) {
    console.error('[crm-letter-autodraft] onFailure without run_id', input.message)
    return 'no_run_id'
  }
  return closeRun(
    CRM_LETTER_AUTODRAFT_JOB,
    cronRunIdFromInngestRun(input.runId),
    { processed: 0, completed: 0, failed: 1, error: `failed: ${input.message}` },
    input.failedAt,
  )
}

/** `client_id` of an on-demand event; a cron tick or anything unreadable → null (every switched-on client). */
export function onlyClientOf(event: { name?: string; data?: unknown }): string | null {
  if (event.name !== CRM_LETTER_AUTODRAFT_EVENT) return null
  const data = typeof event.data === 'object' && event.data !== null ? (event.data as Record<string, unknown>) : {}
  return typeof data.client_id === 'string' && data.client_id.trim() !== '' ? data.client_id.trim() : null
}

export const crmLetterAutodraft = inngest.createFunction(
  {
    id: CRM_LETTER_AUTODRAFT_FUNCTION_ID,
    name: 'CRM: draft the countdown letters that have no text yet (stored switched off)',
    concurrency: { limit: 1 },
    retries: 0,
    onFailure: async ({ event, error }) => {
      const failedAt = 'ts' in event && typeof event.ts === 'number' ? new Date(event.ts) : new Date()
      await handleLetterAutodraftFailure({
        runId: typeof event.data.run_id === 'string' ? event.data.run_id : null,
        message: error?.message || 'unknown error',
        failedAt,
      })
    },
  },
  [{ cron: CRM_LETTER_AUTODRAFT_CRON }, { event: CRM_LETTER_AUTODRAFT_EVENT }],
  async ({ event, step, runId }) =>
    runLetterAutodraft(
      // Every step result here is plain JSON, so Jsonify<T> has the same shape as T.
      { run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
      createProdRunDeps(),
      runId,
      onlyClientOf(event),
    ),
)
