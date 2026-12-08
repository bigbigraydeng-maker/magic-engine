// @vitest-environment node
/** The hourly unattended catalogue send: sending hours, one step per client, and the run receipt. */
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

function clientDeps(sends: string[]): AutoSendDeps {
  return {
    loadConfig: async () => ({ ...DEFAULT_AUTO_CATALOGUE, mode: 'live', since: '2026-12-01T00:00:00.000Z' }),
    loadList: async () => [{ contactId: 'a', name: '', rule: 'never_called', keepWithStaff: false, why: '', leadAt: '2026-12-01T00:00:00.000Z', dials: 0,
      lastCallAt: null, lastNote: null, status: 'ready', triggerAt: '2026-12-04T00:00:00.000Z', recipient: 'a@x.co', sentLast7Days: 0, message: null }],
    send: async ({ row }) => {
      sends.push(row.contactId)
      return { status: 200, body: { ok: true, sent: true, duplicate: false, versionLabel: '2027', since: null } }
    },
  }
}

function runDeps(now: Date, sends: string[], finished: unknown[] = []): AutoCatalogueRunDeps {
  return {
    startRun: async () => undefined,
    finishRun: async (_id, _ms, opts) => { finished.push(opts) },
    listClients: async () => [CLIENT],
    timeZone: async () => 'Pacific/Auckland',
    client: clientDeps(sends),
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
    const r = await runOneClient(CLIENT, runDeps(NIGHT, sends))
    expect(r.stoppedBy).toBe('outside_sending_hours')
    expect(sends).toEqual([])
  })
})

describe('runAutoCatalogue', () => {
  it('one step per client; the run receipt counts each outcome and keeps the per-guest detail', async () => {
    const sends: string[] = []
    const finished: unknown[] = []
    const steps: string[] = []
    const out = await runAutoCatalogue({ run: async (id, fn) => { steps.push(id); return fn() } }, runDeps(DAY, sends, finished), 'run-1')
    expect(out).toEqual({ clients: 1, sent: 1 })
    expect(steps).toEqual(['log-start', 'list-clients', `client-${CLIENT}`, 'log-finish'])
    expect(sends).toEqual(['a'])
    expect(finished[0]).toMatchObject({ processed: 1, completed: 1, failed: 0, summary: { sent: 1, refused: 0 } })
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
