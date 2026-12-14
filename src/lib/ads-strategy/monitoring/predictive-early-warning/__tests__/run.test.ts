import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ pacing: vi.fn(), capFacts: vi.fn(), capNotice: vi.fn(), outcome: vi.fn() }))
vi.mock('@/lib/ads-strategy/intraday-spend/db', () => ({ readClientPacing: m.pacing }))
vi.mock('@/lib/ads-strategy/circuit-cap-facts', () => ({ loadClientCapFacts: m.capFacts }))
vi.mock('@/lib/ads-strategy/monitoring/spend-cap-notice', () => ({ evaluateDailySpendOverCapNotice: m.capNotice }))
vi.mock('@/lib/ads-strategy/portfolio/outcome-config', () => ({ loadOutcomeConfig: m.outcome }))

import { runPredictiveEarlyWarning } from '../run'
import type { EarlyWarningState } from '../state'

const CLIENT = 'client-a'
const NOON = new Date('2026-11-29T23:30:00Z') // 12:30 NZDT on the 30th
const DAY = '2026-11-30'

interface World {
  leadsConfig: unknown
  insights: Array<Record<string, unknown>>
  state: EarlyWarningState
  stateError: boolean
  targetMajor: number | null
  writes: string[]
}
let w: World

function fakeDb() {
  const rows = (table: string, f: Record<string, unknown>) => {
    if (table === 'clients') return [{ name: 'Demo', leads_config: w.leadsConfig }]
    if (table === 'cron_run_logs') return [{ summary: { earlyWarning: { state: w.state } } }]
    if (table === 'ad_strategy_configs') return [{ target_cost_per_primary: w.targetMajor }]
    if (table !== 'ad_daily_insights') return []
    return w.insights.filter((r) => Object.entries(f).every(([k, v]) =>
      k === 'gte' ? String(r.insight_date) >= String(v) : k === 'lte' ? String(r.insight_date) <= String(v)
        : k === 'client_id' ? true : Array.isArray(v) ? v.includes(r[k]) : r[k] === v))
  }
  return {
    from(table: string) {
      const f: Record<string, unknown> = {}
      const result = () => table === 'cron_run_logs' && w.stateError
        ? { data: null, error: { message: 'down' } } : { data: rows(table, f), error: null }
      const q = {
        select: () => q, not: () => q, order: () => q,
        limit: async () => result(),
        eq: (k: string, v: unknown) => { f[k] = v; return q },
        in: (k: string, v: unknown) => { f[k] = v; return q },
        gte: (_: string, v: unknown) => { f.gte = v; return q },
        lte: (_: string, v: unknown) => { f.lte = v; return q },
        maybeSingle: async () => ({ ...result(), data: result().data?.[0] ?? null }),
        then: (ok: (r: unknown) => unknown) => Promise.resolve(result()).then(ok),
        update: () => { w.writes.push(`update ${table}`); return q },
        upsert: () => { w.writes.push(`upsert ${table}`); return q },
        insert: () => { w.writes.push(`insert ${table}`); return q },
      }
      return q
    },
  } as never
}

const day = (d: string, spend: number, leads: number) => ['adset', 'campaign'].map((level) => ({
  level, entity_id: level === 'adset' ? 'as1' : 'c1', entity_name: `${level} name`, insight_date: d, spend, leads, messaging_conversations: 0,
}))
const snap = (spendMajor: number, leads: number) => [{
  clientId: CLIENT, adAccountId: 'act_1', accountDay: DAY, adsetId: 'as1', campaignId: 'c1', spendMajor, leads, messaging: 0, currency: 'NZD',
}]
const pace = (over: Record<string, unknown> = {}) => ({
  clientOverCap: false, capMajor: null, forecastMajor: null, currency: 'NZD',
  accounts: [{ adAccountId: 'act_1', accountDay: DAY, timezone: 'Pacific/Auckland', spendMajor: 65, priorMedianMajor: 70, ...over }],
})
let sent: string[]
const telegram = vi.fn(async (_: string[], text: string) => { sent.push(text); return 'sent' as const })
const channels = () => ({ email: vi.fn(async () => 'sent' as const), telegram })
const go = (spend = 65, leads = 3, now = NOON) => runPredictiveEarlyWarning(fakeDb(), now, snap(spend, leads), channels())

beforeEach(() => {
  vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '42')
  sent = []
  telegram.mockClear()
  telegram.mockImplementation(async (_: string[], text: string) => { sent.push(text); return 'sent' as const })
  w = {
    leadsConfig: { ads_predictive_early_warning: true, ads_predictive_early_warning_config: { min_spend_major: 60, over_pct: 140, baseline_days: 3 } },
    insights: [...day('2026-11-27', 173.51, 14), ...day('2026-11-28', 258.17, 19), ...day('2026-11-29', 261.48, 19)],
    state: {}, stateError: false, targetMajor: null, writes: [],
  }
  m.pacing.mockResolvedValue(pace())
  m.capFacts.mockResolvedValue({})
  m.capNotice.mockReturnValue({ alert: false })
  m.outcome.mockResolvedValue({ config: { leading: 'lead', primary: 'booking' } })
})

describe('runPredictiveEarlyWarning', () => {
  it('alerts once, remembers it in the returned state, writes nothing to the database', async () => {
    const r = await go()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toContain('广告组「adset name」')
    expect(r.state[CLIENT][DAY].receipts['today:as1']).toEqual({ cost: 21.67, times: 1 })
    expect(w.writes).toEqual([])

    w.state = JSON.parse(JSON.stringify(r.state))
    expect((await go(66, 3)).alerts).toBe(0)
    expect(sent).toHaveLength(1)
  })

  it('a client that is switched off is untouched', async () => {
    w.leadsConfig = {}
    const r = await go()
    expect([r.clients, sent.length, Object.keys(r.state).length]).toEqual([0, 0, 0])
  })

  it('undelivered alerts are not remembered, show up as a message, and are retried', async () => {
    telegram.mockImplementation(async () => 'send_failed' as never)
    const r = await go()
    expect([r.alerts, r.undelivered]).toEqual([0, 1])
    expect(r.state[CLIENT][DAY].receipts).toEqual({})
    expect(Object.values(r.state[CLIENT][DAY].lines)).toHaveLength(1)
    w.state = r.state
    const again = await go(67, 3)
    expect(Object.values(again.state[CLIENT][DAY].lines)).toHaveLength(1)
  })

  it('no recipient at all is said out loud', async () => {
    vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '')
    const r = await go()
    expect(r.state[CLIENT][DAY].skipNote).toContain('没有收件人')
    expect(sent).toEqual([])
  })

  it('sends nothing at night', async () => {
    const r = await go(65, 3, new Date('2026-11-30T10:30:00Z')) // 23:30 NZDT
    expect([r.quiet, sent.length]).toEqual([1, 0])
  })

  it('unknown timezone: no guess, the failed round is visible, and clears after a good round', async () => {
    m.pacing.mockResolvedValueOnce(null)
    const r = await go()
    expect([r.clientErrors, sent.length]).toEqual([1, 0])
    expect(Object.values(r.state[CLIENT][DAY].lines)[0]).toContain('没跑完')
    w.state = r.state
    expect((await go()).state[CLIENT][DAY].lines.round_failed).toBeUndefined()
  })

  it('unreadable state fails the run instead of alerting again', async () => {
    w.stateError = true
    await expect(go()).rejects.toThrow('down')
    expect(sent).toEqual([])
  })

  it('yesterday over target: once a day, not before 9', async () => {
    w.targetMajor = 9
    const early = new Date('2026-11-29T19:30:00Z') // 08:30
    expect((await go(10, 3, early)).alerts).toBe(0)
    const r = await go(10, 3)
    expect(sent.filter((t) => t.includes('高过合格线'))).toHaveLength(1)
    w.state = r.state
    await go(10, 3)
    expect(sent.filter((t) => t.includes('高过合格线'))).toHaveLength(1)
  })

  it('under-delivery: below half the usual after noon, silent at exactly half', async () => {
    m.pacing.mockResolvedValue(pace({ spendMajor: 35, priorMedianMajor: 70 }))
    expect((await go(35, 3)).alerts).toBe(0)
    m.pacing.mockResolvedValue(pace({ spendMajor: 34, priorMedianMajor: 70 }))
    await go(34, 3)
    expect(sent.some((t) => t.includes('慢一半以上'))).toBe(true)
  })

  it('over the cap: yesterday and forecast are separate, each once', async () => {
    m.capNotice.mockReturnValue({ alert: true, referenceDate: '2026-11-29', capMajor: 200, spendMajor: 262, currency: 'NZD' })
    m.pacing.mockResolvedValue({ ...pace(), clientOverCap: true, capMajor: 200, forecastMajor: 250 })
    const r = await go(65, 9)
    expect(sent.map((t) => t.split('\n')[0])).toEqual(['⚠️ Demo 广告：昨天花超了每天上限', '⚠️ Demo 广告：今天预计会花超每天上限'])
    w.state = r.state
    expect((await go(65, 9)).alerts).toBe(0)
  })
})
