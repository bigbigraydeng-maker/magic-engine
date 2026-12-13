/**
 * CRM: the "交给 AI 跟进" list sent by the system (lib/crm/ai-takeover/auto-send.ts). PM 2026-12-08 「自动发」.
 *
 * Hourly at :20. For every client whose `leads_config.auto_catalogue.mode` is dry_run or live, and only between
 * 08:00 and 20:00 in the client's own time zone, load today's list and send the ready rows of the switched-on rules
 * through the same per-guest action as the page's button (every send gate runs again). dry_run sends nothing.
 *
 * Receipts: one cron-run row per run (summary: per client, per guest: rule, request id, outcome, refusal reason);
 * each send also writes the send layer's own receipt (crm_email_send_receipts, actor `system:auto-catalogue`).
 *
 * `retries: 0` and `concurrency: 1`: a send is never retried by Inngest (the request id would replay it as a
 * duplicate anyway), and two runs never overlap. Each client is its own step.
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
import { loadClientTimeZone } from '@/lib/crm/email-templates/time-zone'
import { sendCatalogueEmail } from '@/lib/crm/catalogue-line/send-catalogue'
import { createCatalogueDeps } from '@/lib/crm/catalogue-line/prod'
import { sendCatalogueAndTakeOver, sendCatalogueKeepWithStaff } from '@/lib/crm/ai-takeover/actions'
import { createTakeoverStore } from '@/lib/crm/ai-takeover/prod'
import { pickupConfigFor } from '@/lib/crm/ai-takeover/auto-send-config'
import {
  AUTO_CATALOGUE_ACTOR,
  notTried,
  planAutoCatalogue,
  sendOneAuto,
  stopReason,
  type AutoClientReceipt,
  type AutoPlan,
  type AutoSendDeps,
} from '@/lib/crm/ai-takeover/auto-send'
import { loadAutoCatalogueConfig, loadCatalogue, loadPickupListProd } from '@/lib/crm/ai-takeover/pickup-list-prod'

export const CRM_AUTO_CATALOGUE_FUNCTION_ID = `${CLOUD_FN_PREFIX}crm-auto-catalogue`
export const CRM_AUTO_CATALOGUE_JOB = 'crm-auto-catalogue'
/** Hourly at :20. The registry entry copies this without the TZ prefix. */
export const CRM_AUTO_CATALOGUE_CRON = 'TZ=Pacific/Auckland 20 * * * *'
/** Local sending hours, in the client's own time zone: [from, to). */
export const SENDING_HOURS = { from: 8, to: 20 } as const

export interface StepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
}

export interface AutoCatalogueRunDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  listClients(): Promise<string[]>
  timeZone(clientId: string): Promise<string>
  client: AutoSendDeps
  now(): Date
}

/** The hour (0–23) in a time zone. Pure. */
export function hourInZone(now: Date, zone: string): number {
  const h = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', hourCycle: 'h23' }).format(now)
  return Number.parseInt(h, 10)
}

export function withinSendingHours(now: Date, zone: string): boolean {
  const h = hourInZone(now, zone)
  return h >= SENDING_HOURS.from && h < SENDING_HOURS.to
}

function outsideHours(clientId: string): AutoClientReceipt {
  return { clientId, mode: 'off', listed: {}, chosen: 0, guests: [], stoppedBy: 'outside_sending_hours', error: null }
}

/** Plan one client: outside sending hours or an unreadable time zone sends nothing. */
export async function planOneClient(clientId: string, deps: AutoCatalogueRunDeps): Promise<AutoPlan> {
  try {
    if (!withinSendingHours(deps.now(), await deps.timeZone(clientId))) return { receipt: outsideHours(clientId), toSend: [] }
  } catch (err) {
    return { receipt: { ...outsideHours(clientId), stoppedBy: null, error: err instanceof Error ? err.message.slice(0, 300) : 'UNKNOWN_ERROR' }, toSend: [] }
  }
  return planAutoCatalogue(clientId, deps.client)
}

/**
 * One client: plan in one step, then each send in its own step. One send takes ~20 s; thirty in a single step ran
 * past the 100 s the web front allows a step request (HTTP 524 on 2026-12-09, 18 sends in), so they are split.
 * A step's result is kept by the runner, so a send is never repeated by a later step of the same run.
 */
export async function runOneClient(step: StepTools, clientId: string, deps: AutoCatalogueRunDeps): Promise<AutoClientReceipt> {
  const plan = await step.run(`plan-${clientId}`, () => planOneClient(clientId, deps))
  const receipt = plan.receipt
  for (let i = 0; i < plan.toSend.length; i++) {
    const row = plan.toSend[i]
    const g = await step.run(`send-${clientId}-${row.contactId}`, () => sendOneAuto(clientId, row, deps.client))
    receipt.guests.push(g)
    const stop = stopReason(g)
    if (stop !== null) {
      receipt.stoppedBy = stop
      receipt.guests.push(...notTried(clientId, plan.toSend.slice(i + 1)))
      break
    }
  }
  return receipt
}

export function finishOpts(results: readonly AutoClientReceipt[]): CronRunFinishOpts {
  const count = (o: string) => results.reduce((n, r) => n + r.guests.filter((g) => g.outcome === o).length, 0)
  const errors = results.filter((r) => r.error !== null).map((r) => `${r.clientId}: ${r.error}`)
  const processed = results.reduce((n, r) => n + r.guests.length, 0)
  const opts: CronRunFinishOpts = {
    processed,
    completed: count('sent') + count('duplicate') + count('would'),
    failed: count('unknown') + count('half') + errors.length,
    summary: {
      clients: results.length,
      sent: count('sent'),
      duplicate: count('duplicate'),
      would: count('would'),
      refused: count('refused'),
      unknown: count('unknown'),
      half: count('half'),
      not_tried: count('not_tried'),
      per_client: results,
    },
  }
  if (errors.length > 0) opts.error = errors.join('; ').slice(0, 500)
  return opts
}

export async function runAutoCatalogue(step: StepTools, deps: AutoCatalogueRunDeps, runId: string): Promise<{ clients: number; sent: number }> {
  const started = await step.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    return { runLogId, startedAtMs: deps.now().getTime() }
  })
  const clientIds = await step.run('list-clients', () => deps.listClients())
  const results: AutoClientReceipt[] = []
  for (const clientId of clientIds) results.push(await runOneClient(step, clientId, deps))
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOpts(results))
    return null
  })
  return { clients: results.length, sent: results.reduce((n, r) => n + r.guests.filter((g) => g.outcome === 'sent').length, 0) }
}

/** Clients whose unattended send is dry_run or live. */
export async function listAutoCatalogueClients(): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('id')
    .in('leads_config->auto_catalogue->>mode', ['dry_run', 'live'])
  if (error) throw new Error(`clients: ${error.message}`)
  return ((data ?? []) as Array<{ id: string }>).map((r) => r.id)
}

export function createProdClientDeps(): AutoSendDeps {
  return {
    loadConfig: (clientId) => loadAutoCatalogueConfig(clientId),
    async loadList(clientId, cfg) {
      const [catalogue, timeZone] = await Promise.all([loadCatalogue(clientId), loadClientTimeZone(supabaseAdmin, clientId)])
      const pickup = pickupConfigFor(cfg)
      return loadPickupListProd({
        clientId, timeZone, catalogue, dailyMax: cfg.dailyMax, withNames: false, sameDayAfterCall: true,
        ...(cfg.since === null ? {} : { triggeredSince: cfg.since }),
        ...(pickup === undefined ? {} : { cfg: pickup }),
      })
    },
    send: ({ clientId, row, requestId }) => {
      const run = row.keepWithStaff ? sendCatalogueKeepWithStaff : sendCatalogueAndTakeOver
      return run(
        { clientId, contactId: row.contactId, actorEmail: AUTO_CATALOGUE_ACTOR, requestId, expectedRecipient: row.recipient ?? '' },
        { sendCatalogue: (a) => sendCatalogueEmail(a, createCatalogueDeps(clientId)), store: createTakeoverStore() },
      )
    },
  }
}

export function createProdRunDeps(): AutoCatalogueRunDeps {
  return {
    startRun: (id) => startCronRunWithId(CRM_AUTO_CATALOGUE_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(CRM_AUTO_CATALOGUE_JOB, id, startedAtMs).finish(opts),
    listClients: listAutoCatalogueClients,
    timeZone: (clientId) => loadClientTimeZone(supabaseAdmin, clientId),
    client: createProdClientDeps(),
    now: () => new Date(),
  }
}

export async function handleAutoCatalogueFailure(
  input: { runId: string | null; message: string; failedAt: Date },
  closeRun: typeof finishCronRunIfOpen = finishCronRunIfOpen,
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  if (!input.runId) {
    console.error('[crm-auto-catalogue] onFailure without run_id', input.message)
    return 'no_run_id'
  }
  return closeRun(
    CRM_AUTO_CATALOGUE_JOB,
    cronRunIdFromInngestRun(input.runId),
    { processed: 0, completed: 0, failed: 1, error: `failed: ${input.message}` },
    input.failedAt,
  )
}

export const crmAutoCatalogue = inngest.createFunction(
  {
    id: CRM_AUTO_CATALOGUE_FUNCTION_ID,
    name: 'CRM: send the 交给 AI 跟进 list by itself (catalogue)',
    concurrency: { limit: 1 },
    retries: 0,
    onFailure: async ({ event, error }) => {
      const failedAt = 'ts' in event && typeof event.ts === 'number' ? new Date(event.ts) : new Date()
      await handleAutoCatalogueFailure({
        runId: typeof event.data.run_id === 'string' ? event.data.run_id : null,
        message: error?.message || 'unknown error',
        failedAt,
      })
    },
  },
  { cron: CRM_AUTO_CATALOGUE_CRON },
  async ({ step, runId }) =>
    runAutoCatalogue(
      // Every step result here is plain JSON, so Jsonify<T> has the same shape as T.
      { run: <T>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
      createProdRunDeps(),
      runId,
    ),
)
