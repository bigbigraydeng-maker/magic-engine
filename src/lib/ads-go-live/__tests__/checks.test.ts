import { describe, expect, it } from 'vitest'
import { PREFLIGHT_GATE_KEYS } from '@/lib/ads-tracking-preflight/types'
import { gatesFromReceipt, hardChecksForGoLive, type StoredGate } from '../checks'

const NOW = new Date('2026-10-28T12:00:00.000Z')

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 60 * 60 * 1000).toISOString()
}

function receipt(status: string, checkedAt: string, extra?: Partial<StoredGate>) {
  return {
    checkedAt,
    gates: PREFLIGHT_GATE_KEYS.map((key) => ({ key, status, reason: '记下了', ...extra })),
  }
}

describe('go-live hard checks', () => {
  it('folds ten green gates into one green line', () => {
    const gates = gatesFromReceipt({ receipt: receipt('green', hoursAgo(1)), now: NOW })
    expect(hardChecksForGoLive(gates, [])).toEqual([
      { label: '开投前十道检查', state: 'green', reason: '十道都是绿灯' },
    ])
  })

  it('treats yellow as red and does not call it green', () => {
    const gates = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(1),
        gates: PREFLIGHT_GATE_KEYS.map((key, index) => ({
          key,
          status: index === 1 ? 'yellow' : 'green',
          reason: index === 1 ? '' : '记下了',
        })),
      },
      now: NOW,
    })
    const checks = hardChecksForGoLive(gates, [])
    expect(checks).toHaveLength(1)
    expect(checks[0]?.state).toBe('red')
    expect(checks[0]?.reason).toBe('还不是绿灯')
  })

  it('lets the budget gate pass when it is yellow only because nothing is live yet', () => {
    const gates = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(1),
        gates: PREFLIGHT_GATE_KEYS.map((key) => (
          key === 'env.account_billing'
            ? { key, status: 'yellow', reason: '账户里现在一个在投的都没有', emptyAccountOnly: true }
            : { key, status: 'green', reason: '记下了' }
        )),
      },
      now: NOW,
    })
    expect(hardChecksForGoLive(gates, [])).toEqual([
      { label: '开投前十道检查', state: 'green', reason: '十道都是绿灯' },
    ])
  })

  it('still blocks a budget yellow that has any other cause', () => {
    const gates = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(1),
        gates: PREFLIGHT_GATE_KEYS.map((key) => (
          key === 'env.account_billing'
            ? { key, status: 'yellow', reason: '其它账户还有开着的预算', emptyAccountOnly: false }
            : { key, status: 'green', reason: '记下了' }
        )),
      },
      now: NOW,
    })
    expect(hardChecksForGoLive(gates, [])[0]?.state).toBe('red')
  })

  it('ignores the empty-account flag on any gate other than budget', () => {
    const gates = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(1),
        gates: PREFLIGHT_GATE_KEYS.map((key) => (
          key === 'tracking.pixel_alive'
            ? { key, status: 'yellow', reason: '像素慢', emptyAccountOnly: true }
            : { key, status: 'green', reason: '记下了' }
        )),
      },
      now: NOW,
    })
    expect(hardChecksForGoLive(gates, [])[0]?.state).toBe('red')
  })

  it('does not let a stale empty-account yellow pass', () => {
    const gates = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(13),
        gates: PREFLIGHT_GATE_KEYS.map((key) => (
          key === 'env.account_billing'
            ? { key, status: 'yellow', reason: '空', emptyAccountOnly: true }
            : { key, status: 'green', reason: '记下了' }
        )),
      },
      now: NOW,
    })
    const budget = hardChecksForGoLive(gates, []).find((row) => row.label === '广告账户与付款')
    expect(budget).toMatchObject({ state: 'unread', reason: '这道检查的结果过期了' })
  })

  it('keeps grey, missing, and stale results unreadable', () => {
    const grey = gatesFromReceipt({
      receipt: {
        checkedAt: hoursAgo(1),
        gates: [{ key: 'tracking.pixel_alive', status: 'gray', reason: '' }],
      },
      now: NOW,
    })
    const pixel = hardChecksForGoLive(grey, []).find((row) => row.label === '像素在线')
    expect(pixel).toMatchObject({ state: 'unread', reason: '读不到' })

    const missing = gatesFromReceipt({ receipt: null, now: NOW })
    const packed = hardChecksForGoLive(missing, [])
    expect(packed.every((row) => row.state === 'unread')).toBe(true)
    expect(packed.length).toBeLessThanOrEqual(8)
    expect(packed.some((row) => row.reason === '这道检查没有结果' || row.label === '还有没通过的检查')).toBe(true)
  })

  it('stales the budget gate after 12 hours and leaves the other gates fresh', () => {
    const gates = gatesFromReceipt({ receipt: receipt('green', hoursAgo(13)), now: NOW })
    const checks = hardChecksForGoLive(gates, [])
    expect(checks).toEqual([
      { label: '广告账户与付款', state: 'unread', reason: '这道检查的结果过期了' },
    ])
  })

  it('skips a gate marked not applicable and says the rest are green', () => {
    const gates = gatesFromReceipt({
      receipt: receipt('green', hoursAgo(1), { na: true }),
      now: NOW,
    })
    const oneApplicable = gates.map((gate, index) => (index === 0 ? { ...gate, na: false } : gate))
    expect(hardChecksForGoLive(oneApplicable, [])).toEqual([
      { label: '开投前十道检查', state: 'green', reason: '适用的检查都是绿灯' },
    ])
  })

  it('packs more than eight problems into the eighth line', () => {
    const gates = gatesFromReceipt({ receipt: receipt('red', hoursAgo(1)), now: NOW })
    const checks = hardChecksForGoLive(gates, [])
    expect(checks).toHaveLength(8)
    expect(checks[7]?.label).toBe('还有没通过的检查')
    expect(checks[7]?.state).toBe('red')
  })

  describe('website form match score on an instant-form ad', () => {
    const KEY = 'tracking.lead_event_quality'
    const withScore = (status: string, checkedAt = hoursAgo(1), other: Record<string, string> = {}) => gatesFromReceipt({
      receipt: {
        checkedAt,
        gates: PREFLIGHT_GATE_KEYS.map((key) => ({
          key, status: key === KEY ? status : other[key] ?? 'green', reason: '记下了',
        })),
      },
      now: NOW,
    })
    const FORM = { instantFormOnly: true }

    it.each(['green', 'yellow', 'gray'])('does not block on a fresh %s score and says it was left out', (status) => {
      const checks = hardChecksForGoLive(withScore(status), [], FORM)
      expect(checks).toHaveLength(1)
      expect(checks[0]?.state).toBe('green')
      expect(checks[0]?.reason).toContain('没算在内')
    })

    it.each(['yellow', 'gray'])('still blocks every other ad on a %s score', (status) => {
      expect(hardChecksForGoLive(withScore(status), [])[0]?.state).not.toBe('green')
    })

    it('still blocks when the score is red, missing, or stale', () => {
      expect(hardChecksForGoLive(withScore('red'), [], FORM)[0]?.state).toBe('red')
      const absent = withScore('green').map((gate) => gate.key === KEY ? { ...gate, status: 'missing' as const } : gate)
      expect(hardChecksForGoLive(absent, [], FORM)[0]?.state).toBe('unread')
      const stale = withScore('gray').map((gate) => gate.key === KEY ? { ...gate, stale: true } : gate)
      expect(hardChecksForGoLive(stale, [], FORM)[0]?.state).toBe('unread')
    })

    it.each(PREFLIGHT_GATE_KEYS.filter((key) => key !== KEY))('still blocks when %s is gray', (key) => {
      const checks = hardChecksForGoLive(withScore('gray', hoursAgo(1), { [key]: 'gray' }), [], FORM)
      expect(checks).toHaveLength(1)
      expect(checks[0]?.state).toBe('unread')
    })
  })

  it('does not name a client', () => {
    const text = JSON.stringify(hardChecksForGoLive(
      gatesFromReceipt({ receipt: receipt('red', hoursAgo(1)), now: NOW }),
      [],
    ))
    expect(text).not.toMatch(/CTS|Oztop|Roman|act_/i)
  })
})
