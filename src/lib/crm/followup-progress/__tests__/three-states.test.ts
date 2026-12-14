import { describe, expect, it } from 'vitest'
import { countThreeStates, threeStateOf, tripStatus, DEFAULT_THREE_STATE_CONFIG, type StateFacts, type StateTouch } from '../three-states'
import { tourDaysOf, tripsByContact } from '../three-states-load'

const NOW = new Date('2026-12-04T00:00:00Z')
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()

function touch(at: string, over: Partial<StateTouch> = {}): StateTouch {
  return { at, guestMessage: false, form: false, click: false, systemDial: null, personalReply: false, ...over }
}

function facts(over: Partial<StateFacts> = {}): StateFacts {
  return {
    doNotContact: false, notGuest: false, trade: false, hasEmail: true, hasPhone: true, hasActiveBooking: false,
    stageAction: 'nurture', stageTerminal: false, stageProgressed: false, trips: [], touches: [], ...over,
  }
}

describe('threeStateOf', () => {
  it('a first form in the last 7 days with no call is a new enquiry to call', () => {
    const v = threeStateOf(facts({ touches: [touch(daysAgo(2), { form: true })] }), NOW)
    expect(v).toMatchObject({ state: 'call', callGroup: 'new_enquiry', dialsSince: 0 })
  })

  it('one call that did not connect makes it a second attempt; two calls or a real conversation hand it off', () => {
    const form = touch(daysAgo(3), { form: true })
    const once = threeStateOf(facts({ touches: [form, touch(daysAgo(2), { systemDial: { talkSeconds: 0 } })] }), NOW)
    expect(once).toMatchObject({ state: 'call', callGroup: 'second_attempt', dialsSince: 1 })
    const twice = threeStateOf(facts({ touches: [form, touch(daysAgo(2), { systemDial: { talkSeconds: 0 } }), touch(daysAgo(1), { systemDial: { talkSeconds: null } })] }), NOW)
    expect(twice.state).toBe('letter')
    const talked = threeStateOf(facts({ touches: [form, touch(daysAgo(1), { systemDial: { talkSeconds: 60 } })] }), NOW)
    expect(talked.state).toBe('letter')
  })

  it('a message answered in person is handled; a re-filled form or a click is "responded"', () => {
    const msg = touch(daysAgo(1), { guestMessage: true })
    expect(threeStateOf(facts({ stageProgressed: true, touches: [msg, touch(daysAgo(0.5), { personalReply: true })] }), NOW).state).toBe('letter')
    const again = threeStateOf(facts({ touches: [touch(daysAgo(60), { form: true }), touch(daysAgo(1), { form: true })] }), NOW)
    expect(again).toMatchObject({ state: 'call', callGroup: 'responded' })
    const click = threeStateOf(facts({ stageProgressed: true, touches: [touch(daysAgo(1), { click: true })] }), NOW)
    expect(click).toMatchObject({ state: 'call', callGroup: 'responded' })
  })

  it('a reaction older than 7 days, or with no phone and not a message, goes to letters', () => {
    expect(threeStateOf(facts({ touches: [touch(daysAgo(8), { form: true })] }), NOW).state).toBe('letter')
    expect(threeStateOf(facts({ hasPhone: false, touches: [touch(daysAgo(1), { form: true })] }), NOW).state).toBe('letter')
    expect(threeStateOf(facts({ hasPhone: false, touches: [touch(daysAgo(1), { guestMessage: true })] }), NOW).state).toBe('call')
  })

  it('booked stays booked until 30 days after the inferred return, then goes back to letters', () => {
    const recent = facts({ hasActiveBooking: true, trips: [{ departOn: '2026-10-20', returnOn: '2026-11-10', tourDays: null }] })
    expect(threeStateOf(recent, NOW).state).toBe('booked')
    const back = facts({ hasActiveBooking: true, trips: [{ departOn: '2026-09-01', returnOn: null, tourDays: 14 }] })
    expect(threeStateOf(back, NOW).state).toBe('letter')
    const ahead = facts({ stageAction: 'won', trips: [{ departOn: '2026-09-01', returnOn: null, tourDays: 14 }, { departOn: '2027-03-11', returnOn: null, tourDays: null }] })
    expect(threeStateOf(ahead, NOW).state).toBe('booked')
    expect(threeStateOf(facts({ stageAction: 'postsale' }), NOW).state).toBe('booked')
    expect(threeStateOf({ ...back, hasEmail: false }, NOW).state).toBe('out')
  })

  it('do not contact, closed stages, no details, staff and system senders are out; trade partners are their own bucket', () => {
    const hot = [touch(daysAgo(1), { form: true })]
    expect(threeStateOf(facts({ doNotContact: true, touches: hot }), NOW).state).toBe('out')
    expect(threeStateOf(facts({ stageAction: 'suppress', touches: hot }), NOW).state).toBe('out')
    expect(threeStateOf(facts({ stageTerminal: true, touches: hot }), NOW).state).toBe('out')
    expect(threeStateOf(facts({ hasEmail: false, hasPhone: false, touches: hot }), NOW).state).toBe('out')
    expect(threeStateOf(facts({ notGuest: true, touches: hot }), NOW).state).toBe('out')
    expect(threeStateOf(facts({ trade: true, touches: hot }), NOW).state).toBe('trade')
    expect(threeStateOf(facts(), NOW).state).toBe('out')
    expect(threeStateOf(facts({ stageProgressed: true }), NOW).state).toBe('letter')
  })

  it('counts every state', () => {
    const vs = [threeStateOf(facts({ stageProgressed: true }), NOW), threeStateOf(facts({ trade: true }), NOW)]
    expect(countThreeStates(vs)).toEqual({ call: 0, letter: 1, booked: 0, trade: 1, out: 0 })
  })
})

describe('trips', () => {
  it('reads the tour length from the duration text', () => {
    expect(tourDaysOf('12 Days / 11 Nights')).toBe(12)
    expect(tourDaysOf('Two weeks')).toBeNull()
    expect(tourDaysOf(null)).toBeNull()
  })

  it('prefers the departure return date, then depart + tour days, then the default length', () => {
    expect(tripStatus([{ departOn: '2026-11-01', returnOn: '2026-12-10', tourDays: 5 }], '2026-12-04', DEFAULT_THREE_STATE_CONFIG)).toEqual({ ahead: true, lastReturn: null })
    expect(tripStatus([{ departOn: '2026-11-01', returnOn: null, tourDays: 5 }], '2026-12-04', DEFAULT_THREE_STATE_CONFIG)).toEqual({ ahead: false, lastReturn: '2026-11-06' })
    expect(tripStatus([{ departOn: '2026-11-01', returnOn: null, tourDays: null }], '2026-12-04', DEFAULT_THREE_STATE_CONFIG)).toEqual({ ahead: false, lastReturn: '2026-11-22' })
  })

  it('joins bookings to the current departure date and the tour length', () => {
    const deps = new Map([['d1', { id: 'd1', tourId: 't1', departOn: '2027-03-11', returnOn: null, status: 'open' }]])
    const tours = new Map([['t1', { id: 't1', name: 'Tour', durationText: '18 days' }]])
    const m = tripsByContact([
      { contact_id: 'a', departure_depart_on: '2027-03-01', departure_id: 'd1', tour_id: null },
      { contact_id: 'b', departure_depart_on: null, departure_id: null, tour_id: null },
    ], deps, tours)
    expect(m.get('a')).toEqual([{ departOn: '2027-03-11', returnOn: null, tourDays: 18 }])
    expect(m.has('b')).toBe(false)
  })
})
