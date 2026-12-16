/**
 * Tests for the reel scheduled go-public Inngest function. The executor
 * (`runScheduledPromote`) is stubbed through `runOne`; only the wiring is on trial.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  createReelScheduledFunction,
  DEFAULT_PUBLISH_HOUR,
  nzHour,
  publishHourOf,
  REEL_SCHEDULED_CRON,
  REEL_SCHEDULED_EVENT,
  REEL_SCHEDULED_FUNCTION_ID,
  type ReelScheduledDeps,
} from '../cloud-reel-scheduled-go-public'
import { CLOUD_FN_PREFIX } from '../../client'
import type { ScheduledResult } from '@/lib/factory/publish/promote/scheduled-action'
import type { StandingArmResult } from '@/lib/factory/publish/promote/scheduled-standing-authorize'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

type Fn = ReturnType<typeof createReelScheduledFunction>

const optsOf = (fn: Fn) =>
  Reflect.get(fn, 'opts') as {
    id?: string
    triggers?: { cron?: string; event?: string }[]
    retries?: number
    concurrency?: { limit?: number }
  }

const handlerOf = (fn: Fn) =>
  Reflect.get(fn, 'fn') as (args: { event: unknown; step: unknown }) => Promise<unknown>

const fakeStep = () => ({
  run: vi.fn(async (_id: string, fn: () => Promise<unknown> | unknown) => fn()),
})

const okResult = (orderId: string): ScheduledResult => ({
  order_id: orderId,
  outcome: 'published',
  reason: 'published',
  needs_person: false,
})

const armed = (orderId: string): StandingArmResult => ({
  order_id: orderId, outcome: 'armed', reason: 'all_gates_pass', publish_on: '2026-11-09', needs_person: false,
})
const STANDING = { reel_auto_authorize: { enabled: true, basis: 'owner approved auto release' } }
const ON = { WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }
type Calls<T extends unknown[]> = { mock: { calls: T[] } }

function makeDeps(
  env: Record<string, string | undefined>,
  over: Partial<ReelScheduledDeps> = {},
): ReelScheduledDeps {
  return {
    env: () => env,
    now: () => new Date('2026-11-09T05:00:00Z'),
    listClients: vi.fn(async () => [
      { id: 'c1', config: {} },
      { id: 'c2', config: {} },
    ]),
    loadDueOrderIds: vi.fn(async (clientId: string) =>
      clientId === 'c1' ? ['o1', 'o2'] : ['o3'],
    ),
    runOne: vi.fn(async (orderId: string) => okResult(orderId)),
    listArmCandidates: vi.fn(async () => ['a1']),
    standingNow: vi.fn(async () => true),
    faceWaiverNow: vi.fn(async () => null),
    armOne: vi.fn(async (orderId: string): Promise<StandingArmResult> => armed(orderId)),
    startRun: vi.fn(async () => 'run-1'),
    finishRun: vi.fn(async () => undefined),
    ...over,
  }
}

const cronEvent = { name: 'inngest/scheduled.timer', data: {} }
const dueEvent = (data: Record<string, unknown>) => ({ name: REEL_SCHEDULED_EVENT, data })

describe('reel-scheduled-go-public function', () => {
  it('🔴 is registered with the cron and event triggers, never retries, serialises globally', () => {
    const fn = createReelScheduledFunction(makeDeps({}))
    const opts = optsOf(fn)
    expect(opts.id).toBe(`${CLOUD_FN_PREFIX}reel-scheduled-go-public`)
    expect(opts.id).toBe(REEL_SCHEDULED_FUNCTION_ID)
    expect(opts.triggers?.[0]?.cron).toBe(REEL_SCHEDULED_CRON)
    expect(REEL_SCHEDULED_CRON).toBe('TZ=Pacific/Auckland 2 * * * *')
    expect(opts.triggers?.[1]?.event).toBe(REEL_SCHEDULED_EVENT)
    expect(REEL_SCHEDULED_EVENT).toBe('social/reel.scheduled_go_public.due')
    expect(opts.retries).toBe(0)
    expect(opts.concurrency?.limit).toBe(1)
  })

  it('🔴 switch off: cron writes a disabled receipt and calls neither loadDueOrderIds nor runOne', async () => {
    const deps = makeDeps({})
    const fn = createReelScheduledFunction(deps)
    const out = (await handlerOf(fn)({ event: cronEvent, step: fakeStep() })) as { status: string }
    expect(out.status).toBe('disabled')
    expect(deps.listClients).not.toHaveBeenCalled()
    expect(deps.loadDueOrderIds).not.toHaveBeenCalled()
    expect(deps.runOne).not.toHaveBeenCalled()
    expect(deps.finishRun).toHaveBeenCalledTimes(1)
  })

  it('🔴 switch on: no runOne before 18:00 NZ, runs each due id at 18:00 NZ with dryRun false', async () => {
    const env = { WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }

    const early = makeDeps(env, { now: () => new Date('2026-11-09T04:00:00Z') })
    const earlyFn = createReelScheduledFunction(early)
    await handlerOf(earlyFn)({ event: cronEvent, step: fakeStep() })
    expect(early.runOne).not.toHaveBeenCalled()

    const onTime = makeDeps(env, { now: () => new Date('2026-11-09T05:00:00Z') })
    const onTimeFn = createReelScheduledFunction(onTime)
    await handlerOf(onTimeFn)({ event: cronEvent, step: fakeStep() })
    const calls = (onTime.runOne as unknown as { mock: { calls: [string, { dryRun: boolean; executedBy: string }][] } }).mock.calls
    expect(calls.map((c) => c[0])).toEqual(['o1', 'o2', 'o3'])
    for (const [, opts] of calls) {
      expect(opts.dryRun).toBe(false)
      expect(opts.executedBy.startsWith('system:week-card:')).toBe(true)
    }
  })

  it('client config weekly_pack.publish_hour 9 → runs at 09:00 NZ', async () => {
    const env = { WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }
    const deps = makeDeps(env, {
      now: () => new Date('2026-11-08T20:00:00Z'),
      listClients: vi.fn(async () => [
        { id: 'c1', config: { weekly_loop: { enabled: true }, weekly_pack: { publish_hour: 9 } } },
      ]),
      loadDueOrderIds: vi.fn(async () => ['o1']),
    })
    const fn = createReelScheduledFunction(deps)
    await handlerOf(fn)({ event: cronEvent, step: fakeStep() })
    expect(deps.runOne).toHaveBeenCalledTimes(1)
    expect((deps.runOne as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]).toBe('o1')
  })

  it('🔴 one runOne throws → that order is a failed result with needs_person, the next order still runs', async () => {
    const env = { WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }
    const deps = makeDeps(env, {
      listClients: vi.fn(async () => [{ id: 'c1', config: {} }]),
      loadDueOrderIds: vi.fn(async () => ['o1', 'o2']),
      runOne: vi.fn(async (orderId: string) => {
        if (orderId === 'o1') throw new Error('boom')
        return okResult(orderId)
      }),
    })
    const fn = createReelScheduledFunction(deps)
    const out = (await handlerOf(fn)({ event: cronEvent, step: fakeStep() })) as {
      clients: { results: ScheduledResult[] }[]
    }
    const results = out.clients[0].results
    expect(results[0]).toMatchObject({ order_id: 'o1', outcome: 'failed', needs_person: true })
    expect(results[1]).toMatchObject({ order_id: 'o2', outcome: 'published' })
    const finish = (deps.finishRun as unknown as { mock: { calls: [{ failed: number }][] } }).mock.calls[0][0]
    expect(finish.failed).toBeGreaterThanOrEqual(1)
  })

  it('🔴 manual event with switch off → runOne called with dryRun true', async () => {
    const deps = makeDeps({})
    const fn = createReelScheduledFunction(deps)
    await handlerOf(fn)({ event: dueEvent({ clientId: 'c1' }), step: fakeStep() })
    const calls = (deps.runOne as unknown as { mock: { calls: [string, { dryRun: boolean }][] } }).mock.calls
    expect(calls.length).toBeGreaterThan(0)
    for (const [, opts] of calls) expect(opts.dryRun).toBe(true)
  })

  it('🔴 manual event with switch ON is still a practice run, and the date override reaches the lookup and the executor', async () => {
    const deps = makeDeps({ WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' })
    const fn = createReelScheduledFunction(deps)
    const out = (await handlerOf(fn)({ event: dueEvent({ clientId: 'c1', date: '2026-11-11' }), step: fakeStep() })) as {
      dry_run: boolean
      nz_date: string
      no_publish: boolean
    }
    expect(out).toMatchObject({ dry_run: true, nz_date: '2026-11-11', no_publish: true })
    expect(deps.loadDueOrderIds).toHaveBeenCalledWith('c1', '2026-11-11')
    const calls = (deps.runOne as unknown as { mock: { calls: [string, { dryRun: boolean; asOf?: string }][] } }).mock.calls
    expect(calls.length).toBe(2)
    for (const [, opts] of calls) expect(opts).toMatchObject({ dryRun: true, asOf: '2026-11-11' })
  })

  it('manual event ignores a malformed date and uses today', async () => {
    const deps = makeDeps({})
    const fn = createReelScheduledFunction(deps)
    const out = (await handlerOf(fn)({ event: dueEvent({ clientId: 'c1', date: '11/11/2026' }), step: fakeStep() })) as { nz_date: string }
    expect(out.nz_date).toBe('2026-11-09')
  })

  it('publishHourOf unit cases', () => {
    expect(publishHourOf({})).toBe(DEFAULT_PUBLISH_HOUR)
    expect(publishHourOf({ weekly_pack: { publish_hour: 7 } })).toBe(7)
    expect(publishHourOf({ weekly_pack: { publish_hour: 24 } })).toBe(DEFAULT_PUBLISH_HOUR)
    expect(publishHourOf({ weekly_pack: { publish_hour: '7' } })).toBe(DEFAULT_PUBLISH_HOUR)
  })

  it('nzHour(new Date("2026-11-09T05:00:00Z")) === 18', () => {
    expect(nzHour(new Date('2026-11-09T05:00:00Z'))).toBe(18)
  })
})

describe('Reel 常设授权接进每小时那一轮', () => {
  const twoClients = () => vi.fn(async () => [{ id: 'c1', config: STANDING }, { id: 'c2', config: {} }])

  it('🔴 开了常设授权的客户：先授权再处理当天的；只有它的到点核对认系统授权', async () => {
    const order: string[] = []
    const deps = makeDeps(ON, {
      listClients: twoClients(),
      armOne: vi.fn(async (id: string) => { order.push(`arm:${id}`); return armed(id) }),
      runOne: vi.fn(async (id: string) => { order.push(`run:${id}`); return okResult(id) }),
    })
    const out = (await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })) as {
      standing: { client_id: string; results: StandingArmResult[] }[]
    }
    expect(deps.listArmCandidates).toHaveBeenCalledTimes(1)
    expect(deps.listArmCandidates).toHaveBeenCalledWith('c1', '2026-11-09')
    expect(order[0]).toBe('arm:a1')
    expect(out.standing).toEqual([{ client_id: 'c1', face_check: { enforced: true, basis: null }, results: [armed('a1')], error: null }])
    const calls = (deps.runOne as unknown as Calls<[string, { dryRun: boolean; standing: boolean }]>).mock.calls
    expect(calls.map(([id, o]) => [id, o.standing, o.dryRun])).toEqual([
      ['o1', true, false], ['o2', true, false], ['o3', false, false],
    ])
    expect(deps.armOne).toHaveBeenCalledWith('a1', { today: '2026-11-09', dryRun: false, faceWaiver: null })
  })

  it('🔴 这一轮里开关刚被关掉 → 到点那一刻再读一次，不认系统授权', async () => {
    const deps = makeDeps(ON, { listClients: twoClients(), standingNow: vi.fn(async () => false) })
    await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })
    const calls = (deps.runOne as unknown as Calls<[string, { standing: boolean }]>).mock.calls
    for (const [, o] of calls) expect(o.standing).toBe(false)
    expect(deps.standingNow).toHaveBeenCalledWith('c1')
    expect(deps.standingNow).not.toHaveBeenCalledWith('c2')

    const broken = makeDeps(ON, { listClients: twoClients(), standingNow: vi.fn(async () => { throw new Error('db down') }) })
    await handlerOf(createReelScheduledFunction(broken))({ event: cronEvent, step: fakeStep() })
    for (const [, o] of (broken.runOne as unknown as Calls<[string, { standing: boolean }]>).mock.calls) expect(o.standing).toBe(false)
  })

  it('🔴 正脸检查的开关：授权前读一次、每条公开前再读一次；没开常设授权的客户根本不读，一律照拦', async () => {
    const deps = makeDeps(ON, { listClients: twoClients(), faceWaiverNow: vi.fn(async () => 'owner said so') })
    const out = (await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })) as { standing: { face_check: unknown }[] }
    expect(out.standing[0].face_check).toEqual({ enforced: false, basis: 'owner said so' })
    expect(deps.armOne).toHaveBeenCalledWith('a1', { today: '2026-11-09', dryRun: false, faceWaiver: 'owner said so' })
    const calls = (deps.runOne as unknown as Calls<[string, { faceWaiver: string | null }]>).mock.calls
    expect(calls.map(([id, o]) => [id, o.faceWaiver])).toEqual([['o1', 'owner said so'], ['o2', 'owner said so'], ['o3', null]])
    expect(deps.faceWaiverNow).toHaveBeenCalledTimes(3)
    expect(deps.faceWaiverNow).not.toHaveBeenCalledWith('c2')
  })

  it('🔴 开关读不到 → 当成照拦，别的照跑', async () => {
    const deps = makeDeps(ON, { listClients: twoClients(), faceWaiverNow: vi.fn(async () => { throw new Error('db down') }) })
    const out = (await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })) as { standing: { face_check: unknown; error: string | null }[] }
    expect(out.standing[0]).toMatchObject({ face_check: { enforced: true, basis: null }, error: null })
    expect(deps.armOne).toHaveBeenCalledWith('a1', { today: '2026-11-09', dryRun: false, faceWaiver: null })
    for (const [, o] of (deps.runOne as unknown as Calls<[string, { faceWaiver: string | null }]>).mock.calls) expect(o.faceWaiver).toBeNull()
  })

  it('🔴 总闸关掉 → 谁都不授权，到点核对也不认系统授权', async () => {
    const deps = makeDeps({ ...ON, REEL_AUTO_AUTHORIZE_OFF: 'true' }, { listClients: twoClients() })
    await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })
    expect(deps.listArmCandidates).not.toHaveBeenCalled()
    const calls = (deps.runOne as unknown as Calls<[string, { standing: boolean }]>).mock.calls
    for (const [, o] of calls) expect(o.standing).toBe(false)
  })

  it('🔴 到点公开的总开关没开 → 连授权也不做', async () => {
    const deps = makeDeps({}, { listClients: twoClients() })
    await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })
    expect(deps.listArmCandidates).not.toHaveBeenCalled()
    expect(deps.armOne).not.toHaveBeenCalled()
  })

  it('还没到发布钟点也先授权（排好当天和明天的）', async () => {
    const deps = makeDeps(ON, { listClients: twoClients(), now: () => new Date('2026-11-08T20:00:00Z') })
    await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })
    expect(deps.armOne).toHaveBeenCalledTimes(1)
    expect(deps.runOne).not.toHaveBeenCalled()
  })

  it('🔴 一条授权被闸拦下要人看 / 列清单出错 → 进失败清单，别的照跑', async () => {
    const deps = makeDeps(ON, {
      listClients: twoClients(),
      listArmCandidates: vi.fn(async () => ['a1', 'a2']),
      armOne: vi.fn(async (id: string): Promise<StandingArmResult> => {
        if (id === 'a1') throw new Error('boom')
        return { order_id: id, outcome: 'blocked', reason: 'review not passed', publish_on: '2026-11-09', needs_person: true }
      }),
    })
    const out = (await handlerOf(createReelScheduledFunction(deps))({ event: cronEvent, step: fakeStep() })) as { failures: string[] }
    expect(out.failures).toEqual(expect.arrayContaining(['a1:standing_failed:boom', 'a2:standing_blocked:review not passed']))
    expect(deps.runOne).toHaveBeenCalledTimes(3)

    const listFails = makeDeps(ON, { listClients: twoClients(), listArmCandidates: vi.fn(async () => { throw new Error('db down') }) })
    const out2 = (await handlerOf(createReelScheduledFunction(listFails))({ event: cronEvent, step: fakeStep() })) as { failures: string[] }
    expect(out2.failures).toContain('c1:standing:db down')
  })

  it('🔴 手动演练：只报会授权哪些，不写；到点核对按常设授权算', async () => {
    const deps = makeDeps(ON, { listClients: twoClients() })
    const out = (await handlerOf(createReelScheduledFunction(deps))({ event: dueEvent({ clientId: 'c1' }), step: fakeStep() })) as {
      dry_run: boolean; standing: unknown[]
    }
    expect(out.dry_run).toBe(true)
    expect(deps.armOne).toHaveBeenCalledWith('a1', { today: '2026-11-09', dryRun: true, faceWaiver: null })
    expect(out.standing).toHaveLength(1)
    const calls = (deps.runOne as unknown as Calls<[string, { dryRun: boolean; standing: boolean }]>).mock.calls
    for (const [, o] of calls) expect(o).toMatchObject({ dryRun: true, standing: true })

    const other = makeDeps(ON, { listClients: twoClients() })
    await handlerOf(createReelScheduledFunction(other))({ event: dueEvent({ clientId: 'c2' }), step: fakeStep() })
    expect(other.armOne).not.toHaveBeenCalled()
  })
})
