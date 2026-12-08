// @vitest-environment node
/** The hourly unattended catalogue send: sending hours, a plan step then one step per send, and the run receipt. */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../../client', () => ({ inngest: { createFunction: () => ({}) }, CLOUD_FN_PREFIX: 'cloud-' }))

import { DEFAULT_AUTO_CATALOGUE } from '@/lib/crm/ai-takeover/auto-send-config'
import type { AutoSendDeps } from '@/lib/crm/ai-takeover/auto-send'
import { CRM_AUTO_CATALOGUE_CRON, finishOpts, hourInZone, runAutoCatalogue, runOneClient, withinSendingHours, type AutoCatalogueRunDeps } from '../crm-auto-catalogue'
import { CRON_REGISTRY } from '@/lib/cron/registry'

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
// 2026-12-08 21:20 UTC = 10:20 on 12-09 in Auckland (NZDT, +13)
const DAY = new Date('2026-12-08T21:20:00.000Z')
// 2026-12-08 10:20 UTC = 23:20 in Auckland
const NIGHT = new Date('2026-12-08T10:20:00.000Z')

function clientDeps(sends: string[], ids: string[] = ['a'], unknownFor: string | null = null): AutoSendDeps {
  return {
    loadConfig: async () => ({ ...DEFAULT_AUTO_CATALOGUE, mode: 'live', since: '2026-12-01T00:00:00.000Z' }),
    loadList: async () => ids.map((id) => ({ contactId: id, name: '', rule: 'never_called' as const, keepWithStaff: false, why: '', leadAt: '2026-12-01T00:00:00.000Z', dials: 0,
      lastCallAt: null, lastNote: null, status: 'ready' as const, triggerAt: '2026-12-04T00:00:00.000Z', recipient: `${id}@x.co`, sentLast7Days: 0, message: null })),
    send: async ({ row }) => {
      sends.push(row.contactId)
      if (row.contactId === unknownFor) return { status: 502, body: { ok: false, sent: 'unknown', reason: 'send_failed', message: 'x' } }
      return { status: 200, body: { ok: true, sent: true, duplicate: false, versionLabel: '2027', since: null } }
    },
  }
}

function runDeps(now: Date, sends: string[], finished: unknown[] = [], ids: string[] = ['a'], unknownFor: string | null = null): AutoCatalogueRunDeps {
  return {
    startRun: async () => undefined,
    finishRun: async (_id, _ms, opts) => { finished.push(opts) },
    listClients: async () => [CLIENT],
    timeZone: async () => 'Pacific/Auckland',
    client: clientDeps(sends, ids, unknownFor),
    now: () => now,
  }
}

describe('sending hours', () => {
  it('08:00–20:00 in the client\'s own time zone', () => {
    expect(hourInZone(DAY, 'Pacific/Auckland')).toBe(10)
    expect(withinSendingHours(DAY, 'Pacific/Auckland')).toBe(true)
    expect(withinSendingHours(NIGHT, 'Pacific/Auckland')).toBe(false)
    // the same instant is 08:20 in Sydney (AEDT, +11): inside
    expect(withinSendingHours(DAY, 'Australia/Sydney')).toBe(true)
  })

  it('outside the hours nothing is read or sent', async () => {
    const sends: string[] = []
    const r = await runOneClient({ run: (_id, fn) => fn() }, CLIENT, runDeps(NIGHT, sends))
    expect(r.stoppedBy).toBe('outside_sending_hours')
    expect(sends).toEqual([])
  })
})

describe('runAutoCatalogue', () => {
  it('a plan step, then one short step per send (thirty sends in one step ran past the web front\'s 100 s)', async () => {
    const sends: string[] = []
    const finished: unknown[] = []
    const steps: string[] = []
    const out = await runAutoCatalogue({ run: async (id, fn) => { steps.push(id); return fn() } }, runDeps(DAY, sends, finished, ['a', 'b']), 'run-1')
    expect(out).toEqual({ clients: 1, sent: 2 })
    expect(steps).toEqual(['log-start', 'list-clients', `plan-${CLIENT}`, `send-${CLIENT}-a`, `send-${CLIENT}-b`, 'log-finish'])
    expect(sends).toEqual(['a', 'b'])
    expect(finished[0]).toMatchObject({ processed: 2, completed: 2, failed: 0, summary: { sent: 2, refused: 0 } })
  })

  it('an unknown outcome stops the batch: no further send steps, the rest recorded as not tried', async () => {
    const sends: string[] = []
    const steps: string[] = []
    const finished: unknown[] = []
    await runAutoCatalogue({ run: async (id, fn) => { steps.push(id); return fn() } }, runDeps(DAY, sends, finished, ['a', 'b', 'c'], 'a'), 'run-2')
    expect(sends).toEqual(['a'])
    expect(steps).not.toContain(`send-${CLIENT}-b`)
    expect(finished[0]).toMatchObject({ summary: { unknown: 1, not_tried: 2, sent: 0 } })
  })

  it('a replayed run does not send again: finished send steps come back from the runner, not from a new send', async () => {
    const sends: string[] = []
    const memo = new Map<string, unknown>()
    const step = { run: async <T,>(id: string, fn: () => Promise<T>): Promise<T> => { if (!memo.has(id)) memo.set(id, await fn()); return memo.get(id) as T } }
    const deps = runDeps(DAY, sends, [], ['a', 'b'])
    await runAutoCatalogue(step, deps, 'run-3')
    await runAutoCatalogue(step, deps, 'run-3')
    expect(sends).toEqual(['a', 'b'])
  })

  it('a client error is a failed count and an error line, not a crash', () => {
    const o = finishOpts([{ clientId: CLIENT, mode: 'live', listed: {}, chosen: 0, guests: [], stoppedBy: null, error: 'contacts: timeout' }])
    expect(o.failed).toBe(1)
    expect(o.error).toContain('contacts: timeout')
  })

  it('the registry schedule is the function\'s cron without the time-zone prefix', () => {
    const entry = CRON_REGISTRY.find((e) => e.jobName === 'crm-auto-catalogue')
    expect(entry?.schedule).toBe(CRM_AUTO_CATALOGUE_CRON.replace(/^TZ=\S+\s+/, ''))
  })
})
