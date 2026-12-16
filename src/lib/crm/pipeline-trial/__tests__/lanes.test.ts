import { describe, expect, it } from 'vitest'
import { FOLLOWUP_GROUPS, type FollowupGroup, type GroupVerdict } from '@/lib/crm/followup-progress/groups'
import { buildPipelineTrial, LANE_OF_GROUP, LANES, laneMeta, parseLane } from '../lanes'
import { foldSystemSends } from '../system-sends'

const NOW = new Date('2026-12-11T02:00:00.000Z') // 15:00 on 12-11 in Auckland
const DAY_START = Date.parse('2026-12-10T11:00:00.000Z') // 00:00 on 12-11 in Auckland
const h = (n: number) => new Date(NOW.getTime() - n * 3_600_000).toISOString()
const d = (n: number) => h(n * 24)

type D = { e?: string; g?: string; s?: string }
function detail(entries: Array<[string, GroupVerdict, D]>) {
  const verdicts = new Map<string, GroupVerdict>()
  const dates = new Map<string, { lastEnquiryAt: string | null; lastGuestMessageAt: string | null; lastStaffAt: string | null; lastEngagedAt: string | null; bulkLast7Days: number }>()
  for (const [id, v, x] of entries) {
    verdicts.set(id, v)
    dates.set(id, { lastEnquiryAt: x.e ?? null, lastGuestMessageAt: x.g ?? null, lastStaffAt: x.s ?? null, lastEngagedAt: null, bulkLast7Days: 0 })
  }
  return { verdicts, dates }
}
const g = (group: FollowupGroup): GroupVerdict => ({ inScope: true, group })
const names = new Map<string, string | null>()
const lane = (t: ReturnType<typeof buildPipelineTrial>, l: string) => t.lanes.find((x) => x.lane === l)

describe('lane mapping', () => {
  it('every follow-up group has exactly one home, so nobody disappears', () => {
    for (const group of FOLLOWUP_GROUPS) expect(LANE_OF_GROUP[group]).toBeDefined()
    expect(Object.keys(LANE_OF_GROUP).sort()).toEqual([...FOLLOWUP_GROUPS].sort())
  })

  it('the counts of the lanes plus "outside" add up to every open guest; guests out of scope are not counted', () => {
    const t = buildPipelineTrial(detail([
      ['a', g('new_lead'), { e: h(3) }], ['b', g('never_contacted'), { e: d(40) }], ['c', g('warm'), { s: d(2) }], ['d', g('cold'), { s: d(30) }],
      ['e', g('ai'), {}], ['f', g('qualified'), { s: d(20) }], ['x', g('later'), {}], ['y', g('no_contact_details'), {}],
      ['z', { inScope: false, why: 'booked' }, {}],
    ]), names, NOW, DAY_START)
    expect(t.lanes.reduce((n, l) => n + l.total, 0) + t.outsideTotal).toBe(8)
    expect(t.outside).toEqual({ later: 1, no_contact_details: 1 })
  })

  it('the "to quote" lane is declared but has no number: nothing is guessed into it', () => {
    const t = buildPipelineTrial(detail([['a', g('qualified'), { s: d(1) }]]), names, NOW, DAY_START)
    expect(lane(t, 'to_quote')).toEqual({ lane: 'to_quote', total: 0, overdue: 0, available: false })
    expect(LANES).toContain('to_quote')
    expect(laneMeta().to_quote.rule).toContain('下一步做')
  })
})

describe('time limits', () => {
  it('a lead from today sits in "today"; an older uncontacted one waits for a first contact and is overdue after 24 hours', () => {
    const t = buildPipelineTrial(detail([['today', g('new_lead'), { e: h(3) }], ['yesterday', g('new_lead'), { e: h(20) }], ['old', g('never_contacted'), { e: d(5) }]]), names, NOW, DAY_START)
    expect(t.rows.find((r) => r.contactId === 'today')).toMatchObject({ lane: 'new_today', overdue: false })
    expect(t.rows.find((r) => r.contactId === 'yesterday')).toMatchObject({ lane: 'first_contact', overdue: false })
    expect(t.rows.find((r) => r.contactId === 'old')).toMatchObject({ lane: 'first_contact', overdue: true })
    expect(lane(t, 'first_contact')).toMatchObject({ total: 2, overdue: 1 })
  })

  it('a guest who spoke is overdue after 24 hours without an answer; a quiet guest after 14 days without a staff contact', () => {
    const t = buildPipelineTrial(detail([
      ['spoke', g('awaiting_reply'), { g: h(30), s: d(9) }], ['justspoke', g('awaiting_reply'), { g: h(2) }],
      ['quiet', g('cold'), { s: d(15) }], ['recent', g('warm'), { s: d(13) }], ['q', g('qualified'), { s: d(15) }], ['q2', g('qualified'), {}],
    ]), names, NOW, DAY_START)
    const over = (id: string) => t.rows.find((r) => r.contactId === id)?.overdue
    expect([over('spoke'), over('justspoke'), over('quiet'), over('recent'), over('q'), over('q2')]).toEqual([true, false, true, false, true, true])
  })

  it('the AI lane has no limit and is never overdue', () => {
    const t = buildPipelineTrial(detail([['e', g('ai'), { s: d(60) }]]), names, NOW, DAY_START)
    expect(lane(t, 'ai')).toMatchObject({ total: 1, overdue: 0 })
  })
})

describe('order of a lane', () => {
  const firsts = detail([['fresh', g('new_lead'), { e: h(20) }], ['fresher', g('new_lead'), { e: h(17) }], ['late', g('never_contacted'), { e: d(3) }], ['later', g('never_contacted'), { e: d(9) }]])
  const ids = (t: ReturnType<typeof buildPipelineTrial>, l: string) => t.rows.filter((r) => r.lane === l).map((r) => r.contactId)

  it('first contact, default: inside the limit first and newest first; the overdue follow, least cold first', () => {
    expect(ids(buildPipelineTrial(firsts, names, NOW, DAY_START), 'first_contact')).toEqual(['fresher', 'fresh', 'late', 'later'])
  })

  it('first contact, overdue_first: the longest wait on top', () => {
    expect(ids(buildPipelineTrial(firsts, names, NOW, DAY_START, undefined, 'overdue_first'), 'first_contact')).toEqual(['later', 'late', 'fresher', 'fresh'])
  })

  it('staff lane: a guest waiting for an answer before any quiet guest; quiet guests longest untouched first', () => {
    const t = buildPipelineTrial(detail([['quiet2', g('warm'), { s: d(2) }], ['quiet30', g('cold'), { s: d(30) }], ['waits', g('awaiting_reply'), { g: h(5), s: d(1) }], ['never', g('cold'), {}]]), names, NOW, DAY_START)
    expect(ids(t, 'staff')).toEqual(['waits', 'never', 'quiet30', 'quiet2'])
  })
})

describe('one sort for the whole book', () => {
  it('rows of different lanes never disturb each other: each lane keeps its own order in a mixed book', () => {
    const t = buildPipelineTrial(detail([
      ['w63', g('awaiting_reply'), { g: d(63) }], ['q', g('qualified'), { s: d(3) }], ['w1', g('awaiting_reply'), { g: d(1) }], ['lead', g('new_lead'), { e: h(20) }],
      ['w0', g('awaiting_reply'), { g: h(11) }], ['ai', g('ai'), {}], ['cold', g('cold'), { s: d(40) }], ['old', g('never_contacted'), { e: d(30) }],
    ]), names, NOW, DAY_START)
    expect(t.rows.filter((r) => r.lane === 'staff').map((r) => r.contactId)).toEqual(['w0', 'w1', 'w63', 'cold'])
    expect(t.rows.map((r) => r.lane)).toEqual(['first_contact', 'first_contact', 'staff', 'staff', 'staff', 'staff', 'ai', 'qualified'])
  })
})

describe('parseLane', () => {
  it('accepts a lane and nothing else', () => {
    expect(parseLane('staff')).toBe('staff')
    expect(parseLane('constructor')).toBeNull()
    expect(parseLane(undefined)).toBeNull()
  })
})

describe('foldSystemSends', () => {
  it('counts real sends per local day, newest day first', () => {
    // 19:30 UTC on 12-08 is 08:30 on 12-09 in Auckland.
    expect(foldSystemSends(['2026-12-08T19:30:00Z', '2026-12-08T19:31:00Z', '2026-12-10T19:25:00Z', 'not-a-date'], 'Pacific/Auckland'))
      .toEqual([{ day: '2026-12-11', sent: 1 }, { day: '2026-12-09', sent: 2 }])
  })
})
