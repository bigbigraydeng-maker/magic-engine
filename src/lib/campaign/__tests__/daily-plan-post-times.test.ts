/**
 * Image-post send times (the Post's own, else the plan's schedule sheet) and spacing between a client's image posts
 * (daily-plan-post-times.ts). Spacing never moves a Post: the one that would go too close is refused for its date.
 */
import { describe, expect, it } from 'vitest'
import {
  bookedSlots,
  DEFAULT_IMAGE_POST_MIN_GAP_MINUTES,
  findSpacingClashes,
  publishTimeFor,
  publishTimesFor,
  readMinGapMinutes,
  UNREADABLE_TIME,
} from '../daily-plan-post-times'

const plan = (posts: Array<{ date: string; publish_time?: unknown }>, sheet?: unknown) => ({
  bundles: posts.map(({ date, publish_time }) => ({ date, post: publish_time === undefined ? { hook: 'h' } : { hook: 'h', publish_time } })),
  ...(sheet === undefined ? {} : { publish_schedule_meta: sheet }),
})

describe('publishTimeFor', () => {
  it('the Post\'s own time wins; else the schedule sheet; else none (the 08:00 default applies downstream)', () => {
    const data = plan([{ date: '2026-12-12', publish_time: '19:30' }, { date: '2026-12-13' }, { date: '2026-12-14' }], {
      schema_version: 1, times: { '2026-12-12': '08:00', '2026-12-13': '12:30' },
    })
    expect(publishTimeFor(data, '2026-12-12')).toBe('19:30')
    expect(publishTimeFor(data, '2026-12-13')).toBe('12:30')
    expect(publishTimeFor(data, '2026-12-14')).toBeUndefined()
    expect(publishTimesFor(data)).toEqual({ '2026-12-12': '19:30', '2026-12-13': '12:30' })
  })

  it('🔴 an unreadable sheet or value is never read as 08:00: it comes back as something no time parser accepts', () => {
    expect(publishTimeFor(plan([{ date: '2026-12-13' }], 'garbage'), '2026-12-13')).toBe(UNREADABLE_TIME)
    expect(publishTimeFor(plan([{ date: '2026-12-13' }], { times: [] }), '2026-12-13')).toBe(UNREADABLE_TIME)
    expect(publishTimeFor(plan([{ date: '2026-12-13' }], { times: { '2026-12-13': 1230 } }), '2026-12-13')).toBe(UNREADABLE_TIME)
    expect(publishTimeFor(plan([{ date: '2026-12-13', publish_time: 7 }]), '2026-12-13')).toBe(UNREADABLE_TIME)
  })

  it('no plan, no bundles, no sheet: nothing written', () => {
    expect(publishTimeFor(null, '2026-12-13')).toBeUndefined()
    expect(publishTimesFor({})).toEqual({})
  })
})

describe('readMinGapMinutes', () => {
  it('uses the client setting when it is a whole number between 30 minutes and a day; otherwise 3 hours', () => {
    expect(readMinGapMinutes({ image_post_min_gap_minutes: 120 })).toBe(120)
    expect(DEFAULT_IMAGE_POST_MIN_GAP_MINUTES).toBe(180)
    for (const bad of [undefined, null, 0, 10, 1.5, '180', 2000]) {
      expect(readMinGapMinutes({ image_post_min_gap_minutes: bad })).toBe(180)
    }
    expect(readMinGapMinutes(null)).toBe(180)
  })
})

describe('bookedSlots', () => {
  const sent = (date: string, post_id: string, at: { scheduled_publish_time?: string; published_at: string }) => ({ date, post_id, ...at })

  it('takes every sent or scheduled Post from every plan, at its scheduled time when it has one; recalled ones are free again', () => {
    const slots = bookedSlots([
      { id: 'p1', publishMeta: { published: [sent('2026-12-12', 'f1', { published_at: '2026-12-11T00:00:00Z', scheduled_publish_time: '2026-12-11T19:00:00Z' })] } },
      { id: 'p2', publishMeta: { published: [sent('2026-12-12', 'f2', { published_at: '2026-12-11T23:30:00Z' })], recalled: [{ post_id: 'f2' }] } },
      { id: 'p3', publishMeta: undefined },
    ])
    expect(slots).toEqual([{ plan_id: 'p1', date: '2026-12-12', at: '2026-12-11T19:00:00Z' }])
  })

  it('🔴 a receipt that cannot be read makes the whole list unreadable (never "nothing booked")', () => {
    expect(bookedSlots([{ id: 'p1', publishMeta: { published: 'x' } }])).toBeNull()
    expect(bookedSlots([{ id: 'p1', publishMeta: { published: [{ date: '2026-12-12', post_id: 'f1' }] } }])).toBeNull()
    expect(bookedSlots([{ id: 'p1', publishMeta: 'x' }])).toBeNull()
  })
})

describe('findSpacingClashes', () => {
  const at = (iso: string) => new Date(iso)
  // 2026-12-12 in NZ summer time: 08:00 = 2026-12-11T19:00Z, 12:30 = 23:30Z, 16:00 = 03:00Z next day.
  const booked = [{ plan_id: 'other', date: '2026-12-12', at: '2026-12-11T19:00:00Z' }]

  it('🔴 a Post closer than the gap to one already booked is refused (not moved); 3 h 30 apart is fine', () => {
    expect(findSpacingClashes('p1', [{ date: '2026-12-12', at: at('2026-12-11T19:00:00Z') }], booked, 180)).toEqual([
      { date: '2026-12-12', at: '2026-12-11T19:00:00.000Z', with_plan_id: 'other', with_date: '2026-12-12', with_at: '2026-12-11T19:00:00Z' },
    ])
    expect(findSpacingClashes('p1', [{ date: '2026-12-12', at: at('2026-12-11T21:59:00Z') }], booked, 180)).toHaveLength(1)
    expect(findSpacingClashes('p1', [{ date: '2026-12-12', at: at('2026-12-11T22:00:00Z') }], booked, 180)).toEqual([])
    expect(findSpacingClashes('p1', [{ date: '2026-12-12', at: at('2026-12-11T23:30:00Z') }], booked, 180)).toEqual([])
  })

  it('a Post that passes is booked for the next candidate of the same batch', () => {
    const clashes = findSpacingClashes('p1', [
      { date: '2026-12-12', at: at('2026-12-12T03:00:00Z') },
      { date: '2026-12-13', at: at('2026-12-12T04:00:00Z') },
    ], [], 180)
    expect(clashes.map(c => c.date)).toEqual(['2026-12-13'])
  })

  it('the plan\'s own booking for the same date is not a clash with itself', () => {
    expect(findSpacingClashes('other', [{ date: '2026-12-12', at: at('2026-12-11T19:00:00Z') }], booked, 180)).toEqual([])
  })
})
