import { describe, expect, it, vi } from 'vitest'
import {
  AUDIENCE_WEEKLY_CRON,
  AUDIENCE_WEEKLY_EVENT,
  AUDIENCE_WEEKLY_FUNCTION_ID,
  AUDIENCE_WEEKLY_JOB,
  SCHEDULED_TIMER_EVENT,
  createAudienceWeeklyFunction,
  parseClientIds,
  requestFromEvent,
  type AudienceClientRun,
  type AudienceWeeklyDeps,
} from '../cloud-ads-audience-weekly-proposal'
import { CLOUD_FN_PREFIX } from '../../client'
import { CRON_REGISTRY } from '@/lib/cron/registry'
import { buildLedger } from '@/lib/ads-strategy/audience-ledger/build'
import { detectBreakpoints } from '@/lib/ads-strategy/audience-ledger/breakpoints'
import { buildModelFacts } from '@/lib/ads-strategy/audience-ledger/weekly-proposal'
import type { PreparedWeekly, PreparedWeeklyOk } from '@/lib/ads-strategy/audience-ledger/run'
import { examA } from '@/lib/ads-strategy/audience-ledger/__tests__/fixtures/exam-a'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

const A = '11111111-1111-1111-1111-111111111111'
const B = '22222222-2222-2222-2222-222222222222'
const NOW = new Date('2026-03-15T19:30:00Z')

type Fn = ReturnType<typeof createAudienceWeeklyFunction>
type Opts = {
  id?: string
  triggers?: { cron?: string; event?: string }[]
  retries?: number
  concurrency?: { limit?: number }
  onFailure?: (ctx: { event: { ts?: number; data: unknown }; error: Error }) => Promise<void>
}
type Out = {
  kind: 'tick'
  status: 'done' | 'no_clients'
  trigger: 'cron' | 'event'
  dry_run: boolean
  clients: AudienceClientRun[]
  failures: string[]
  note: string | null
}
const opts = (fn: Fn): Opts => (fn as Fn & { opts: Opts }).opts
const handler = (fn: Fn): ((a: { event: unknown; step: unknown }) => Promise<Out>) => Reflect.get(fn, 'fn')
// 跟真 Inngest 一样：每一步的返回值存成 JSON 再读回来（台账里混进 Set / Map / Date 会在这里露馅）
const step = () => ({
  run: vi.fn(async (_id: string, fn: () => Promise<unknown> | unknown) => JSON.parse(JSON.stringify((await fn()) ?? null))),
})

/** 真台账拼出来的「第一步结果」（中性考卷数据），不是手捏的形状 */
function prepared(id: string): PreparedWeeklyOk {
  const ledger = buildLedger(examA())
  const breakpoints = detectBreakpoints(ledger)
  return {
    ok: true, clientId: id, ledger, breakpoints, facts: buildModelFacts(ledger, breakpoints),
    ctx: { clientLabel: '客户甲', weekLabel: '03-08 ~ 03-14', qualifiedConfigured: true, units: [] },
    budget: 10, ledgerUrl: 'https://example.test/ledger', weeklyError: null, prepareMs: 5,
  }
}

function finished(id: string, dryRun: boolean): AudienceClientRun {
  return {
    client_id: id, ok: true, error: null, as_of: '2026-03-16', breakpoints: ['B1'], model_status: 'used', model_error: null,
    model_cost_usd: 0.01, proposals_kept: 1, proposals_dropped: 0, delivery: dryRun ? 'dry_run' : 'sent', dry_run: dryRun,
    message_chars: 10, weekly_error: null, prepare_ms: 5, message: dryRun ? '以上是提议，开投要你点头。' : null,
  }
}

function deps(over: Partial<AudienceWeeklyDeps> = {}): AudienceWeeklyDeps {
  return {
    now: () => NOW,
    enabledClientIds: vi.fn(() => [A, B]),
    prepare: vi.fn(async (id: string): Promise<PreparedWeekly> => prepared(id)),
    ask: vi.fn(async () => ({ text: '{"proposals":[]}', costUsd: 0.01, error: null })),
    finish: vi.fn(async (p: PreparedWeeklyOk, _a: unknown, dryRun: boolean) => finished(p.clientId, dryRun)),
    startRun: vi.fn(async () => 'run-1'),
    finishRun: vi.fn(async () => undefined),
    ...over,
  }
}

const cronEvent = { name: SCHEDULED_TIMER_EVENT, data: {} }

describe('ads audience weekly proposal function', () => {
  it('is registered: weekly Monday cron + event, retries 2 (orchestrator), one at a time, onFailure, in the cron registry', () => {
    const o = opts(createAudienceWeeklyFunction(deps()))
    expect(o.id).toBe(`${CLOUD_FN_PREFIX}ads-audience-weekly-proposal`)
    expect(o.id).toBe(AUDIENCE_WEEKLY_FUNCTION_ID)
    expect(o.triggers?.[0]?.cron).toBe(AUDIENCE_WEEKLY_CRON)
    expect(o.triggers?.[1]?.event).toBe(AUDIENCE_WEEKLY_EVENT)
    expect(o.retries).toBe(2)
    expect(o.concurrency?.limit).toBe(1)
    expect(o.onFailure).toBeTypeOf('function')
    const entry = CRON_REGISTRY.find((e) => e.jobName === AUDIENCE_WEEKLY_JOB)
    expect(entry).toMatchObject({ scheduler: 'inngest', logsRuns: true, schedule: '30 8 * * 1' })
    expect(AUDIENCE_WEEKLY_CRON).toBe('TZ=Pacific/Auckland 30 8 * * 1')
  })

  it('onFailure closes the still-running run log as failed', async () => {
    const failOpen = vi.fn(async () => 1)
    const onFailure = opts(createAudienceWeeklyFunction(deps(), failOpen)).onFailure
    await onFailure?.({ event: { ts: 1_700_000_000_000, data: {} }, error: new Error('炸了') })
    expect(failOpen).toHaveBeenCalledWith(AUDIENCE_WEEKLY_JOB, expect.stringContaining('炸了'), { startedBefore: new Date(1_700_000_000_000) })
  })

  it('the timer runs every enabled client for real, in three steps each, with the same "now"', async () => {
    const d = deps()
    const s = step()
    const out = await handler(createAudienceWeeklyFunction(d))({ event: cronEvent, step: s })
    expect(out).toMatchObject({ status: 'done', dry_run: false, trigger: 'cron', failures: [] })
    expect(out.clients.map((c) => c.client_id)).toEqual([A, B])
    expect(s.run.mock.calls.map((c) => c[0])).toEqual([
      'start-run', `ledger-${A}`, `model-${A}`, `send-${A}`, `ledger-${B}`, `model-${B}`, `send-${B}`, 'finish-run',
    ])
    expect(vi.mocked(d.prepare).mock.calls.map((c) => c[1])).toEqual([NOW.getTime(), NOW.getTime()])
    expect(vi.mocked(d.finish).mock.calls.map((c) => c[2])).toEqual([false, false])
    expect(vi.mocked(d.finishRun).mock.calls[0][0]).toMatchObject({ completed: 2, failed: 0 })
  })

  it('a manual event with no dry_run flag is a rehearsal (dry_run true)', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({ event: { name: AUDIENCE_WEEKLY_EVENT, data: {} }, step: step() })
    expect(out).toMatchObject({ trigger: 'event', dry_run: true })
    expect(vi.mocked(d.finish).mock.calls.map((c) => c[2])).toEqual([true, true])
  })

  it('an Invoke from the Inngest dashboard (not the timer) is also a rehearsal — never a real send by accident', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({ event: { name: 'inngest/function.invoked', data: {} }, step: step() })
    expect(out).toMatchObject({ trigger: 'event', dry_run: true })
    expect(vi.mocked(d.finish).mock.calls.map((c) => c[2])).toEqual([true, true])
  })

  it('a manual event with clientId + dry_run false runs just that client for real', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: AUDIENCE_WEEKLY_EVENT, data: { clientId: A, dry_run: false } },
      step: step(),
    })
    expect(out).toMatchObject({ trigger: 'event', dry_run: false })
    expect(out.clients.map((c) => c.client_id)).toEqual([A])
    expect(vi.mocked(d.finish).mock.calls).toHaveLength(1)
    expect(vi.mocked(d.finish).mock.calls[0][2]).toBe(false)
  })

  it('a manual event for a client not in the enabled list runs nothing and says so', async () => {
    const d = deps()
    const out = await handler(createAudienceWeeklyFunction(d))({
      event: { name: AUDIENCE_WEEKLY_EVENT, data: { clientId: '33333333-3333-3333-3333-333333333333' } },
      step: step(),
    })
    expect(d.prepare).not.toHaveBeenCalled()
    expect(out.status).toBe('no_clients')
    expect(out.note).toContain('不在开着的名单里')
  })

  it('no enabled clients on the timer is a no_clients receipt, not a silent empty run', async () => {
    const d = deps({ enabledClientIds: vi.fn(() => []) })
    const out = await handler(createAudienceWeeklyFunction(d))({ event: cronEvent, step: step() })
    expect(out.status).toBe('no_clients')
    expect(out.note).toContain('没有客户开着')
    expect(d.prepare).not.toHaveBeenCalled()
    expect(d.finishRun).toHaveBeenCalledTimes(1)
  })

  it('a client whose ledger cannot be read fails alone: no model call, no send, others go on', async () => {
    const d = deps({
      prepare: vi.fn(async (id: string): Promise<PreparedWeekly> =>
        id === A ? { ok: false, clientId: A, error: '读库出错', prepareMs: 3 } : prepared(id)),
    })
    const out = await handler(createAudienceWeeklyFunction(d))({ event: cronEvent, step: step() })
    expect(out.failures).toEqual([`${A}:读库出错`])
    expect(out.clients.map((c) => c.client_id)).toEqual([A, B])
    expect(out.clients[0]).toMatchObject({ ok: false, delivery: 'not_sent', prepare_ms: 3 })
    expect(vi.mocked(d.ask).mock.calls).toHaveLength(1)
    expect(vi.mocked(d.finish).mock.calls).toHaveLength(1)
    expect(vi.mocked(d.finishRun).mock.calls[0][0]).toMatchObject({ completed: 1, failed: 1 })
  })

  it('an incomplete ledger skips the model step entirely (no model call, no cost), and still sends', async () => {
    const partial = (id: string): PreparedWeeklyOk => {
      const p = prepared(id)
      return { ...p, ledger: { ...p.ledger, adsetScope: 'partial' } }
    }
    const d = deps({ prepare: vi.fn(async (id: string): Promise<PreparedWeekly> => (id === A ? partial(id) : prepared(id))) })
    const s = step()
    await handler(createAudienceWeeklyFunction(d))({ event: cronEvent, step: s })
    expect(s.run.mock.calls.map((c) => c[0])).toEqual([
      'start-run', `ledger-${A}`, `send-${A}`, `ledger-${B}`, `model-${B}`, `send-${B}`, 'finish-run',
    ])
    expect(vi.mocked(d.ask).mock.calls).toHaveLength(1)
    expect(vi.mocked(d.finish).mock.calls[0][1]).toEqual({ text: null, costUsd: 0, error: null })
  })

  it('a message that did not go out counts as a failure in the run log', async () => {
    const d = deps({
      finish: vi.fn(async (p: PreparedWeeklyOk): Promise<AudienceClientRun> => ({
        ...finished(p.clientId, false), ok: false, error: '消息没推出去：no_chat_ids', delivery: 'no_chat_ids',
      })),
    })
    const out = await handler(createAudienceWeeklyFunction(d))({ event: cronEvent, step: step() })
    expect(out.failures).toEqual([`${A}:消息没推出去：no_chat_ids`, `${B}:消息没推出去：no_chat_ids`])
    expect(vi.mocked(d.finishRun).mock.calls[0][0]).toMatchObject({ completed: 0, failed: 2 })
  })

  it('parseClientIds keeps only real uuids, deduped', () => {
    expect(parseClientIds(` ${A} , junk, ${A} ,${B}`)).toEqual([A, B])
    expect(parseClientIds(undefined)).toEqual([])
  })

  it('requestFromEvent defaults to rehearsal and honours dry_run false', () => {
    expect(requestFromEvent({}, [A])).toEqual({ ids: [A], dryRun: true, note: null })
    expect(requestFromEvent({ dry_run: false }, [A])).toEqual({ ids: [A], dryRun: false, note: null })
  })
})
