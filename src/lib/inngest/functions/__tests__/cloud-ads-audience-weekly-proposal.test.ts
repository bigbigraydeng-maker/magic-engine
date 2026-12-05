import { describe, expect, it, vi } from 'vitest'
import {
  AUDIENCE_WEEKLY_CRON,
  AUDIENCE_WEEKLY_EVENT,
  AUDIENCE_WEEKLY_FUNCTION_ID,
  AUDIENCE_WEEKLY_JOB,
  createAudienceWeeklyFunction,
  parseClientIds,
  requestFromEvent,
  type AudienceClientRun,
  type AudienceWeeklyDeps,
} from '../cloud-ads-audience-weekly-proposal'
import { CLOUD_FN_PREFIX } from '../../client'
import { CRON_REGISTRY } from '@/lib/cron/registry'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/ads-strategy/audience-ledger/run', () => ({
  runWeeklyProposalForClient: vi.fn(),
  failedClientReceipt: vi.fn(),
}))

const A = '11111111-1111-1111-1111-111111111111'
const B = '22222222-2222-2222-2222-222222222222'

type Fn = ReturnType<typeof createAudienceWeeklyFunction>
const opts = (fn: Fn) =>
  Reflect.get(fn, 'opts') as {
    id?: string
    triggers?: { cron?: string; event?: string }[]
    retries?: number
    concurrency?: { limit?: number }
  }
const handler = (fn: Fn) =>
  Reflect.get(fn, 'fn') as (a: { event: unknown; step: unknown }) => Promise<{
    kind: 'tick'
    status: 'done' | 'no_clients'
    trigger: 'cron' | 'event'
    dry_run: boolean
    clients: AudienceClientRun[]
    failures: string[]
    note: string | null
  }>
const step = () => ({ run: vi.fn(async (_id: string, fn: () => Promise<unknown> | unknown) => fn()) })

function run(id: string, dryRun: boolean): AudienceClientRun {
  return {
    client_id: id,
    ok: true,
    error: null,
    as_of: '2026-03-16',
    breakpoints: ['B1'],
    model_status: 'used',
    model_error: null,
    model_cost_usd: 0.01,
    proposals_kept: 1,
    proposals_dropped: 0,
    delivery: dryRun ? 'dry_run' : 'sent',
    dry_run: dryRun,
    message_chars: 10,
    message: '以上是提议，开投要你点头。',
  }
}

function deps(over: Partial<AudienceWeeklyDeps> = {}): AudienceWeeklyDeps {
  return {
    now: () => new Date('2026-03-15T19:30:00Z'),
    enabledClientIds: vi.fn(() => [A, B]),
    runClient: vi.fn(async (id: string, _now: number, dryRun: boolean) => run(id, dryRun)),
    startRun: vi.fn(async () => 'run-1'),
    finishRun: vi.fn(async () => undefined),
    ...over,
  }
}

describe('ads audience weekly proposal function', () => {
  it('is registered: weekly Monday cron + event, never retries, one at a time, in the cron registry', () => {
    const o = opts(createAudienceWeeklyFunction(deps()))
    expect(o.id).toBe(`${CLOUD_FN_PREFIX}ads-audience-weekly-proposal`)
    expect(o.id).toBe(AUDIENCE_WEEKLY_FUNCTION_ID)
    expect(o.triggers?.[0]?.cron).toBe(AUDIENCE_WEEKLY_CRON)
    expect(o.triggers?.[1]?.event).toBe(AUDIENCE_WEEKLY_EVENT)
    expect(o.retries).toBe(0)
    expect(o.concurrency?.limit).toBe(1)
    const entry = CRON_REGISTRY.find((e) => e.jobName === AUDIENCE_WEEKLY_JOB)
    expect(entry).toMatchObject({ scheduler: 'inngest', logsRuns: true, schedule: '30 8 * * 1' })
    expect(AUDIENCE_WEEKLY_CRON).toBe('TZ=Pacific/Auckland 30 8 * * 1')
  })

  it('cron runs every enabled client for real (dry_run false) and writes one receipt', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: 'inngest/scheduled.timer', data: {} },
      step: step(),
    })
    expect(out).toMatchObject({ status: 'done', dry_run: false, trigger: 'cron', failures: [] })
    expect(out.clients.map((c) => c.client_id)).toEqual([A, B])
    const calls = vi.mocked(d.runClient).mock.calls
    expect(calls.map((c) => c[0])).toEqual([A, B])
    expect(calls.map((c) => c[2])).toEqual([false, false])
    expect(d.finishRun).toHaveBeenCalledTimes(1)
    expect(vi.mocked(d.finishRun).mock.calls[0][0]).toMatchObject({ completed: 2, failed: 0 })
  })

  it('a manual event with no dry_run flag is a rehearsal (dry_run true)', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: AUDIENCE_WEEKLY_EVENT, data: {} },
      step: step(),
    })
    expect(out).toMatchObject({ trigger: 'event', dry_run: true })
    const calls = vi.mocked(d.runClient).mock.calls
    expect(calls.map((c) => c[2])).toEqual([true, true])
  })

  it('a manual event with clientId + dry_run false runs just that client for real', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: AUDIENCE_WEEKLY_EVENT, data: { clientId: A, dry_run: false } },
      step: step(),
    })
    expect(out).toMatchObject({ trigger: 'event', dry_run: false })
    expect(out.clients.map((c) => c.client_id)).toEqual([A])
    const calls = vi.mocked(d.runClient).mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0][0]).toBe(A)
    expect(calls[0][2]).toBe(false)
  })

  it('a manual event for a client not in the enabled list runs nothing and says so', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: AUDIENCE_WEEKLY_EVENT, data: { clientId: '33333333-3333-3333-3333-333333333333' } },
      step: step(),
    })
    expect(d.runClient).not.toHaveBeenCalled()
    expect(out.status).toBe('no_clients')
    expect(out.note).toContain('不在开着的名单里')
  })

  it('no enabled clients on cron is a no_clients receipt, not a silent empty run', async () => {
    const d = deps({ enabledClientIds: vi.fn(() => []) })
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: 'inngest/scheduled.timer', data: {} },
      step: step(),
    })
    expect(out.status).toBe('no_clients')
    expect(out.note).toContain('没有客户开着')
    expect(d.runClient).not.toHaveBeenCalled()
    expect(d.finishRun).toHaveBeenCalledTimes(1)
  })

  it('one client failing is reported and does not stop the others', async () => {
    const d = deps({
      runClient: vi.fn(async (id: string, _now: number, dryRun: boolean) =>
        id === A ? { ...run(id, dryRun), ok: false, error: 'db' } : run(id, dryRun),
      ),
    })
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: 'inngest/scheduled.timer', data: {} },
      step: step(),
    })
    expect(out.failures).toEqual([`${A}:db`])
    expect(out.clients.map((c) => c.client_id)).toEqual([A, B])
    expect(vi.mocked(d.finishRun).mock.calls[0][0]).toMatchObject({ completed: 1, failed: 1 })
  })

  it('parseClientIds keeps only real uuids, deduped', () => {
    expect(parseClientIds(` ${A} , junk, ${A} ,${B}`)).toEqual([A, B])
    expect(parseClientIds(undefined)).toEqual([])
  })

  it('requestFromEvent defaults to rehearsal and honours dry_run false', () => {
    expect(requestFromEvent({ dry_run: false }, [A])).toEqual({ ids: [A], dryRun: false, note: null })
  })
})
