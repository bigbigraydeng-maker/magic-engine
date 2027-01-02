/**
 * Ten-minute sweep of the Story "lite" publisher (design: docs/specs/2026-10-12-story-lite-design.md).
 *
 * Runs every ten minutes, New Zealand time. Every rule lives in `runStorySweep`; this file only schedules
 * it and writes the run log. Rehearsal is the default: nothing is sent unless `STORY_AUTO_PUBLISH_LIVE`
 * is exactly 'true' AND the client is listed in `STORY_AUTO_PUBLISH_CLIENTS`.
 *
 * `retries: 0` on purpose: a sweep may send a story, and a blind retry of a half-finished sweep is how a
 * story goes out twice. The next run re-reads the items; anything claimed but not settled becomes
 * "outcome unknown" and goes to a person.
 * `concurrency: 1`: two sweeps must never overlap.
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, startCronRunId } from '@/lib/cron/run-logger'
import { buildAutoAuthorizeDeps, buildSenderDeps } from '@/lib/social/story-lite/ports'
import { countAutoAuthorizeErrors, runStoryAutoAuthorize, type AutoAuthorizeSummary } from '@/lib/social/story-lite/auto-authorize'
import { runStorySweep, SweepInterruptedError, type SenderDeps, type SweepRecord, type SweepSummary } from '@/lib/social/story-lite/sender'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import {
  STORY_PUBLISH_RECONCILE_EVENT,
  storyPublishReconcileEnabled,
  storyReconcileEventId,
} from '@/lib/social/story-publish-action'

export const STORY_LITE_PUBLISH_FUNCTION_ID = `${CLOUD_FN_PREFIX}story-lite-publish`
export const STORY_LITE_PUBLISH_JOB = 'story-lite-publish'
/**
 * Every 20 minutes (was 10; 2026-11-16 Inngest quota). Must stay ≤ 25: a slot is publishable from 5 min early to
 * 20 min late (DEFAULT_SWEEP_CONFIG), so a longer gap would skip slots.
 */
export const STORY_LITE_PUBLISH_CRON = 'TZ=Pacific/Auckland */20 * * * *'

export interface StoryReconcileEmit {
  ok: boolean
  error?: string
}

/** What the automatic-authorisation step left in the run log (null when the step is not wired). */
export type AutoAuthorizeStepResult = { ok: true; summary: AutoAuthorizeSummary } | { ok: false; error: string }

export interface StoryLitePublishFnDeps {
  buildDeps: (now: Date) => SenderDeps
  startRun: () => Promise<string>
  finishRun: (input: {
    runId: string
    startedAt: number
    summary?: SweepSummary
    error?: string
    /** What a sweep had already recorded before it broke. */
    partialRecords?: SweepRecord[]
    reconcileEmit?: StoryReconcileEmit | null
    autoAuthorize?: AutoAuthorizeStepResult | null
  }) => Promise<void>
  /** Omitted: no automatic authorisation step (the sweep is unchanged). */
  autoAuthorize?: (now: Date) => Promise<AutoAuthorizeSummary>
  /** Omitted or false: the sweep does not emit a backfill event. */
  reconcileEnabled?: () => boolean
  sendReconcile?: (now: Date) => Promise<void>
  now?: () => Date
}

/** One event, bucketed so two sweeps in the same 10 minutes share an id. */
export async function emitStoryPublishReconcile(
  now: Date,
  send: typeof sendInngestEvent = sendInngestEvent,
): Promise<void> {
  await send({
    id: storyReconcileEventId(now),
    name: STORY_PUBLISH_RECONCILE_EVENT,
    data: { triggered_at: now.toISOString() },
  })
}

export function storySweepLogSummary(
  summary: SweepSummary,
  reconcileEmit?: StoryReconcileEmit | null,
  autoAuthorize?: AutoAuthorizeStepResult | null,
): Record<string, unknown> {
  return {
    ...summary.counts,
    stale_expired: summary.staleExpired.length,
    records: summary.records,
    ...(reconcileEmit ? { reconcile_emit: reconcileEmit } : {}),
    ...(autoAuthorize ? { auto_authorize: autoAuthorize } : {}),
  }
}

/** Failures the automatic authorisation step adds to the run log: a failed step is one, else one per error record. */
export function autoAuthorizeFailures(step: AutoAuthorizeStepResult | null | undefined): number {
  if (!step) return 0
  return step.ok ? countAutoAuthorizeErrors(step.summary) : 1
}

/** Runs the automatic authorisation pass; a failure is recorded and never stops the sweep that follows. */
async function autoAuthorizeStep(run: (now: Date) => Promise<AutoAuthorizeSummary>): Promise<AutoAuthorizeStepResult> {
  try {
    return { ok: true, summary: await run(new Date()) }
  } catch (error: unknown) {
    return { ok: false, error: error instanceof Error ? error.message.slice(0, 300) : 'UNKNOWN_ERROR' }
  }
}

type SweepStepResult = { ok: true; summary: SweepSummary } | { ok: false; error: string; records?: SweepRecord[] }

export function createStoryLitePublishFunction(fnDeps: StoryLitePublishFnDeps) {
  return inngest.createFunction(
    {
      id: STORY_LITE_PUBLISH_FUNCTION_ID,
      name: 'Story lite — publish sweep',
      retries: 0,
      concurrency: { limit: 1 },
    },
    { cron: STORY_LITE_PUBLISH_CRON },
    async ({ step }) => {
      const started = await step.run('start-run', async () => ({ runId: await fnDeps.startRun(), startedAt: Date.now() }))

      // Before the sweep, so a pack authorised now can already send an item that is due in this run.
      const runAutoAuthorize = fnDeps.autoAuthorize
      const autoAuthorize = runAutoAuthorize
        ? await step.run('auto-authorize', () => autoAuthorizeStep(runAutoAuthorize))
        : null

      const result = await step.run('sweep', async (): Promise<SweepStepResult> => {
        try {
          return { ok: true, summary: await runStorySweep(fnDeps.buildDeps(new Date())) }
        } catch (error: unknown) {
          const records = error instanceof SweepInterruptedError ? error.records : []
          return {
            ok: false,
            // an empty message must not read as "no error": the run would be logged as completed
            error: (error instanceof Error && error.message.slice(0, 300)) || 'UNKNOWN_ERROR',
            ...(records.length > 0 ? { records } : {}),
          }
        }
      })

      const reconcileEmit = result.ok && fnDeps.reconcileEnabled?.()
        ? await step.run('emit-story-reconcile', () => sendReconcileNote(fnDeps))
        : null

      await step.run('finish-run', () =>
        fnDeps.finishRun({
          runId: started.runId,
          startedAt: started.startedAt,
          reconcileEmit,
          autoAuthorize,
          ...(result.ok ? { summary: result.summary } : { error: result.error, partialRecords: result.records }),
        }),
      )

      // Fail the Inngest run loudly (after the run log is closed) so a broken sweep is visible there too.
      if (!result.ok) throw new Error(`story-lite-publish sweep failed: ${result.error}`)
      return result.summary.counts
    },
  )
}

/** Production instance. */
export const storyLitePublish = createStoryLitePublishFunction({
  buildDeps: (now) => buildSenderDeps(now),
  startRun: () => startCronRunId(STORY_LITE_PUBLISH_JOB),
  reconcileEnabled: () => storyPublishReconcileEnabled(),
  sendReconcile: (now) => emitStoryPublishReconcile(now),
  autoAuthorize: (now) => runStoryAutoAuthorize(buildAutoAuthorizeDeps(now)),
  finishRun: async ({ runId, startedAt, summary, error, partialRecords, reconcileEmit, autoAuthorize }) => {
    const run = cronRunHandle(STORY_LITE_PUBLISH_JOB, runId, startedAt)
    const authorizeFailed = autoAuthorizeFailures(autoAuthorize)
    if (error !== undefined) {
      const kept = {
        ...(partialRecords ? { records: partialRecords } : {}),
        ...(autoAuthorize ? { auto_authorize: autoAuthorize } : {}),
      }
      await run.finish({ failed: 1 + authorizeFailed, error, ...(Object.keys(kept).length > 0 ? { summary: kept } : {}) })
      return
    }
    const counts = summary?.counts ?? {}
    await run.finish({
      processed: summary?.records.length ?? 0,
      completed: (counts.SENT ?? 0) + (counts.DRY_RUN ?? 0),
      failed: (counts.BLOCKED ?? 0) + (counts.FAILED ?? 0) + (counts.UNKNOWN_OUTCOME ?? 0) + (counts.MISSED ?? 0) + authorizeFailed,
      summary: summary ? storySweepLogSummary(summary, reconcileEmit, autoAuthorize) : {},
    })
  },
})

async function sendReconcileNote(fnDeps: StoryLitePublishFnDeps): Promise<StoryReconcileEmit> {
  try {
    await (fnDeps.sendReconcile ?? emitStoryPublishReconcile)(fnDeps.now?.() ?? new Date())
    return { ok: true }
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message.slice(0, 200) : 'emit_failed'
    return { ok: false, error: message }
  }
}
