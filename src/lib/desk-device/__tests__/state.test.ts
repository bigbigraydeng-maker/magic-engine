import { describe, expect, it } from 'vitest'
import { buildDeskState, costOverTarget, isQuietHour, shortName, DEFAULT_DESK_POLICY, type DeskInputs } from '../state'
import { isDeskDeviceKey } from '../scope'

const NOW = new Date('2026-12-11T03:00:00.000Z') // 16:00 NZDT
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString()

function input(over: Partial<DeskInputs> = {}): DeskInputs {
  return {
    businessName: 'Sample Flooring',
    currency: 'AUD',
    day: '2026-12-11',
    localHour: 16,
    leadsToday: 5,
    spendToday: 96.2,
    targetCpl: 25,
    latestLead: { id: 'tp1', name: 'Sarah Kim', occurredAt: minsAgo(90) },
    unreplied: [],
    now: NOW,
    ...over,
  }
}

describe('buildDeskState rules', () => {
  it('is normal and silent when nothing is happening', () => {
    const s = buildDeskState(input())
    expect(s).toMatchObject({ mood: 'normal', chime: 'none', chime_id: '', headline: '' })
    expect(s.today).toEqual({ leads: 5, spend: 96.2, cpl: 19.24 })
  })

  it('goes happy with a once-only chime id for a lead in the last 10 minutes', () => {
    const s = buildDeskState(input({ latestLead: { id: 'tp9', name: 'Sarah Kim', occurredAt: minsAgo(3) } }))
    expect(s).toMatchObject({ mood: 'happy', chime: 'new_lead', chime_id: 'lead-tp9', headline: 'New lead: Sarah K.' })
  })

  it('rings for a fresh unreplied inquiry without worrying', () => {
    const s = buildDeskState(input({ unreplied: [{ conversationId: 'c1', lastMessageAt: minsAgo(20) }] }))
    expect(s).toMatchObject({ mood: 'normal', chime: 'inquiry', chime_id: 'inquiry-c1', headline: 'New inquiry waiting' })
    expect(s.inquiries).toEqual({ unreplied: 1, oldest_minutes: 20 })
  })

  it('worries once the oldest inquiry passes the reminder time, ahead of a new lead', () => {
    const s = buildDeskState(input({
      latestLead: { id: 'tp9', name: 'Sarah Kim', occurredAt: minsAgo(2) },
      unreplied: [{ conversationId: 'new', lastMessageAt: minsAgo(5) }, { conversationId: 'old', lastMessageAt: minsAgo(135) }],
    }))
    expect(s).toMatchObject({ mood: 'worried', chime: 'inquiry', chime_id: 'overdue-old', headline: '2 inquiries waiting over 2h' })
    expect(s.inquiries.oldest_minutes).toBe(135)
  })

  it('alerts once per day when cost per lead runs over target, ahead of everything else', () => {
    const s = buildDeskState(input({
      leadsToday: 4, spendToday: 166, latestLead: { id: 'tp9', name: null, occurredAt: minsAgo(1) },
      unreplied: [{ conversationId: 'old', lastMessageAt: minsAgo(300) }],
    }))
    expect(s).toMatchObject({ mood: 'alert', chime: 'alert', chime_id: '2026-12-11-cpl', alert_text: 'Cost per lead over target' })
  })

  it('keeps showing everything but marks quiet time', () => {
    expect(buildDeskState(input({ localHour: 22 })).quiet).toBe(true)
    expect(buildDeskState(input({ localHour: 9 })).quiet).toBe(false)
  })

  it('reports no cost per lead when there are no leads or no spend reading', () => {
    expect(buildDeskState(input({ leadsToday: 0, spendToday: 10 })).today.cpl).toBeNull()
    expect(buildDeskState(input({ spendToday: null })).today).toEqual({ leads: 5, spend: 0, cpl: null })
  })

  it('honours a policy override', () => {
    const s = buildDeskState(input({ unreplied: [{ conversationId: 'c1', lastMessageAt: minsAgo(40) }], policy: { reminderMinutes: 30 } }))
    expect(s.mood).toBe('worried')
  })
})

describe('costOverTarget', () => {
  it('needs a target, a spend reading and at least twice the target spent', () => {
    expect(costOverTarget(166, 4, null)).toBe(false)
    expect(costOverTarget(null, 0, 25)).toBe(false)
    expect(costOverTarget(40, 0, 25)).toBe(false) // early in the day: not enough spent yet
    expect(costOverTarget(50, 0, 25)).toBe(true) // 2x target spent, zero leads
    expect(costOverTarget(100, 5, 25)).toBe(false) // $20 per lead is under target
    expect(costOverTarget(100, 3, 25)).toBe(true)
  })
})

describe('isQuietHour', () => {
  it('handles a window that crosses midnight and one that does not', () => {
    expect([20, 21, 23, 0, 6, 7].map((h) => isQuietHour(h, DEFAULT_DESK_POLICY))).toEqual([false, true, true, true, true, false])
    const day = { ...DEFAULT_DESK_POLICY, quietStartHour: 12, quietEndHour: 14 }
    expect([11, 12, 13, 14].map((h) => isQuietHour(h, day))).toEqual([false, true, true, false])
  })
})

describe('shortName', () => {
  it('keeps first name and last initial, ASCII only', () => {
    expect(shortName('Sarah Kim Lee')).toBe('Sarah L.')
    expect(shortName('Sarah')).toBe('Sarah')
    expect(shortName('王小明')).toBe('')
    expect(shortName(null)).toBe('')
  })
})

describe('isDeskDeviceKey', () => {
  it('accepts only a key whose single scope is read:device', () => {
    expect(isDeskDeviceKey(['read:device'])).toBe(true)
    expect(isDeskDeviceKey(['read:all'])).toBe(false)
    expect(isDeskDeviceKey(['read:all', 'read:device'])).toBe(false)
    expect(isDeskDeviceKey([])).toBe(false)
  })
})
