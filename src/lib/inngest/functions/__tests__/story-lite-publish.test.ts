/**
 * The ten-minute story sweep function: wiring and run-log behaviour. The sweep's own rules are covered in
 * `social/story-lite/__tests__/sender.test.ts`; here the sweep runs over an empty store so only scheduling,
 * retries and the run log are on trial.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { autoAuthorizeFailures, createStoryLitePublishFunction, storySweepLogSummary, STORY_LITE_PUBLISH_CRON, STORY_LITE_PUBLISH_FUNCTION_ID, STORY_LITE_PUBLISH_JOB, type AutoAuthorizeStepResult } from '../story-lite-publish'
import { runStoryAutoAuthorize, type AutoAuthorizeSummary } from '@/lib/social/story-lite/auto-authorize'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import * as storyReconcile from '@/lib/social/story-publish-reconcile'
import { CLOUD_FN_PREFIX } from '../../client'
import { CRON_REGISTRY } from '@/lib/cron/registry'
import { InMemoryLiteStore } from '@/lib/social/story-lite/in-memory-store'
import { DEFAULT_SWEEP_CONFIG, type SenderDeps, type SweepSummary } from '@/lib/social/story-lite/sender'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

type Fn = ReturnType<typeof createStoryLitePublishFunction>
const optsOf = (fn: Fn) =>
  (fn as unknown as {
    opts: { id?: string; triggers?: { cron?: string }[]; retries?: number; concurrency?: { limit?: number } }
  }).opts
const handlerOf = (fn: Fn) => (fn as unknown as { fn: (args: unknown) => Promise<unknown> }).fn
const fakeStep = () => ({ run: vi.fn(async (_id: string, fn: () => Promise<unknown> | unknown) => fn()) })

function depsWith(store: InMemoryLiteStore): SenderDeps {
  return {
    now: new Date('2026-10-12T00:00:00Z'),
    store,
    switches: { live: false, clientIds: [] },
    config: DEFAULT_SWEEP_CONFIG,
    checkFile: async () => 'OK', blockedItems: async () => new Map(),
    getPageToken: async () => null,
    publish: async () => {
      throw new Error('publish must never be called in rehearsal')
    },
    emit: async () => undefined,
  }
}

function build(store: InMemoryLiteStore, extra: {
  reconcileEnabled?: () => boolean
  now?: () => Date
  autoAuthorize?: (now: Date) => Promise<AutoAuthorizeSummary>
} = {}) {
  const startRun = vi.fn(async () => 'run-1')
  const finishRun = vi.fn(async (_input: {
    runId: string
    startedAt: number
    summary?: SweepSummary
    error?: string
    reconcileEmit?: { ok: boolean; error?: string } | null
    autoAuthorize?: AutoAuthorizeStepResult | null
  }) => undefined)
  const fn = createStoryLitePublishFunction({ buildDeps: () => depsWith(store), startRun, finishRun, ...extra })
  return { fn, startRun, finishRun }
}

describe('story-lite-publish backfill emit', () => {
  const listMissing = vi.spyOn(storyReconcile, 'listUnregisteredSentStories')

  beforeEach(() => {
    vi.mocked(sendInngestEvent).mockReset()
    vi.mocked(sendInngestEvent).mockResolvedValue({ event_ids: ['evt-1'] })
    listMissing.mockClear()
  })

  it('switch off: no reconcile event and the sweep steps stay the same', async () => {
    const { fn } = build(new InMemoryLiteStore())
    const step = fakeStep()
    await handlerOf(fn)({ step })
    expect(step.run.mock.calls.map((c) => c[0])).toEqual(['start-run', 'sweep', 'finish-run'])
    expect(sendInngestEvent).not.toHaveBeenCalled()
    expect(listMissing).not.toHaveBeenCalled()
    const summary = storySweepLogSummary({ records: [], staleExpired: [], counts: { SENT: 1 } }, null)
    expect(summary).not.toHaveProperty('reconcile_emit')
    expect(storySweepLogSummary({ records: [], staleExpired: [], counts: {} }, { ok: false, error: 'network down' })).toMatchObject({
      reconcile_emit: { ok: false, error: 'network down' },
    })
  })

  it('T12 switch on: one event after the sweep, backfill itself is not called, a failed send leaves the sweep result', async () => {
    const now = new Date('2026-11-02T07:33:00.000Z')
    const { fn, finishRun } = build(new InMemoryLiteStore(), {
      reconcileEnabled: () => true,
      now: () => now,
    })
    const step = fakeStep()
    await expect(handlerOf(fn)({ step })).resolves.toEqual({})
    expect(step.run.mock.calls.map((c) => c[0])).toEqual(['start-run', 'sweep', 'emit-story-reconcile', 'finish-run'])
    expect(sendInngestEvent).toHaveBeenCalledTimes(1)
    expect(vi.mocked(sendInngestEvent).mock.calls[0][0]).toMatchObject({
      id: 'story-reconcile:202611020730',
      name: 'social/story.publish_actions.reconcile_due',
      data: { triggered_at: '2026-11-02T07:33:00.000Z' },
    })
    expect(listMissing).not.toHaveBeenCalled()
    expect(finishRun.mock.calls[0][0].error).toBeUndefined()
    expect(finishRun.mock.calls[0][0].summary).toMatchObject({ records: [], staleExpired: [] })

    vi.mocked(sendInngestEvent).mockRejectedValueOnce(new Error('network down'))
    const again = build(new InMemoryLiteStore(), { reconcileEnabled: () => true, now: () => now })
    await expect(handlerOf(again.fn)({ step: fakeStep() })).resolves.toEqual({})
    expect(again.finishRun.mock.calls[0][0].error).toBeUndefined()
    expect(again.finishRun.mock.calls[0][0].summary).toMatchObject({ records: [] })
    expect(again.finishRun.mock.calls[0][0].reconcileEmit).toEqual({ ok: false, error: 'network down' })
  })

  it('a failed sweep does not emit a backfill event', async () => {
    const store = new InMemoryLiteStore()
    store.listLivePacks = async () => { throw new Error('db down') }
    const { fn, finishRun } = build(store, { reconcileEnabled: () => true })
    await expect(handlerOf(fn)({ step: fakeStep() })).rejects.toThrow('db down')
    expect(sendInngestEvent).not.toHaveBeenCalled()
    expect(finishRun.mock.calls[0][0]).toMatchObject({ error: 'db down' })
  })
})

describe('story-lite-publish function', () => {
  it('🔴 is scheduled every ten minutes in New Zealand time, never retries, never overlaps', () => {
    const { fn } = build(new InMemoryLiteStore())
    const opts = optsOf(fn)
    expect(opts.id).toBe(`${CLOUD_FN_PREFIX}story-lite-publish`)
    expect(opts.triggers?.[0]?.cron).toBe(STORY_LITE_PUBLISH_CRON)
    expect(STORY_LITE_PUBLISH_CRON).toBe('TZ=Pacific/Auckland */20 * * * *')
    expect(opts.retries).toBe(0)
    expect(opts.concurrency?.limit).toBe(1)
  })

  it('🔴 cron 登记表里有它：由 Inngest 调度、写运行记录，周期跟上面的常量是同一个（去掉 TZ 前缀）——没登记 = 它哪天安静地不跑时没人喊', () => {
    const entry = CRON_REGISTRY.find(e => e.jobName === STORY_LITE_PUBLISH_JOB)
    expect(entry).toMatchObject({ scheduler: 'inngest', logsRuns: true, service: `inngest:${STORY_LITE_PUBLISH_FUNCTION_ID}` })
    expect(entry?.schedule).toBe(STORY_LITE_PUBLISH_CRON.replace(/^TZ=\S+\s+/, ''))
  })

  it('runs the sweep inside steps and closes the run log with the summary', async () => {
    const { fn, startRun, finishRun } = build(new InMemoryLiteStore())
    const step = fakeStep()
    const out = await handlerOf(fn)({ step })

    expect(startRun).toHaveBeenCalledTimes(1)
    expect(step.run.mock.calls.map((c) => c[0])).toEqual(['start-run', 'sweep', 'finish-run'])
    expect(finishRun).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0]).toMatchObject({ runId: 'run-1' })
    expect(finishRun.mock.calls[0][0].summary).toMatchObject({ records: [], staleExpired: [] })
    expect(out).toEqual({})
  })

  it('🔴 a sweep that breaks half way hands what it already recorded to the run log', async () => {
    const store = new InMemoryLiteStore()
    const pack = (id: string) => ({ id, client_id: 'c' }) as never
    store.listLivePacks = async () => [pack('p1'), pack('p2')]
    store.getItems = async (packId) => {
      if (packId === 'p2') throw new Error('db blip')
      return [{ item_id: 'i1', pack_id: 'p1', client_id: 'c', status: 'PENDING', slot_at: '2099-01-01T00:00:00Z' }] as never
    }
    const { fn, finishRun } = build(store)
    await expect(handlerOf(fn)({ step: fakeStep() })).rejects.toThrow('db blip')
    expect((finishRun.mock.calls[0][0] as { partialRecords?: unknown[] }).partialRecords).toMatchObject([{ item_id: 'i1' }])
  })

  it('🔴 a database error with an empty message is still an error, never a completed run', async () => {
    const store = new InMemoryLiteStore()
    store.listLivePacks = async () => [{ id: 'p1', client_id: 'c' }] as never
    store.getItems = async () => { throw { message: '' } }
    const { fn, finishRun } = build(store)
    await expect(handlerOf(fn)({ step: fakeStep() })).rejects.toThrow('UNKNOWN_ERROR')
    expect(finishRun.mock.calls[0][0].error).toBe('UNKNOWN_ERROR')
  })

  it('🔴 a failing sweep closes the run log with the error FIRST, then fails the run loudly', async () => {
    const store = new InMemoryLiteStore()
    store.listLivePacks = async () => {
      throw new Error('db down')
    }
    const { fn, finishRun } = build(store)
    await expect(handlerOf(fn)({ step: fakeStep() })).rejects.toThrow('story-lite-publish sweep failed: db down')
    expect(finishRun).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0]).toMatchObject({ runId: 'run-1', error: 'db down' })
    expect(finishRun.mock.calls[0][0].summary).toBeUndefined()
  })
})

describe('story-lite-publish automatic authorisation step', () => {
  const summary: AutoAuthorizeSummary = {
    killed: false,
    clients: 1,
    records: [{ client_id: 'c', pack_id: 'p', outcome: 'AUTHORIZED', reason: null, notify: 'sent' }],
  }

  it('runs before the sweep and its record lands in the run log', async () => {
    const autoAuthorize = vi.fn(async () => summary)
    const { fn, finishRun } = build(new InMemoryLiteStore(), { autoAuthorize })
    const step = fakeStep()
    await handlerOf(fn)({ step })
    expect(step.run.mock.calls.map((c) => c[0])).toEqual(['start-run', 'auto-authorize', 'sweep', 'finish-run'])
    expect(autoAuthorize).toHaveBeenCalledTimes(1)
    expect(finishRun.mock.calls[0][0].autoAuthorize).toEqual({ ok: true, summary })
    expect(storySweepLogSummary({ records: [], staleExpired: [], counts: {} }, null, { ok: true, summary })).toMatchObject({
      auto_authorize: { ok: true, summary },
    })
  })

  it('🔴 a failing authorisation pass is recorded and the sweep still runs', async () => {
    const autoAuthorize = vi.fn(async () => { throw new Error('clients unreadable') })
    const { fn, finishRun } = build(new InMemoryLiteStore(), { autoAuthorize })
    const step = fakeStep()
    await expect(handlerOf(fn)({ step })).resolves.toEqual({})
    expect(step.run.mock.calls.map((c) => c[0])).toEqual(['start-run', 'auto-authorize', 'sweep', 'finish-run'])
    expect(finishRun.mock.calls[0][0].autoAuthorize).toEqual({ ok: false, error: 'clients unreadable' })
    expect(finishRun.mock.calls[0][0].error).toBeUndefined()
  })

  it('🔴 every authorisation error counts as a failure in the run log (never only buried in the summary)', () => {
    const rec = (outcome: AutoAuthorizeSummary['records'][number]['outcome']) => ({ client_id: 'c', pack_id: 'p', outcome, reason: null, notify: null })
    const withRecords = (outcomes: Array<AutoAuthorizeSummary['records'][number]['outcome']>): AutoAuthorizeStepResult => ({
      ok: true, summary: { killed: false, clients: 1, records: outcomes.map(rec) },
    })
    expect(autoAuthorizeFailures(null)).toBe(0)
    expect(autoAuthorizeFailures(withRecords(['AUTHORIZED', 'HELD', 'SKIPPED', 'HELD_REPORTED_BEFORE']))).toBe(0)
    expect(autoAuthorizeFailures(withRecords(['ERROR', 'AUTHORIZED', 'ERROR']))).toBe(2)
    expect(autoAuthorizeFailures({ ok: false, error: 'clients unreadable' })).toBe(1)
  })
})

describe('story-lite-publish rehearsal: an automatically authorised week flows into the same sweep', () => {
  it('🔴 opted-in client: the pack is authorised by the system, the due item is checked in rehearsal, nothing is published', async () => {
    const now = new Date('2026-12-14T19:28:00.000Z')
    const store = new InMemoryLiteStore()
    store.seedClient('client-a', { facebook_page_id: '1234567890', client_status: 'active' })
    const item = (id: string, minutes: number) => ({
      item_id: id, channel: 'facebook_story' as const, slot_at: new Date(now.getTime() + minutes * 60_000).toISOString(),
      media_kind: 'image' as const, media_url: `https://cdn.example.com/${id}.jpg`, media_sha256: 'a'.repeat(64),
      text_line: `Story ${id}`, account_id: '1234567890', source_ref: 'https://example.com/source',
    })
    await store.insertPack({ id: 'p1', client_id: 'client-a', title: 'Week', now }, [item('due', 2), item('later', 60 * 24 * 3)])
    const notify = vi.fn(async () => 'sent')
    const publish = vi.fn(async () => ({ postId: 'never' }))
    const fn = createStoryLitePublishFunction({
      buildDeps: () => ({ ...depsWith(store), now, publish }),
      startRun: async () => 'run-1',
      finishRun: async () => undefined,
      autoAuthorize: () => runStoryAutoAuthorize({
        now,
        killed: false,
        listClients: async () => [{ id: 'client-a', name: 'Client A', calendarConfig: { story_auto_authorize: { enabled: true, basis: 'PM said so' } } }],
        ports: { store, adminEmails: { has: () => false }, checkFile: async () => 'OK', blockedItems: async () => new Map(), sendEvent: async () => undefined },
        notify,
        storyPageHref: () => 'https://app.example.com/story',
      }),
    })

    const counts = await handlerOf(fn)({ step: fakeStep() })

    expect(store.allPacks()[0].authorized_by_email).toBe('system:story-auto-authorize')
    expect(counts).toMatchObject({ DRY_RUN: 1 })
    expect(publish).not.toHaveBeenCalled()
    expect(store.allItems().map((i) => [i.item_id, i.status])).toEqual([['due', 'PENDING'], ['later', 'PENDING']])
    expect(notify).toHaveBeenCalledTimes(1)
  })
})
