/**
 * Hourly sweep of the Daily Plan auto-publisher (design: docs/specs/2026-10-10-daily-plan-auto-publish-design.md).
 *
 * Runs at minute 20 of every hour, New Zealand time (the factory Reel worker runs at minute 5).
 * All the rules live in `runAutoPublishSweep`; this file only schedules it and writes the run log.
 *
 * `retries: 0` on purpose: a sweep sends things to Facebook, and a blind retry of a half-finished
 * sweep is exactly how a Post gets published twice. The next hourly run re-evaluates from the
 * attempts table, which records every claim.
 * `concurrency: 1`: two sweeps must never overlap.
 *
 * Before the sweep, the 'auto-authorize' step runs the clients' standing authorisation for image posts
 * (daily-plan-auto-authorize.ts): ready receipts and system grants for fully reviewed plans. It never sends; a
 * failure there is logged and the sweep still runs. Nothing is pushed from here: what needs a person (plans the system
 * could not grant, dates stopped) is read from this run log by the 07:25 social steward message (one a day).
 *
 * Every run log also carries `live_switch`: what the deploy's live switches hold (set / exactly `true` / meant as
 * `true` / length), never the values, so "why is it still practice" is answered from the run log.
 *
 * Each side-effecting phase is its own `step.run` (Inngest replays the function body after every
 * step boundary, so anything outside a step would run again).
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, startCronRunId } from '@/lib/cron/run-logger'
import { buildAutoAuthorizeDeps, buildProductionDeps } from '@/lib/campaign/daily-plan-auto-publish-deps'
import { runImagePostAutoAuthorize, type AutoAuthorizeSummary } from '@/lib/campaign/daily-plan-auto-authorize'
import { describeLiveSwitch, type LiveSwitchDiagnosis } from '@/lib/campaign/daily-plan-auto-publish-decide'
import {
  runAutoPublishSweep,
  type AutoPublishWorkerDeps,
  type SweepSummary,
} from '@/lib/campaign/daily-plan-auto-publish-worker'

export const DAILY_PLAN_AUTO_PUBLISH_FUNCTION_ID = `${CLOUD_FN_PREFIX}daily-plan-auto-publish`
/** Same string as AUTO_PUBLISH_RUN_JOB (the 07:25 steward reads this run log by it); kept literal for the cron scanner. */
export const DAILY_PLAN_AUTO_PUBLISH_JOB = 'daily-plan-auto-publish'
export const DAILY_PLAN_AUTO_PUBLISH_CRON = 'TZ=Pacific/Auckland 20 * * * *'

export interface DailyPlanAutoPublishFnDeps {
  buildDeps: (now: Date) => AutoPublishWorkerDeps
  /** The clients' standing authorisation for image posts (writes receipts and grants; never sends). */
  runAutoAuthorize: (now: Date) => Promise<AutoAuthorizeSummary>
  startRun: () => Promise<string>
  /** What the deploy's live switches hold, without their values (for the run log). */
  liveSwitch?: () => LiveSwitchDiagnosis
  finishRun: (input: {
    runId: string
    startedAt: number
    summary?: SweepSummary
    autoAuthorize?: AutoAuthorizeStepResult
    liveSwitch?: LiveSwitchDiagnosis
    error?: string
  }) => Promise<void>
}

type SweepStepResult = { ok: true; summary: SweepSummary } | { ok: false; error: string }
export type AutoAuthorizeStepResult = { ok: true; summary: AutoAuthorizeSummary } | { ok: false; error: string }

export function createDailyPlanAutoPublishFunction(fnDeps: DailyPlanAutoPublishFnDeps) {
  return inngest.createFunction(
    {
      id: DAILY_PLAN_AUTO_PUBLISH_FUNCTION_ID,
      name: 'Daily Plan — auto-publish sweep',
      retries: 0,
      concurrency: { limit: 1 },
    },
    { cron: DAILY_PLAN_AUTO_PUBLISH_CRON },
    async ({ step }) => {
      const started = await step.run('start-run', async () => ({ runId: await fnDeps.startRun(), startedAt: Date.now() }))

      const autoAuthorize = await step.run('auto-authorize', async (): Promise<AutoAuthorizeStepResult> => {
        try {
          return { ok: true, summary: await fnDeps.runAutoAuthorize(new Date()) }
        } catch (error: unknown) {
          return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'UNKNOWN_ERROR' }
        }
      })

      const result = await step.run('sweep', async (): Promise<SweepStepResult> => {
        try {
          return { ok: true, summary: await runAutoPublishSweep(fnDeps.buildDeps(new Date())) }
        } catch (error: unknown) {
          return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'UNKNOWN_ERROR' }
        }
      })

      await step.run('finish-run', () =>
        fnDeps.finishRun({
          runId: started.runId,
          startedAt: started.startedAt,
          autoAuthorize,
          ...(fnDeps.liveSwitch ? { liveSwitch: fnDeps.liveSwitch() } : {}),
          ...(result.ok ? { summary: result.summary } : { error: result.error }),
        }),
      )

      // Fail the Inngest run loudly (after the run log is closed) so a broken sweep is visible there too.
      if (!result.ok) throw new Error(`daily-plan-auto-publish sweep failed: ${result.error}`)
      return result.summary.counts
    },
  )
}

/** Production instance. */
export const dailyPlanAutoPublish = createDailyPlanAutoPublishFunction({
  buildDeps: now => buildProductionDeps(now),
  runAutoAuthorize: now => runImagePostAutoAuthorize(buildAutoAuthorizeDeps(now)),
  startRun: () => startCronRunId(DAILY_PLAN_AUTO_PUBLISH_JOB),
  liveSwitch: () =>
    describeLiveSwitch({
      DAILY_PLAN_AUTO_PUBLISH_LIVE: process.env.DAILY_PLAN_AUTO_PUBLISH_LIVE,
      DAILY_PLAN_AUTO_PUBLISH_CLIENTS: process.env.DAILY_PLAN_AUTO_PUBLISH_CLIENTS,
    }),
  finishRun: async ({ runId, startedAt, summary, autoAuthorize, liveSwitch, error }) => {
    const run = cronRunHandle(DAILY_PLAN_AUTO_PUBLISH_JOB, runId, startedAt)
    const auto = autoAuthorizeLog(autoAuthorize)
    const switchLog = liveSwitch ? { live_switch: liveSwitch } : {}
    if (error) {
      await run.finish({ failed: 1 + auto.errors, error, summary: { auto_authorize: auto.log, ...switchLog } })
      return
    }
    const counts = summary?.counts ?? {}
    await run.finish({
      processed: summary?.records.length ?? 0,
      completed: counts.published ?? 0,
      failed:
        (counts.blocked ?? 0) + (counts.unknown_outcome ?? 0) + (counts.missed_window ?? 0) + (counts.error ?? 0) + auto.errors,
      summary: {
        ...counts,
        authorizations: summary?.authorizations ?? 0,
        records: summary?.records ?? [],
        auto_authorize: auto.log,
        ...switchLog,
      },
    })
  },
})

/** The standing-authorisation step as the run log shows it; its errors count as failures of the run. */
export function autoAuthorizeLog(result: AutoAuthorizeStepResult | undefined): { log: Record<string, unknown>; errors: number } {
  if (result === undefined) return { log: { ran: false }, errors: 0 }
  if (!result.ok) return { log: { ran: false, error: result.error }, errors: 1 }
  const counts: Record<string, number> = {}
  for (const record of result.summary.records) counts[record.result] = (counts[record.result] ?? 0) + 1
  const { killed, clients, records, quiet } = result.summary
  return {
    log: { ran: true, killed, clients, counts, quiet, records },
    errors: counts.error ?? 0,
  }
}
