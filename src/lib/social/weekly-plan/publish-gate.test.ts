import { describe, expect, it } from 'vitest'

import type { SupabaseClient } from '@supabase/supabase-js'

import { targetWeek } from '@/lib/social/week-pack/cadence'

import {
  lookupWeekPackApproval,
  lookupWeekPackDecision,
  readWeekPlanWaiver,
  weekPackApprovalRead,
  weekPackSkipReason,
  weekStartOfScheduledDate,
} from './publish-gate'

const CLIENT = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-10-11T18:00:00Z')

function planData(weekStart: string, approval: 'confirmed' | 'declined' | null) {
  return {
    planKind: 'weekly_slot_plan_v1',
    platform: 'facebook',
    weekStart,
    weekEnd: weekStart,
    status: 'ready',
    counts: { story: 1, post: 1, reel: 0 },
    items: [],
    slotDigest: 'abc',
    ...(approval ? { approval: { status: approval, at: '2026-10-10T00:00:00.000Z' } } : {}),
  }
}

/** Resolve `plan_data->approval->>status` style paths against a row. */
function pathValue(row: Record<string, unknown>, column: string): unknown {
  let value: unknown = row
  for (const key of column.split(/->>?/)) {
    if (typeof value !== 'object' || value === null) return undefined
    value = (value as Record<string, unknown>)[key]
  }
  return value
}

/** Rows newest first, as the reader orders them. `declinedError` fails only the "any declined row" query. */
function memoryPlans(
  rows: Array<{ client_id: string; platform: string; plan_data: Record<string, unknown> }>,
  error = false,
  declinedError = false,
) {
  return {
    from() {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      let declinedQuery = false
      const matching = () => rows.filter((row) => filters.every((keep) => keep(row as unknown as Record<string, unknown>)))
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          if (column === 'plan_data->approval->>status') declinedQuery = true
          filters.push((row) => pathValue(row, column) === value)
          return chain
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          if (error) return { data: null, error: { message: 'down' } }
          const found = matching()
          return { data: found[0] ? { id: 'row-1', plan_data: found[0].plan_data } : null, error: null }
        },
        then(resolve: (value: unknown) => void) {
          if (error || (declinedQuery && declinedError)) return resolve({ data: null, error: { message: 'down' } })
          return resolve({ data: matching().map(() => ({ id: 'row-x' })), error: null })
        },
      }
      return chain
    },
  } as unknown as SupabaseClient
}

function row(weekStart: string, approval: 'confirmed' | 'declined' | null, status = 'ready') {
  return { client_id: CLIENT, platform: 'facebook', plan_data: { ...planData(weekStart, approval), status } }
}

describe('lookupWeekPackApproval', () => {
  const thisMonday = '2026-10-12'
  const nextMonday = targetWeek(NOW).weekStart

  it('uses the week that contains the scheduled date, not the planning week', async () => {
    expect(nextMonday).toBe('2026-10-19')
    expect(weekStartOfScheduledDate('2026-10-13')).toBe(thisMonday)
    expect(weekStartOfScheduledDate(nextMonday)).toBe(nextMonday)
    const db = memoryPlans([row(thisMonday, 'confirmed')])
    expect(await lookupWeekPackApproval(db, CLIENT, '2026-10-13')).toBe('approved')
    expect(await lookupWeekPackApproval(db, CLIENT, nextMonday)).toBe('missing')
  })

  it('treats a refused card, a missing card, another week, and a failed read as not approved', async () => {
    const refused = await lookupWeekPackApproval(memoryPlans([row(thisMonday, 'declined')]), CLIENT, '2026-10-13')
    const missing = await lookupWeekPackApproval(memoryPlans([]), CLIENT, '2026-10-13')
    const otherWeek = await lookupWeekPackApproval(memoryPlans([row('2026-01-05', 'confirmed')]), CLIENT, '2026-10-13')
    const failed = await lookupWeekPackApproval(memoryPlans([], true), CLIENT, '2026-10-13')
    expect(refused).toBe('unapproved')
    expect(missing).toBe('missing')
    expect(otherWeek).toBe('missing')
    expect(failed).toBe('unreadable')
  })
})

const WAIVER_ON = { image_post_week_plan_waiver: { enabled: true, basis: 'PM asked for this on 2026-12-09' } }

/** Same plan rows as memoryPlans, plus a `clients` row for one client id. */
function gateDb(input: {
  config?: unknown
  configClientId?: string
  configError?: boolean
  configThrows?: boolean
  plans?: Array<{ client_id: string; platform: string; plan_data: Record<string, unknown> }>
  planError?: boolean
  declinedError?: boolean
}) {
  const plans = memoryPlans(input.plans ?? [], input.planError, input.declinedError)
  return {
    from(table: string) {
      if (table !== 'clients') return plans.from(table)
      if (input.configThrows) throw new Error('client read exploded')
      let wantedId: unknown = null
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          if (column === 'id') wantedId = value
          return chain
        },
        maybeSingle: async () => {
          // A read error wins even if a row came back with it.
          if (input.configError) return { data: { publishing_calendar_config: input.config ?? null }, error: { message: 'down' } }
          const id = input.configClientId ?? CLIENT
          return { data: wantedId === id ? { publishing_calendar_config: input.config ?? null } : null, error: null }
        },
      }
      return chain
    },
  } as unknown as SupabaseClient
}

describe('readWeekPlanWaiver', () => {
  it('is on only with enabled === true and a basis of 1 to 300 characters', () => {
    expect(readWeekPlanWaiver(WAIVER_ON)).toEqual({ enabled: true, basis: 'PM asked for this on 2026-12-09' })
    expect(readWeekPlanWaiver({ image_post_week_plan_waiver: { enabled: true, basis: '  why  ' } }).basis).toBe('why')
    expect(readWeekPlanWaiver({ image_post_week_plan_waiver: { enabled: true, basis: 'x'.repeat(300) } }).enabled).toBe(true)
  })

  it('is off for anything else', () => {
    const off = [
      null,
      undefined,
      'on',
      [],
      {},
      { image_post_week_plan_waiver: true },
      { image_post_week_plan_waiver: [] },
      { image_post_week_plan_waiver: { enabled: 'true', basis: 'why' } },
      { image_post_week_plan_waiver: { enabled: 1, basis: 'why' } },
      { image_post_week_plan_waiver: { enabled: true } },
      { image_post_week_plan_waiver: { enabled: true, basis: '   ' } },
      { image_post_week_plan_waiver: { enabled: true, basis: 42 } },
      { image_post_week_plan_waiver: { enabled: true, basis: 'x'.repeat(301) } },
      { image_post_week_plan_waiver: { enabled: false, basis: 'why' } },
      { story_auto_authorize: { enabled: true, basis: 'a different switch' } },
    ]
    for (const config of off) expect(readWeekPlanWaiver(config)).toEqual({ enabled: false, basis: null })
  })
})

describe('weekPackApprovalRead with a waiver', () => {
  const stored = (approval: 'confirmed' | 'declined' | null) => ({
    id: 'row-1',
    plan: {} as never,
    digest: 'abc',
    approval: approval ? { status: approval, at: '2026-10-10T00:00:00.000Z' } : null,
  })

  it('🔴 a week the system held is refused, with or without the waiver', () => {
    const held = { ...stored(null), plan: { status: 'held' } as never }
    expect(weekPackApprovalRead(held)).toBe('unapproved')
    expect(weekPackApprovalRead(held, true)).toBe('unapproved')
  })

  it('without the waiver nothing changes', () => {
    expect(weekPackApprovalRead(null)).toBe('missing')
    expect(weekPackApprovalRead(stored(null))).toBe('unapproved')
    expect(weekPackApprovalRead(stored('declined'))).toBe('unapproved')
    expect(weekPackApprovalRead(stored('confirmed'))).toBe('approved')
    expect(weekPackApprovalRead('unreadable')).toBe('unreadable')
  })

  it('lets a missing or undecided card through, never a declined card or a failed read', () => {
    expect(weekPackApprovalRead(null, true)).toBe('waived')
    expect(weekPackApprovalRead(stored(null), true)).toBe('waived')
    expect(weekPackApprovalRead(stored('confirmed'), true)).toBe('approved')
    expect(weekPackApprovalRead(stored('declined'), true)).toBe('unapproved')
    expect(weekPackApprovalRead('unreadable', true)).toBe('unreadable')
  })

  it('a waived read is not a refusal; every other refusal code is unchanged', () => {
    expect(weekPackSkipReason('waived')).toBeNull()
    expect(weekPackSkipReason('approved')).toBeNull()
    expect(weekPackSkipReason('missing')).toBe('WEEK_PACK_MISSING')
    expect(weekPackSkipReason('unapproved')).toBe('WEEK_PACK_NOT_APPROVED')
    expect(weekPackSkipReason('unreadable')).toBe('WEEK_PACK_UNREADABLE')
  })
})

describe('lookupWeekPackApproval with the client waiver', () => {
  const monday = '2026-10-12'
  const date = '2026-10-13'

  it('client with the waiver and no card for that week: waived', async () => {
    expect(await lookupWeekPackApproval(gateDb({ config: WAIVER_ON }), CLIENT, date)).toBe('waived')
    const undecided = gateDb({ config: WAIVER_ON, plans: [row(monday, null)] })
    expect(await lookupWeekPackApproval(undecided, CLIENT, date)).toBe('waived')
  })

  it('🔴 a declined card for that week still refuses, even with the waiver', async () => {
    const declined = gateDb({ config: WAIVER_ON, plans: [row(monday, 'declined')] })
    expect(await lookupWeekPackApproval(declined, CLIENT, date)).toBe('unapproved')
  })

  it('🔴 a failed plan read still refuses, even with the waiver', async () => {
    expect(await lookupWeekPackApproval(gateDb({ config: WAIVER_ON, planError: true }), CLIENT, date)).toBe('unreadable')
    expect(await lookupWeekPackApproval(gateDb({ config: WAIVER_ON }), CLIENT, '2026-02-30')).toBe('unreadable')
  })

  it('🔴 a failed or odd client read means no waiver: the card is required as before', async () => {
    expect(await lookupWeekPackApproval(gateDb({ config: WAIVER_ON, configError: true }), CLIENT, date)).toBe('missing')
    expect(await lookupWeekPackApproval(gateDb({ config: WAIVER_ON, configThrows: true }), CLIENT, date)).toBe('missing')
    expect(await lookupWeekPackApproval(gateDb({ config: 'not an object' }), CLIENT, date)).toBe('missing')
  })

  it('🔴 another client\'s waiver does not apply to this client', async () => {
    const other = gateDb({ config: WAIVER_ON, configClientId: '22222222-2222-4222-8222-222222222222' })
    expect(await lookupWeekPackApproval(other, CLIENT, date)).toBe('missing')
  })

  it('🔴 a decline sticks: a newer undecided plan for the same week does not undo it', async () => {
    const redrafted = gateDb({ config: WAIVER_ON, plans: [row(monday, null), row(monday, 'declined')] })
    expect(await lookupWeekPackApproval(redrafted, CLIENT, date)).toBe('unapproved')
    // A decline in another week does not stop this week.
    const elsewhere = gateDb({ config: WAIVER_ON, plans: [row(monday, null), row('2026-10-05', 'declined')] })
    expect(await lookupWeekPackApproval(elsewhere, CLIENT, date)).toBe('waived')
    // A newer CONFIRMED plan is a fresh decision and wins, as it always did.
    const reconfirmed = gateDb({ config: WAIVER_ON, plans: [row(monday, 'confirmed'), row(monday, 'declined')] })
    expect(await lookupWeekPackApproval(reconfirmed, CLIENT, date)).toBe('approved')
  })

  it('🔴 the "any decline" read failing refuses', async () => {
    const broken = gateDb({ config: WAIVER_ON, plans: [row(monday, null)], declinedError: true })
    expect(await lookupWeekPackApproval(broken, CLIENT, date)).toBe('unreadable')
  })

  it('🔴 a held week is refused even with the waiver', async () => {
    const held = gateDb({ config: WAIVER_ON, plans: [row(monday, null, 'held')] })
    expect(await lookupWeekPackApproval(held, CLIENT, date)).toBe('unapproved')
  })

  it('hands back the basis only when the send rests on the waiver', async () => {
    expect(await lookupWeekPackDecision(gateDb({ config: WAIVER_ON }), CLIENT, date)).toEqual({
      read: 'waived',
      basis: 'PM asked for this on 2026-12-09',
    })
    const confirmed = gateDb({ config: WAIVER_ON, plans: [row(monday, 'confirmed')] })
    expect(await lookupWeekPackDecision(confirmed, CLIENT, date)).toEqual({ read: 'approved', basis: null })
    expect(await lookupWeekPackDecision(gateDb({ config: {} }), CLIENT, date)).toEqual({ read: 'missing', basis: null })
  })

  it('a client without the waiver behaves exactly as before', async () => {
    expect(await lookupWeekPackApproval(gateDb({ config: {} }), CLIENT, date)).toBe('missing')
    const confirmed = gateDb({ config: {}, plans: [row(monday, 'confirmed')] })
    expect(await lookupWeekPackApproval(confirmed, CLIENT, date)).toBe('approved')
  })
})
