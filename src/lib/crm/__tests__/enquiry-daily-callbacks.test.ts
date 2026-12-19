// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { callbacksToday, todayWindow } from '../enquiry-daily-callbacks'
import { buildEnquiryBody, buildEnquirySubject } from '../enquiry-daily-render'

const NOW = new Date('2026-11-30T18:00:00Z') // 07:00 Tue 1 Dec, Auckland
const WINDOW = todayWindow(NOW, 'Pacific/Auckland')
const TODAY_9AM = '2026-11-30T20:00:00.000Z'
const person = (id: string) => ({
  id, display_name: `Guest ${id}`, primary_phone: '+6421000000', primary_email: null, do_not_contact: false, snooze_until: null, stage: 'contacted',
})
const note = (id: string, contact: string, occurred: string, metadata: Record<string, unknown>, raw = 'call back 9am 1 Dec, 021 123 4567') => ({
  id, contact_id: contact, channel: 'phone', direction: 'outbound' as const, occurred_at: occurred, source: 'me_manual', raw, summary: null, metadata,
})
const booked = (contact: string, at = TODAY_9AM, occurred = '2026-11-30T03:00:00.000Z') =>
  note(`b-${contact}-${occurred}`, contact, occurred, { outcome: 'callback_set', callback_at: at })

describe('callbacksToday', () => {
  it('covers the whole New Zealand day', () => {
    expect([new Date(WINDOW.startMs).toISOString(), new Date(WINDOW.endMs).toISOString()]).toEqual(['2026-11-30T11:00:00.000Z', '2026-12-01T11:00:00.000Z'])
  })

  it('lists today\'s booked calls with the staff note, phone numbers removed', () => {
    const [c] = callbacksToday([person('a')], [booked('a')], WINDOW)
    expect(c).toMatchObject({ contactId: 'a', emailOnly: false })
    expect(c.note).toContain('call back 9am')
    expect(c.note).not.toContain('123 4567')
  })

  it.each([
    ['another day', [booked('a', '2026-12-01T20:00:00.000Z')]],
    ['moved to another day by a later booking', [booked('a'), booked('a', '2026-12-03T20:00:00.000Z', '2026-11-30T05:00:00.000Z')]],
    ['withdrawn by a later "not going" note', [booked('a'), note('n', 'a', '2026-11-30T05:00:00.000Z', { outcome: 'not_interested_now' }, 'no longer going')]],
    ['do not contact', [booked('a'), note('d', 'a', '2026-11-30T05:00:00.000Z', { outcome: 'do_not_contact', do_not_contact: true }, 'stop')]],
  ])('does not list: %s', (_why, touches) => {
    expect(callbacksToday([person('a')], touches, WINDOW)).toEqual([])
  })

  it('a guest who asked not to be phoned is an e-mail follow-up', () => {
    const touches = [booked('a'), note('d', 'a', '2026-11-30T02:00:00.000Z', { outcome: 'do_not_call' }, 'email only')]
    expect(callbacksToday([person('a')], touches, WINDOW)[0]).toMatchObject({ emailOnly: true })
  })
})

describe('the email', () => {
  const digest = { enquiries: [], chats: [], orphans: 0, testExcluded: 0 }
  const base = { clientId: 'c', clientName: 'X', day: 'Mon, 30 Nov', timeZone: 'Pacific/Auckland', digest, today: 'Tue, 1 Dec' }

  const followups = { replyFirst: [], firstCall: [], secondCall: [], linkClickers: [], aiHandledYesterday: 0 }

  it('lists booked calls and counts them toward the subject total', () => {
    const callbacks = callbacksToday([person('a')], [booked('a')], WINDOW)
    const html = buildEnquiryBody({ ...base, callbacks, followups })
    expect(html).toContain('Calls booked for today')
    expect(html).toContain('Guest a')
    expect(buildEnquirySubject('X', base.day, digest, followups, callbacks)).toContain('1 call')
  })

  it('hides the booked block when empty but warns when the read failed', () => {
    expect(buildEnquiryBody({ ...base, callbacks: [], followups })).not.toContain('Calls booked for today')
    expect(buildEnquiryBody({ ...base, callbacks: null, followups })).toContain('Could not be loaded')
  })
})
