/**
 * Reel 定时发布编排。每 30 分钟醒一次：总开关 WEEKLY_PACK_REEL_SCHEDULED_PUBLIC 不是 'true' 就只写一行 disabled 回执；
 * 到了客户的发布时点（默认新西兰 18:00，客户配置 weekly_pack.publish_hour 可改）才处理当天已授权的 Reel；
 * 每条一个步骤、不重试；手动事件可带 dry_run 演练（只核不发）；新增函数部署后必须去 Inngest 后台 Sync 一次。
 * 2026-12-11：客户开了 Reel 常设授权（publishing_calendar_config.reel_auto_authorize）时，每次醒来先替当天和
 * 明天的 Reel 过一遍原有的闸、写上跟周卡一样的「到点公开」授权（standing-reel-grant.ts），再照旧处理当天的。
 * 2026-12-13：客户可在同一处把「有脸没同意记录就拦」关掉（face_check）；授权时读一次、公开前再读一次，读不到当成照拦。
 */
import type { GetStepTools } from 'inngest'
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { supabaseAdmin } from '@/lib/supabase'
import { cronRunHandle, startCronRunId } from '@/lib/cron/run-logger'
import { listWeeklyLoopClients } from '@/lib/social/weekly-loop/run-deps'
import { DEFAULT_PUBLISH_HOUR, publishHourOf } from '@/lib/factory/publish/promote/scheduled-grant'
import { runScheduledPromote, type ScheduledResult } from '@/lib/factory/publish/promote/scheduled-action'
import { createProductionPromoteDeps } from '@/lib/factory/publish/promote/deps'
import { isGlobalAdminEmail } from '@/lib/auth/whitelist'
import { nzToday } from '@/lib/factory/publish/promote/scheduled-grant'
import { armStandingReel, type StandingArmResult } from '@/lib/factory/publish/promote/scheduled-standing-authorize'
import {
  REEL_AUTO_AUTHORIZE_KILL_ENV, STANDING_ARM_DAYS_AHEAD, addDays, grantApprover, readFaceCheckWaiver, standingReelAllowed,
} from '@/lib/factory/publish/promote/standing-reel-grant'
import { ON_PLATFORM_ORDER_STATUSES } from '@/lib/factory/platform-draft-status'

export const REEL_SCHEDULED_FUNCTION_ID = `${CLOUD_FN_PREFIX}reel-scheduled-go-public`
/** Hourly at :02 (was every 30 min; 2026-11-16 Inngest quota). Reels go public from the client's publish hour (NZ), so :02 keeps them within minutes of it. */
export const REEL_SCHEDULED_CRON = 'TZ=Pacific/Auckland 2 * * * *'
export const REEL_SCHEDULED_EVENT = 'social/reel.scheduled_go_public.due'
export const REEL_SCHEDULED_JOB = 'reel-scheduled-go-public'
export { DEFAULT_PUBLISH_HOUR, publishHourOf }

export type ReelEnv = Readonly<Record<string, string | undefined>>

export function scheduledPublicEnabled(env: ReelEnv): boolean {
  return env.WEEKLY_PACK_REEL_SCHEDULED_PUBLIC === 'true'
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

const NZ_HOUR_FMT = new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', hour: '2-digit', hourCycle: 'h23' })
const NZ_DATE_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' })

/** NZ wall-clock hour for an instant (Intl, Pacific/Auckland, hourCycle h23). */
export function nzHour(now: Date): number {
  const parts = NZ_HOUR_FMT.formatToParts(now)
  const hour = parts.find((p) => p.type === 'hour')?.value ?? '0'
  return Number.parseInt(hour, 10)
}

function nzDate(now: Date): string {
  return NZ_DATE_FMT.format(now)
}

function errorMessage(e: unknown, max: number): string {
  const message = e instanceof Error ? e.message : String(e)
  return message.slice(0, max)
}

export interface ReelScheduledDeps {
  env: () => ReelEnv
  now: () => Date
  listClients: () => Promise<Array<{ id: string; config: unknown }>>
  /** Work order ids whose traffic row holds a grant with status armed or claimed and publish_on <= today. */
  loadDueOrderIds: (clientId: string, today: string) => Promise<string[]>
  /** standing = this client's standing authorisation is on right now (a system-armed grant may be claimed). */
  runOne: (
    orderId: string,
    opts: { dryRun: boolean; executedBy: string; asOf?: string; standing: boolean; faceWaiver: string | null },
  ) => Promise<ScheduledResult>
  /** Work order ids of this client's uploaded Reels dated today or tomorrow (NZ): the only ones that may be armed. */
  listArmCandidates: (clientId: string, today: string) => Promise<string[]>
  /** Read again right before a Reel is claimed, so switching standing authorisation off stops it within the run. */
  standingNow: (clientId: string) => Promise<boolean>
  /** The basis on which this client's face rule is switched off right now; null = enforced. */
  faceWaiverNow: (clientId: string) => Promise<string | null>
  armOne: (orderId: string, opts: { today: string; dryRun: boolean; faceWaiver: string | null }) => Promise<StandingArmResult>
  startRun: () => Promise<string>
  finishRun: (input: {
    runId: string
    startedAt: number
    processed: number
    completed: number
    failed: number
    summary: Record<string, unknown>
    error?: string
  }) => Promise<void>
}

export interface ClientReceipt {
  client_id: string
  due: number
  results: ScheduledResult[]
  error: string | null
}

/** What the standing authorisation did for one client on this wake-up. */
export interface StandingReceipt {
  client_id: string
  /** The face rule as the program read it on this wake-up. */
  face_check: { enforced: boolean; basis: string | null }
  results: StandingArmResult[]
  error: string | null
}

export interface TickReceipt {
  kind: 'tick'
  status: 'disabled' | 'done' | 'list_failed'
  nz_date: string
  dry_run: boolean
  clients: ClientReceipt[]
  standing: StandingReceipt[]
  no_publish: boolean
  failures: string[]
}

type StepLike = GetStepTools<typeof inngest>

function failedResult(orderId: string, e: unknown): ScheduledResult {
  return { order_id: orderId, outcome: 'failed', reason: errorMessage(e, 200), needs_person: true }
}

async function runOrders(
  deps: ReelScheduledDeps,
  step: StepLike,
  orderIds: readonly string[],
  opts: { clientId: string; dryRun: boolean; executedBy: string; asOf?: string; standing: boolean },
): Promise<ScheduledResult[]> {
  const results: ScheduledResult[] = []
  const { clientId, ...run } = opts
  for (const orderId of orderIds) {
    const r = await step.run(`reel-${orderId}`, async () => {
      try {
        // Can only switch off here, never on: a failed read counts as off.
        const standing = run.standing && (await deps.standingNow(clientId).catch(() => false))
        // A failed read counts as enforced.
        const faceWaiver = standing ? await deps.faceWaiverNow(clientId).catch(() => null) : null
        return await deps.runOne(orderId, { ...run, standing, faceWaiver })
      } catch (e) {
        return failedResult(orderId, e)
      }
    })
    results.push(r)
  }
  return results
}

function collectFailures(clients: readonly ClientReceipt[], standing: readonly StandingReceipt[] = []): string[] {
  const out: string[] = []
  for (const c of standing) {
    if (c.error) out.push(`${c.client_id}:standing:${c.error}`)
    for (const r of c.results) {
      if (r.needs_person) out.push(`${r.order_id}:standing_${r.outcome}:${r.reason}`)
    }
  }
  for (const c of clients) {
    if (c.error) out.push(`${c.client_id}:${c.error}`)
    for (const r of c.results) {
      if (r.needs_person) out.push(`${r.order_id}:${r.outcome}:${r.reason}`)
    }
  }
  return out
}

function countCompleted(clients: readonly ClientReceipt[]): number {
  let n = 0
  for (const c of clients) {
    for (const r of c.results) {
      if (r.outcome === 'published' || r.outcome === 'synced' || r.outcome === 'dry_run_ok') n += 1
    }
  }
  return n
}

function countResults(clients: readonly ClientReceipt[]): number {
  return clients.reduce((n, c) => n + c.results.length, 0)
}

async function finishTick(
  deps: ReelScheduledDeps,
  step: StepLike,
  started: { runId: string; startedAt: number },
  receipt: TickReceipt,
): Promise<void> {
  await step.run('finish-run', async () => {
    const processed = countResults(receipt.clients)
    const completed = countCompleted(receipt.clients)
    const failed = receipt.failures.length
    await deps.finishRun({
      runId: started.runId,
      startedAt: started.startedAt,
      processed,
      completed,
      failed,
      summary: { ...receipt },
      error: failed > 0 ? receipt.failures.join('; ').slice(0, 500) : undefined,
    })
    return null
  })
}

async function handleCron(deps: ReelScheduledDeps, step: StepLike): Promise<TickReceipt> {
  const started = await step.run('start-run', async () => ({
    runId: await deps.startRun(),
    startedAt: Date.now(),
  }))

  const plan = await step.run('plan', async (): Promise<{ receipt: TickReceipt; due: Array<{ id: string; standing: boolean }>; standing: string[] }> => {
    const now = deps.now()
    const nz_date = nzDate(now)
    if (!scheduledPublicEnabled(deps.env())) {
      return {
        receipt: { kind: 'tick', status: 'disabled', nz_date, dry_run: false, clients: [], standing: [], no_publish: true, failures: [] },
        due: [],
        standing: [],
      }
    }
    let clients: Array<{ id: string; config: unknown }>
    try {
      clients = await deps.listClients()
    } catch (e) {
      return {
        receipt: {
          kind: 'tick',
          status: 'list_failed',
          nz_date,
          dry_run: false,
          clients: [],
          standing: [],
          no_publish: true,
          failures: [`list_failed: ${errorMessage(e, 200)}`],
        },
        due: [],
        standing: [],
      }
    }
    const hour = nzHour(now)
    const killEnv = deps.env()[REEL_AUTO_AUTHORIZE_KILL_ENV]
    const standing = clients.filter((c) => standingReelAllowed(c.config, killEnv)).map((c) => c.id)
    const due = clients
      .filter((c) => hour >= publishHourOf(c.config))
      .map((c) => ({ id: c.id, standing: standing.includes(c.id) }))
    return {
      receipt: { kind: 'tick', status: 'done', nz_date, dry_run: false, clients: [], standing: [], no_publish: false, failures: [] },
      due,
      standing,
    }
  })

  const receipt = plan.receipt
  if (receipt.status === 'done') {
    const executedBy = `system:week-card:${started.runId}`
    // Arm first, so a Reel armed on this wake-up for today is handled by the same wake-up at the publish hour.
    for (const clientId of plan.standing) {
      receipt.standing.push(await armClient(deps, step, clientId, { today: receipt.nz_date, dryRun: false }))
    }
    for (const client of plan.due) {
      receipt.clients.push(await runClient(deps, step, client.id, { today: receipt.nz_date, dryRun: false, executedBy, standing: client.standing }))
    }
    receipt.failures = collectFailures(receipt.clients, receipt.standing)
    receipt.no_publish = false
  }

  await finishTick(deps, step, started, receipt)
  return receipt
}

/** One client: find today's approved reels, then one step per reel. */
async function runClient(
  deps: ReelScheduledDeps,
  step: StepLike,
  clientId: string,
  opts: { today: string; dryRun: boolean; executedBy: string; asOf?: string; standing: boolean },
): Promise<ClientReceipt> {
  const found = await step.run(`due-${clientId}`, async (): Promise<{ ids: string[]; error: string | null }> => {
    try {
      return { ids: await deps.loadDueOrderIds(clientId, opts.today), error: null }
    } catch (e) {
      return { ids: [], error: errorMessage(e, 200) }
    }
  })
  const results = found.ids.length > 0
    ? await runOrders(deps, step, found.ids, { clientId, dryRun: opts.dryRun, executedBy: opts.executedBy, asOf: opts.asOf, standing: opts.standing })
    : []
  return { client_id: clientId, due: found.ids.length, results, error: found.error }
}

/** One client under standing authorisation: list its Reel drafts that may be armed, then one step per Reel. */
async function armClient(
  deps: ReelScheduledDeps,
  step: StepLike,
  clientId: string,
  opts: { today: string; dryRun: boolean },
): Promise<StandingReceipt> {
  const found = await step.run(`arm-list-${clientId}`, async (): Promise<{ ids: string[]; faceWaiver: string | null; error: string | null }> => {
    const faceWaiver = await deps.faceWaiverNow(clientId).catch(() => null)
    try {
      return { ids: await deps.listArmCandidates(clientId, opts.today), faceWaiver, error: null }
    } catch (e) {
      return { ids: [], faceWaiver, error: errorMessage(e, 200) }
    }
  })
  const results: StandingArmResult[] = []
  for (const orderId of found.ids) {
    results.push(await step.run(`arm-${orderId}`, async (): Promise<StandingArmResult> => {
      try {
        return await deps.armOne(orderId, { ...opts, faceWaiver: found.faceWaiver })
      } catch (e) {
        return { order_id: orderId, outcome: 'failed', reason: errorMessage(e, 200), publish_on: null, needs_person: true }
      }
    }))
  }
  return {
    client_id: clientId,
    face_check: { enforced: found.faceWaiver === null, basis: found.faceWaiver },
    results,
    error: found.error,
  }
}

interface DueEventData {
  clientId: string
  /** Practice runs only: check as if it were this NZ date (YYYY-MM-DD). */
  date: string | null
}

function parseEventData(data: unknown): DueEventData {
  const record = isRecord(data) ? data : {}
  const clientId = typeof record.clientId === 'string' ? record.clientId : ''
  const date = typeof record.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(record.date) ? record.date : null
  return { clientId, date }
}

async function handleDue(
  deps: ReelScheduledDeps,
  event: { data?: unknown },
  step: StepLike,
): Promise<TickReceipt> {
  const started = await step.run('start-run', async () => ({
    runId: await deps.startRun(),
    startedAt: Date.now(),
  }))

  const data = await step.run('parse-event', async () => parseEventData(event.data))
  // A manual event never publishes: real publishing only happens on the timed wake-up, at the client's publish hour.
  const dryRun = true
  const nz_date = data.date ?? nzDate(deps.now())
  const executedBy = `system:week-card:${started.runId}`

  const receipt: TickReceipt = {
    kind: 'tick',
    status: 'done',
    nz_date,
    dry_run: dryRun,
    clients: [],
    standing: [],
    no_publish: dryRun,
    failures: [],
  }

  if (!data.clientId) {
    receipt.failures = ['invalid_event: clientId missing']
  } else {
    const standing = await step.run('standing', async () => {
      const killEnv = deps.env()[REEL_AUTO_AUTHORIZE_KILL_ENV]
      const client = (await deps.listClients()).find((c) => c.id === data.clientId)
      return client ? standingReelAllowed(client.config, killEnv) : false
    })
    // Practice run: report what would be armed (nothing is written), then check the day's grants as before.
    if (standing) receipt.standing.push(await armClient(deps, step, data.clientId, { today: nz_date, dryRun }))
    receipt.clients.push(await runClient(deps, step, data.clientId, { today: nz_date, dryRun, executedBy, asOf: data.date ?? undefined, standing }))
    receipt.failures = collectFailures(receipt.clients, receipt.standing)
  }

  await finishTick(deps, step, started, receipt)
  return receipt
}

export function createReelScheduledFunction(deps: ReelScheduledDeps) {
  return inngest.createFunction(
    {
      id: REEL_SCHEDULED_FUNCTION_ID,
      name: 'Reel scheduled go-public: publish approved reels on their day (dry run unless switched on)',
      concurrency: { limit: 1 },
      retries: 0,
    },
    [{ cron: REEL_SCHEDULED_CRON }, { event: REEL_SCHEDULED_EVENT }],
    async ({ event, step }) =>
      event.name === REEL_SCHEDULED_EVENT
        ? handleDue(deps, event, step)
        : handleCron(deps, step),
  )
}

async function loadDueOrderIdsFromDb(clientId: string, today: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('flywheel_actions')
    .select('payload')
    .eq('client_id', clientId)
    .eq('action_type', 'factory_reel_publish')
    .in('payload->scheduled_go_public->>status', ['armed', 'claimed'])
    .lte('payload->scheduled_go_public->>publish_on', today)
  if (error) throw new Error(error.message)
  const rows = Array.isArray(data) ? data : []
  const ids: string[] = []
  for (const row of rows) {
    if (!isRecord(row)) continue
    const payload = row.payload
    if (!isRecord(payload)) continue
    const id = payload.work_order_id
    if (typeof id === 'string' && id) ids.push(id)
  }
  return ids
}

/** Uploaded Reels dated today or tomorrow (NZ). Everything else about the grant is decided per Reel when arming. */
async function loadArmCandidateIdsFromDb(clientId: string, today: string): Promise<string[]> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .select('id')
    .eq('client_id', clientId)
    .in('status', [...ON_PLATFORM_ORDER_STATUSES])
    .gte('brief->weekly_pack->>publish_on', today)
    .lte('brief->weekly_pack->>publish_on', addDays(today, STANDING_ARM_DAYS_AHEAD))
    .order('id')
    .limit(50)
  if (error) throw new Error(error.message)
  return (Array.isArray(data) ? data : []).flatMap((row) => (isRecord(row) && typeof row.id === 'string' ? [row.id] : []))
}

/** Null when it cannot be read: every switch in it then counts as off (the face rule as enforced). */
async function loadCalendarConfigFromDb(clientId: string): Promise<unknown> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('publishing_calendar_config')
    .eq('id', clientId)
    .maybeSingle()
  return error || !isRecord(data) ? null : data.publishing_calendar_config
}

/** 生产实例。 */
export const reelScheduledGoPublic = createReelScheduledFunction({
  env: () => process.env,
  now: () => new Date(),
  listClients: () => listWeeklyLoopClients(supabaseAdmin),
  loadDueOrderIds: (clientId, today) => loadDueOrderIdsFromDb(clientId, today),
  runOne: (orderId, opts) =>
    runScheduledPromote(createProductionPromoteDeps(), {
      orderId,
      executedBy: opts.executedBy,
      isApprover: grantApprover(isGlobalAdminEmail, opts.standing),
      dryRun: opts.dryRun,
      asOf: opts.asOf,
      faceWaiver: opts.faceWaiver,
    }),
  listArmCandidates: (clientId, today) => loadArmCandidateIdsFromDb(clientId, today),
  standingNow: async (clientId) =>
    standingReelAllowed(await loadCalendarConfigFromDb(clientId), process.env[REEL_AUTO_AUTHORIZE_KILL_ENV]),
  faceWaiverNow: async (clientId) => readFaceCheckWaiver(await loadCalendarConfigFromDb(clientId)),
  armOne: (orderId, opts) => armStandingReel(createProductionPromoteDeps(), { orderId, ...opts }),
  startRun: () => startCronRunId(REEL_SCHEDULED_JOB),
  finishRun: async ({ runId, startedAt, ...rest }) => {
    await cronRunHandle(REEL_SCHEDULED_JOB, runId, startedAt).finish(rest)
  },
})

// Keep nzToday referenced for parity with the executor's day boundary; the DB filter uses the same NZ date.
void nzToday
