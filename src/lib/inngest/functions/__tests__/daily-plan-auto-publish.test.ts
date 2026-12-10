/**
 * The hourly auto-publish function: wiring and run-log behaviour. The sweep's own
 * rules are covered in `campaign/__tests__/daily-plan-auto-publish-worker.test.ts`;
 * here the sweep is a stub so only scheduling, retries and the run log are on trial.
 * (`.opts` / `.fn` bridging is the same one the other function tests use.)
 */
import { describe, expect, it, vi } from 'vitest'
import { autoAuthorizeLog, createDailyPlanAutoPublishFunction, DAILY_PLAN_AUTO_PUBLISH_CRON, DAILY_PLAN_AUTO_PUBLISH_FUNCTION_ID, DAILY_PLAN_AUTO_PUBLISH_JOB } from '../daily-plan-auto-publish'
import { CLOUD_FN_PREFIX } from '../../client'
import { CRON_REGISTRY } from '@/lib/cron/registry'
import type { AutoPublishWorkerDeps, SweepSummary } from '@/lib/campaign/daily-plan-auto-publish-worker'
import type { AutoAuthorizeSummary } from '@/lib/campaign/daily-plan-auto-authorize'
import type { AutoAuthorizeStepResult, NoticeStepResult } from '../daily-plan-auto-publish'
import type { AutoAuthorizeNotices } from '@/lib/campaign/daily-plan-auto-authorize-notify'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

type Fn = ReturnType<typeof createDailyPlanAutoPublishFunction>
const optsOf = (fn: Fn) =>
  (fn as unknown as {
    opts: { id?: string; triggers?: { cron?: string }[]; retries?: number; concurrency?: { limit?: number } }
  }).opts
const handlerOf = (fn: Fn) => (fn as unknown as { fn: (args: unknown) => Promise<unknown> }).fn
const fakeStep = () => ({ run: vi.fn(async (_id: string, fn: () => Promise<unknown> | unknown) => fn()) })

const emptyDeps = (listLive: () => Promise<never[]>): AutoPublishWorkerDeps => ({
  now: new Date('2026-10-12T00:00:00Z'),
  switches: { live: false, clientIds: [] },
  listLiveAuthorizations: listLive,
  isGlobalAdmin: () => true,
  getActiveAuthorization: async () => null,
  loadPlanState: async () => null,
  loadScope: async () => ({ clientStatus: null, campaignStatus: null }),
  listAttempts: async () => [],
  claimAttempt: async () => false,
  finishAttempt: async () => false,
  runPublish: async () => ({ status: 500, body: {} }),
  readWeekPackApproval: async () => 'approved',
  readStandingAuthorization: async () => false,
  emit: async () => undefined,
})

const NO_AUTO: AutoAuthorizeSummary = { quiet: {}, killed: false, clients: 0, records: [] }

const QUIET_NOTICES: AutoAuthorizeNotices = { granted: null, digest: null }

function build(
  listLive: () => Promise<never[]>,
  runAutoAuthorize: () => Promise<AutoAuthorizeSummary> = async () => NO_AUTO,
  notifyAutoAuthorize: () => Promise<AutoAuthorizeNotices> = async () => QUIET_NOTICES,
) {
  const startRun = vi.fn(async () => 'run-1')
  const finishRun = vi.fn(
    async (_input: {
      runId: string; startedAt: number; summary?: SweepSummary; autoAuthorize?: AutoAuthorizeStepResult; notices?: NoticeStepResult; error?: string
    }) => undefined,
  )
  const autoAuthorize = vi.fn(runAutoAuthorize)
  const notify = vi.fn(notifyAutoAuthorize)
  const fn = createDailyPlanAutoPublishFunction({
    buildDeps: () => emptyDeps(listLive), runAutoAuthorize: autoAuthorize, notifyAutoAuthorize: notify, startRun, finishRun,
  })
  return { fn, startRun, finishRun, autoAuthorize, notify }
}

describe('daily-plan-auto-publish function', () => {
  it('🔴 is scheduled hourly at minute 20 in New Zealand time, never retries, never overlaps', () => {
    const { fn } = build(async () => [])
    const opts = optsOf(fn)
    expect(opts.id).toBe(`${CLOUD_FN_PREFIX}daily-plan-auto-publish`)
    expect(opts.triggers?.[0]?.cron).toBe(DAILY_PLAN_AUTO_PUBLISH_CRON)
    expect(DAILY_PLAN_AUTO_PUBLISH_CRON).toBe('TZ=Pacific/Auckland 20 * * * *')
    expect(opts.retries).toBe(0)
    expect(opts.concurrency?.limit).toBe(1)
  })

  it('🔴 cron 登记表里有它：由 Inngest 调度、写运行记录，周期跟上面的常量是同一个（去掉 TZ 前缀）——没登记 = 它哪天安静地不跑时没人喊', () => {
    const entry = CRON_REGISTRY.find(e => e.jobName === DAILY_PLAN_AUTO_PUBLISH_JOB)
    expect(entry).toMatchObject({ scheduler: 'inngest', logsRuns: true, service: `inngest:${DAILY_PLAN_AUTO_PUBLISH_FUNCTION_ID}` })
    expect(entry?.schedule).toBe(DAILY_PLAN_AUTO_PUBLISH_CRON.replace(/^TZ=\S+\s+/, ''))
  })

  it('runs the sweep inside steps and closes the run log with the summary', async () => {
    const { fn, startRun, finishRun } = build(async () => [])
    const step = fakeStep()
    const out = await handlerOf(fn)({ step })

    expect(startRun).toHaveBeenCalledTimes(1)
    expect(step.run.mock.calls.map(c => c[0])).toEqual(['start-run', 'auto-authorize', 'auto-authorize-notify', 'sweep', 'finish-run'])
    expect(finishRun).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0]).toMatchObject({ runId: 'run-1' })
    expect(finishRun.mock.calls[0][0].summary).toMatchObject({ authorizations: 0, records: [] })
    expect(out).toEqual({})
  })

  it('🔴 a failing sweep closes the run log with the error FIRST, then fails the run loudly', async () => {
    const { fn, finishRun } = build(async () => {
      throw new Error('db down')
    })
    await expect(handlerOf(fn)({ step: fakeStep() })).rejects.toThrow('daily-plan-auto-publish sweep failed: db down')
    expect(finishRun).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0]).toMatchObject({ runId: 'run-1', error: 'db down' })
    expect(finishRun.mock.calls[0][0].summary).toBeUndefined()
  })

  it('🔴 the standing authorisation runs before the sweep; its failure is logged and the sweep still runs', async () => {
    const listLive = vi.fn(async () => [] as never[])
    const { fn, finishRun, autoAuthorize } = build(listLive, async () => {
      throw new Error('clients unreadable')
    })
    await handlerOf(fn)({ step: fakeStep() })
    expect(autoAuthorize).toHaveBeenCalledTimes(1)
    expect(listLive).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0].autoAuthorize).toEqual({ ok: false, error: 'clients unreadable' })
  })

  it('the notices go in their own step after the standing authorisation; nothing to notify about when it failed', async () => {
    const { fn, notify } = build(async () => [], async () => {
      throw new Error('clients unreadable')
    })
    const step = fakeStep()
    await handlerOf(fn)({ step })
    expect(notify).not.toHaveBeenCalled()
    expect(step.run.mock.calls.map(c => c[0])).toEqual(['start-run', 'auto-authorize', 'sweep', 'finish-run'])
  })

  it('🔴 a notice that throws is logged; the sweep still runs and the run is not failed for it', async () => {
    const listLive = vi.fn(async () => [] as never[])
    const { fn, finishRun } = build(listLive, async () => NO_AUTO, async () => {
      throw new Error('telegram down')
    })
    await handlerOf(fn)({ step: fakeStep() })
    expect(listLive).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0].notices).toEqual({ error: 'telegram down' })
    expect(autoAuthorizeLog({ ok: true, summary: NO_AUTO }, { error: 'telegram down' })).toMatchObject({ errors: 0, log: { notices: { error: 'telegram down' } } })
  })

  it('the standing authorisation summary reaches the run log', async () => {
    const summary: AutoAuthorizeSummary = {
      killed: false,
      clients: 1,
      records: [{ client_id: 'c1', plan_id: 'p1', result: 'authorized', dates: ['2026-10-13'] }],
      quiet: { ALREADY_AUTHORIZED: 2 },
    }
    const { fn, finishRun } = build(async () => [], async () => summary)
    await handlerOf(fn)({ step: fakeStep() })
    expect(finishRun.mock.calls[0][0].autoAuthorize).toEqual({ ok: true, summary })
  })
})

describe('autoAuthorizeLog', () => {
  it('counts results and turns errors into failures of the run', () => {
    const out = autoAuthorizeLog({
      ok: true,
      summary: {
        killed: false,
        clients: 2,
        quiet: {},
        records: [
          { client_id: 'c1', plan_id: 'p1', result: 'queued' },
          { client_id: 'c1', plan_id: 'p1', result: 'authorized' },
          { client_id: 'c2', plan_id: 'p2', result: 'error', reason: 'boom' },
        ],
      },
    })
    expect(out.errors).toBe(1)
    expect(out.log).toMatchObject({ ran: true, clients: 2, counts: { queued: 1, authorized: 1, error: 1 } })
  })

  it('a step that threw is one failure; no step at all is none', () => {
    expect(autoAuthorizeLog({ ok: false, error: 'x' })).toEqual({ log: { ran: false, error: 'x' }, errors: 1 })
    expect(autoAuthorizeLog(undefined)).toEqual({ log: { ran: false }, errors: 0 })
  })
})
