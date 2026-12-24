// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { combineReadings, gateHandback, type HandbackInput, type HandbackTouch, type Reading } from '../handback'
import { Budget, MAX_CALL_USD, judgeRecord, type AskModel } from '../handback-judge'
import { RECORD_CHARS, renderRecord, type RecordInput } from '../handback-record'

const NOW = new Date('2026-12-24T00:00:00.000Z')
const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString()
let n = 0
const touch = (days: number, over: Partial<HandbackTouch>): HandbackTouch => ({ id: `t${++n}`, channel: 'email', direction: 'inbound', occurred_at: ago(days), summary: null, raw: null, metadata: {}, source: 'microsoft_mail', ...over })
const guestMail = (d: number, raw = 'Thanks') => touch(d, { raw, metadata: { subject: 'Re: Trip' } })
const staffMail = (d: number, raw = 'Hello') => touch(d, { direction: 'outbound', raw, metadata: { counterparty: 'g@x.co', subject: 'Trip' } })
const call = (d: number, meta: Record<string, unknown>, direction: 'inbound' | 'outbound' = 'outbound') => touch(d, { channel: 'phone', source: 'twilio', direction, metadata: meta })
const note = (d: number, raw: string, meta: Record<string, unknown> = {}) => touch(d, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw, metadata: meta })
const gate = (touches: HandbackTouch[], over: Partial<HandbackInput> = {}) => {
  const g = gateHandback({ now: NOW, doNotContact: false, eligible: true, booked: false, qualifiedStage: false, retail: true, hasEmail: true, staffTookBackAt: null, touches, ...over })
  return 'ask' in g ? g.ask : g.hold
}

describe('gateHandback', () => {
  it('talked and quiet for 7 days: read the record; not a moment earlier', () => {
    expect(gate([guestMail(12), staffMail(7)])).toBe('handback')
    expect(gate([guestMail(12), staffMail(6.99)])).toBe('too_soon')
    expect(gate([call(8, { customer_spoke: 'yes' })])).toBe('handback')
  })
  it('the guest had the last word 48 hours ago: read it, for quoted and booked guests too', () => {
    const t = [staffMail(5), guestMail(2)]
    expect(gate(t)).toBe('waiting')
    expect(gate([staffMail(5), guestMail(1.9)])).toBe('too_soon')
    expect(gate(t, { booked: true })).toBe('waiting')
    expect(gate(t, { qualifiedStage: true })).toBe('waiting')
    expect(gate([staffMail(30), guestMail(20)], { qualifiedStage: true })).toBe('waiting')
    expect(gate([...t, call(1, { outcome: 'no_answer' })])).toBe('waiting')
    expect(gate([...t, note(1, 'follow up')])).toBe('waiting')
    expect(gate([...t, staffMail(1)])).toBe('too_soon')
  })
  it('a missed call from the guest waits for us', () => {
    expect(gate([staffMail(9), call(3, { outcome: 'missed_inbound' }, 'inbound')])).toBe('waiting')
  })
  it('fixed facts decide without reading', () => {
    const t = [guestMail(12), staffMail(10)]
    expect(gate(t, { booked: true })).toBe('booked')
    expect(gate(t, { qualifiedStage: true })).toBe('quoted')
    expect(gate(t, { eligible: false })).toBe('not_eligible')
    expect(gate(t, { hasEmail: false })).toBe('no_email')
    expect(gate([guestMail(3)], { retail: false })).toBe('not_retail')
    expect(gate([guestMail(3)], { doNotContact: true })).toBe('not_eligible')
    expect(gate([...t, note(9, 'x', { outcome: 'not_interested' })])).toBe('declined')
    expect(gate([...t, note(9, 'x', { callback_at: ago(-3) })])).toBe('callback')
    expect(gate([...t, touch(9, { occurred_at: 'no time' })])).toBe('unreadable')
    expect(gate([...t, guestMail(-2)])).toBe('unreadable')
  })
  it('newsletters, opens and auto-replies are nobody\'s activity; a dial or a CRM letter restarts the days', () => {
    const t = [guestMail(12), staffMail(10)]
    for (const x of [touch(1, { source: 'mailchimp', direction: 'outbound' }), touch(1, { source: 'mailchimp', metadata: { email_clicked: true } }), touch(1, { metadata: { email_opened: true } }), touch(1, { raw: 'away', metadata: { automated: true } })]) expect(gate([...t, x])).toBe('handback')
    expect(gate([...t, call(1, { outcome: 'no_answer' })])).toBe('too_soon')
    expect(gate([...t, touch(1, { direction: 'outbound', metadata: { subject: 'Letter' } })])).toBe('too_soon')
  })
  it('only a form and unanswered dials: the new-enquiry line\'s job, not this one\'s', () => {
    expect(gate([touch(20, { channel: 'meta_lead_form', source: 'meta_lead_form' }), call(10, { outcome: 'no_answer' })])).toBe('never_talked')
  })
  it('taken back by a person: only something new from the guest opens the question again', () => {
    const t = [guestMail(12), staffMail(10)]
    expect(gate(t, { staffTookBackAt: ago(11) })).toBe('staff_kept')
    expect(gate(t, { staffTookBackAt: ago(13) })).toBe('handback')
  })
})

const RECORD = '[2026-12-01] GUEST mail: Is the visa included? Maybe call me in March. No thanks.'
const reading = (over: Partial<Reading> = {}): Reading => ({ who: 'ai', reason: '理由', not_a_guest: false, guest_waiting: false, quoted: false, said_no: false, we_owe: false, later_until: null, quote: '', ...over })
const both = (over: Partial<Reading>, ask: 'handback' | 'waiting' = 'handback') => combineReadings(ask, reading(over), reading(over), RECORD, '2026-12-24').outcome
const one = (over: Partial<Reading>, ask: 'handback' | 'waiting' = 'handback') => [combineReadings(ask, reading(over), reading(), RECORD, '2026-12-24').outcome, combineReadings(ask, reading(), reading(over), RECORD, '2026-12-24').outcome]

describe('combineReadings', () => {
  it('two clean "ai" readings hand over; one doubt of any kind does not', () => {
    expect(both({})).toBe('ai')
    expect(one({ who: 'staff' })).toEqual(['unsure', 'unsure'])
    expect(one({ who: 'later' })).toEqual(['unsure', 'unsure'])
    expect(one({ not_a_guest: true })).toEqual(['unsure', 'unsure'])
    expect(one({ guest_waiting: true, quote: 'Is the visa included?' })).toEqual(['unsure', 'unsure'])
    expect(one({ quoted: true })).toEqual(['quoted', 'quoted'])
    expect(one({ said_no: true })).toEqual(['declined', 'declined'])
    expect(one({ we_owe: true })).toEqual(['we_owe', 'we_owe'])
  })
  it('a flag beats the word "ai"', () => {
    expect(both({ guest_waiting: true, quote: 'is the VISA  included?' })).toBe('waiting')
    expect(both({ quoted: true })).toBe('quoted')
  })
  it('waiting and later need the guest\'s own words from the record', () => {
    expect(both({ guest_waiting: true, quote: 'Please ring me' })).toBe('unsure')
    expect(both({ guest_waiting: true })).toBe('unsure')
    expect(both({ who: 'later', quote: 'maybe next year' })).toBe('unsure')
    expect(combineReadings('handback', reading({ who: 'later', later_until: '2027-03-15', quote: 'call me in March' }), reading({ who: 'later', later_until: '2027-03-01' }), RECORD, '2026-12-24')).toMatchObject({ outcome: 'later', until: '2027-03-01' })
  })
  it('both want a person: staff, with the reason; a date that has come is due now, not later', () => {
    expect(both({ who: 'staff' })).toBe('staff')
    expect(both({ who: 'later', later_until: '2026-12-24', quote: 'call me in March' })).toBe('staff')
    expect(both({ who: 'later', later_until: '2026-12-25', quote: 'call me in March' })).toBe('later')
  })
  it('asked only whether they wait: never hands over', () => {
    expect(both({}, 'waiting')).toBe('not_waiting')
    expect(both({ guest_waiting: true, quote: 'Is the visa included?' }, 'waiting')).toBe('waiting')
    expect(one({ guest_waiting: true }, 'waiting')).toEqual(['unsure', 'unsure'])
    expect(both({ not_a_guest: true }, 'waiting')).toBe('not_a_guest')
  })
})

const record = (touches: HandbackTouch[], over: Partial<RecordInput> = {}) => renderRecord({ touches, fullText: new Map(), calls: new Map(), chat: [], crmSendTimes: [], ...over })

describe('renderRecord', () => {
  it('says who wrote what, in time order, without the quoted old mail', () => {
    const r = record([staffMail(10, 'Small group.'), guestMail(12, 'How big?\n\nOn Mon, 1 Dec 2026 at 10:00, CTS wrote:\n> hi'), touch(9, { source: 'mailchimp', direction: 'outbound', metadata: { subject: 'Spring tours' } }), touch(8, { source: 'mailchimp', metadata: { subject: 'Spring tours', email_clicked: true } }), note(7, 'will have a look')])
    expect(r.split('\n').map((l) => l.replace(/^\[.*?\] /, ''))).toEqual(['GUEST mail, subject "Re: Trip": How big?', 'STAFF mail, subject "Trip": Small group.', 'NEWSLETTER sent to many people: Spring tours', 'NEWSLETTER link clicked by the guest: Spring tours', 'STAFF NOTE: will have a look'])
  })
  it('tells a CRM letter from a staff mail, and a cut mail from a whole one', () => {
    const m = staffMail(10, 'x'.repeat(255))
    expect(record([m], { crmSendTimes: [ago(10)] })).toContain('OUR LETTER sent from the CRM')
    expect(record([m])).toContain('[only the start was kept]')
    expect(record([m], { fullText: new Map([[m.id, 'Whole text']]) })).toMatch(/STAFF mail, subject "Trip": Whole text$/)
  })
  it('a colleague\'s mail is staff\'s, an auto-reply is nobody\'s, and a mail cut inside the quoted part is whole', () => {
    const out = (metadata: Record<string, unknown>) => record([touch(5, { direction: 'outbound', raw: 'Hello', metadata: { automated: true, ...metadata } })])
    expect(out({ staff_sender: 'op@x.co', subject: 'Trip' })).toContain('STAFF mail (a colleague)')
    expect(out({ staff_sender: 'postmaster@x.co', subject: 'Undeliverable: Trip' })).toContain('AUTO-REPLY OR BOUNCE')
    expect(out({ subject: 'Your brochure' })).toContain('OUR AUTOMATIC LETTER')
    const reply = `Thanks\n\nOn Mon, 1 Dec 2026 at 10:00, CTS wrote:\n${'z'.repeat(400)}`.slice(0, 255)
    expect(record([guestMail(5, reply)])).not.toContain('only the start')
  })
  it('calls: voicemail, analysed, unknown', () => {
    const c = call(5, { customer_spoke: 'yes' })
    expect(record([call(5, { customer_spoke: 'no' })])).toContain('nobody talked')
    expect(record([c])).toContain('not on record')
    expect(record([c], { calls: new Map([[c.id, { summary: '客人想看行程。', facts: [{ key: 'next_step', value: '发邮件', quote: 'I will email you', speaker: 'employee' }] }]]) })).toContain('客人想看行程。 staff said "I will email you" (next_step: 发邮件)')
  })
  it('chat text replaces the text-less rows; without it the row says so', () => {
    const t = touch(5, { channel: 'messenger', source: 'messenger' })
    expect(record([t])).toContain('text not kept')
    expect(record([t], { chat: [{ at: ago(5), from: 'guest', channel: 'messenger', text: 'Hi there' }] }).split('\n')).toHaveLength(1)
  })
  it('keeps the newest when it is too long, and says so', () => {
    const r = record(Array.from({ length: 70 }, (_, i) => guestMail(100 - i, `m${i} ${'y'.repeat(1400)}`)))
    expect(r.length).toBeLessThan(RECORD_CHARS + 60); expect(r).toContain('older items left out'); expect(r).toContain('m69'); expect(r).not.toContain('m0 ')
  })
})

describe('judgeRecord and its budget', () => {
  const say = (r: Partial<Reading>): AskModel => vi.fn(async () => ({ text: JSON.stringify(reading(r)), inputTokens: 1000, outputTokens: 200 }))
  const q = { ask: 'handback' as const, record: RECORD, today: '2026-12-24' }
  it('two calls, paid at their real price', async () => {
    const b = new Budget(1); const ask = say({})
    expect(await judgeRecord(q, b, ask)).toMatchObject({ outcome: 'ai' })
    expect(ask).toHaveBeenCalledTimes(2); expect(b.usd).toBeCloseTo(2 * (1000 * 0.1 + 200 * 0.5) / 1e6, 9)
  })
  it('no money, no call; a budget is never passed however many ask at once', async () => {
    const ask = say({})
    for (const limit of [0, -1, Number.NaN, 1.9 * MAX_CALL_USD]) expect(await judgeRecord(q, new Budget(limit), ask)).toBeNull()
    expect(ask).not.toHaveBeenCalled()
    const b = new Budget(5 * MAX_CALL_USD)
    const dead: AskModel = vi.fn(async () => { throw new Error('timeout') })
    expect((await Promise.all(Array.from({ length: 10 }, () => judgeRecord(q, b, dead)))).every((v) => v === null)).toBe(true)
    expect(dead).toHaveBeenCalledTimes(4); expect(b.usd).toBeCloseTo(4 * MAX_CALL_USD, 9)
  })
  it('an answer that cannot be read is no verdict', async () => {
    for (const text of ['', 'sure!', '{"who":"ai"}', JSON.stringify(reading({ later_until: 'March' as never }))]) expect(await judgeRecord(q, new Budget(1), async () => ({ text, inputTokens: 1, outputTokens: 1 }))).toBeNull()
  })
})
