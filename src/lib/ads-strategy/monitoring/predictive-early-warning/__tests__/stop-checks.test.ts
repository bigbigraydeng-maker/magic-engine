import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountStatusRow } from '@/lib/ads-strategy/account-status'

const m = vi.hoisted(() => ({ accounts: vi.fn(), statusRows: vi.fn() }))
vi.mock('@/lib/meta/client-ad-accounts', () => ({ getClientAdAccounts: m.accounts }))
vi.mock('@/lib/ads-strategy/account-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ads-strategy/account-status')>()),
  loadAccountStatusRows: m.statusRows,
}))

import { runPredictiveEarlyWarning } from '../run'
import type { EarlyWarningState } from '../state'

const CLIENT = 'client-a'
const TZ = 'Pacific/Auckland'

interface World {
  leadsConfig: unknown
  state: EarlyWarningState
  rows: AccountStatusRow[]
  narratives: Array<Record<string, unknown>>
  captures: Array<{ ad_account_id: string; captured_at: string }>
}
let w: World
let sent: string[]

/** Database double: only the reads these checks make. Every write is recorded so the test can prove there are none. */
function fakeDb(writes: string[]) {
  const rows = (table: string): unknown[] => {
    if (table === 'clients') return [{ id: CLIENT, name: 'Demo', leads_config: w.leadsConfig }]
    if (table === 'cron_run_logs') return [{ summary: { earlyWarning: { state: w.state } } }]
    if (table === 'ad_health_narratives') return w.narratives
    if (table === 'ad_snapshot_captures') return w.captures
    return []
  }
  return {
    from(table: string) {
      const result = () => ({ data: rows(table), error: null })
      const q = {
        select: () => q, not: () => q, order: () => q, eq: () => q, in: () => q, gte: () => q,
        limit: async () => result(),
        then: (ok: (r: unknown) => unknown) => Promise.resolve(result()).then(ok),
        update: () => { writes.push(table); return q },
        upsert: () => { writes.push(table); return q },
        insert: () => { writes.push(table); return q },
      }
      return q
    },
  } as never
}

const statusRow = (capturedAt: string, status: number | null): AccountStatusRow => ({
  ad_account_id: 'act_111', entity_name: 'Main account', account_status: status,
  timezone_name: TZ, capture_reason: 'changed', captured_at: capturedAt,
})

const telegram = vi.fn(async (_: string[], text: string) => { sent.push(text); return 'sent' as const })
const channels = () => ({ email: vi.fn(async () => 'sent' as const), telegram })

/** One cron round with no live ad set at all (the stopped-ads case), then carry its state into the next round. */
async function round(nowIso: string) {
  const writes: string[] = []
  const r = await runPredictiveEarlyWarning(fakeDb(writes), new Date(nowIso), [], channels())
  expect(writes).toEqual([])
  w.state = JSON.parse(JSON.stringify(r.state))
  return r
}

beforeEach(() => {
  vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '42')
  sent = []
  telegram.mockClear()
  telegram.mockImplementation(async (_: string[], text: string) => { sent.push(text); return 'sent' as const })
  w = { leadsConfig: { ads_predictive_early_warning: true }, state: {}, rows: [], narratives: [], captures: [] }
  m.accounts.mockReset()
  m.accounts.mockResolvedValue([{ adAccountId: 'act_111', label: null, isPrimary: true }])
  m.statusRows.mockImplementation(async () => [...w.rows].sort((a, b) => (a.captured_at < b.captured_at ? 1 : -1)))
})

describe('account_not_active', () => {
  beforeEach(() => {
    w.rows = [statusRow('2026-11-30T10:00:00Z', 1), statusRow('2026-11-30T18:25:00Z', 3)] // 3 at 12-01 07:25 NZDT
  })

  it('fires once per account-day with the plain meaning and since when', async () => {
    await round('2026-11-30T19:00:00Z') // 08:00 NZDT
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('广告账户「Main account」需要付款，广告不会再花钱')
    expect(sent[0]).toContain('从 12-01 07:25（账户时间）起')
    await round('2026-11-30T19:10:00Z')
    expect(sent).toHaveLength(1)
  })

  it('reminds again on the next account-day if still not active', async () => {
    await round('2026-11-30T19:00:00Z')
    await round('2026-12-01T19:00:00Z') // 12-02 08:00 NZDT
    expect(sent).toHaveLength(2)
  })

  it('quiet hours: nothing at night, the first daytime round sends', async () => {
    const night = await round('2026-11-30T18:30:00Z') // 07:30 NZDT
    expect(sent).toEqual([])
    expect(night.alerts).toBe(0)
    await round('2026-11-30T19:00:00Z')
    expect(sent).toHaveLength(1)
  })

  it('switch off: nothing is read or sent', async () => {
    w.leadsConfig = {}
    await round('2026-11-30T19:00:00Z')
    expect(sent).toEqual([])
    expect(m.accounts).not.toHaveBeenCalled()
  })

  it('one recovery line after an alert that day, and only one', async () => {
    await round('2026-11-30T19:00:00Z')
    w.rows.push(statusRow('2026-12-01T01:00:00Z', 1)) // 14:00 NZDT
    await round('2026-12-01T01:10:00Z')
    await round('2026-12-01T01:20:00Z')
    expect(sent).toHaveLength(2)
    expect(sent[1]).toContain('广告账户「Main account」恢复了')
  })

  it('no recovery line when nothing was alerted that day', async () => {
    w.rows = [statusRow('2026-11-30T10:00:00Z', 1)]
    await round('2026-12-01T01:10:00Z')
    expect(sent).toEqual([])
  })

  it('an undelivered alert is not remembered and is tried again', async () => {
    telegram.mockImplementation(async () => 'send_failed' as never)
    const r = await round('2026-11-30T19:00:00Z')
    expect([r.alerts, r.undelivered]).toEqual([0, 1])
    telegram.mockImplementation(async (_: string[], text: string) => { sent.push(text); return 'sent' as const })
    await round('2026-11-30T19:10:00Z')
    expect(sent).toHaveLength(1)
  })

  it('stale status (last read older than 36 hours) is not announced', async () => {
    w.rows = [statusRow('2026-11-27T18:25:00Z', 3)] // read 3 days before the round, nothing since
    await round('2026-11-30T19:00:00Z')
    expect(sent).toEqual([])
  })

  it('an old status row still counts when ME read the account recently (rows are written on change)', async () => {
    w.rows = [statusRow('2026-11-27T18:25:00Z', 3)]
    w.captures = [{ ad_account_id: 'act_111', captured_at: '2026-11-30T18:00:00Z' }]
    await round('2026-11-30T19:00:00Z')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('需要付款')
  })

  it('unknown status codes are shown as the number', async () => {
    w.rows = [statusRow('2026-11-30T18:25:00Z', 42)]
    await round('2026-11-30T19:00:00Z')
    expect(sent[0]).toContain('状态码 42')
  })
})

describe('daily_health_alert', () => {
  const narrative = (insightDate: string, verdict: string) => ({
    insight_date: insightDate, overall_verdict: verdict, headline: '1 条广告该动手了,0 条要留意',
    payload: { campaigns: [
      { verdict: 'healthy', campaign_name: 'Fine', headline: 'ok' },
      { verdict: 'alert', campaign_name: 'Tired campaign', headline: '点击率掉了一半', prescription: { title: '换一批新素材' } },
    ] },
  })

  beforeEach(() => { w.rows = [statusRow('2026-11-20T00:00:00Z', 1)] })

  it('sends the headline, the first alert campaign and its prescription, once per insight date', async () => {
    w.narratives = [narrative('2026-11-30', 'alert')]
    await round('2026-11-30T20:00:00Z') // 12-01 09:00 NZDT
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('1 条广告该动手了')
    expect(sent[0]).toContain('「Tired campaign」：点击率掉了一半')
    expect(sent[0]).toContain('建议：换一批新素材')
    await round('2026-11-30T20:10:00Z')
    await round('2026-12-01T20:00:00Z') // next account-day, same narrative still the latest
    expect(sent).toHaveLength(1)
  })

  it('silent when the latest narrative is not an alert, or is stale', async () => {
    w.narratives = [narrative('2026-11-30', 'watch')]
    await round('2026-11-30T20:00:00Z')
    w.narratives = [narrative('2026-11-20', 'alert')]
    await round('2026-11-30T20:10:00Z')
    expect(sent).toEqual([])
  })

  it('quiet hours and switch off', async () => {
    w.narratives = [narrative('2026-11-30', 'alert')]
    await round('2026-11-30T10:30:00Z') // 23:30 NZDT
    w.leadsConfig = { ads_predictive_early_warning: false }
    await round('2026-11-30T20:00:00Z')
    expect(sent).toEqual([])
  })
})

/**
 * Replay of 2026-12-01: Meta status went to 3 (payment needed) at 07:01 NZDT, ME's snapshot saw it at 07:25.
 * Database and Telegram sender are doubles; the shapes follow the incident record, not a live read.
 */
describe('replay: payment needed at 07:25, rounds every 10 minutes', () => {
  it('first daytime round (08:00) sends exactly one message, nothing before or after that day', async () => {
    w.rows = [statusRow('2026-11-30T09:00:00Z', 1), statusRow('2026-11-30T18:25:00Z', 3)]
    const startMs = Date.parse('2026-11-30T18:30:00Z') // 07:30 NZDT
    const sentAt: string[] = []
    for (let i = 0; i < 18; i++) { // 07:30 -> 10:20 NZDT
      const iso = new Date(startMs + i * 600_000).toISOString()
      const before = sent.length
      await round(iso)
      if (sent.length > before) sentAt.push(iso)
    }
    expect(sentAt).toEqual(['2026-11-30T19:00:00.000Z']) // 08:00 NZDT
    expect(sent[0].split('\n')[0]).toBe('⚠️ Demo 广告：广告账户「Main account」需要付款，广告不会再花钱')
  })
})
