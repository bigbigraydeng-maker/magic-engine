// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { decideHandback, isMereCourtesy, type HandbackInput, type HandbackTouch } from '../handback'

const NOW = new Date('2026-12-24T00:00:00.000Z')
const ago = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString()
let n = 0
const touch = (days: number, t: Partial<HandbackTouch>): HandbackTouch =>
  ({ id: `t${n++}`, channel: 'email', direction: 'inbound', source: 'microsoft_mail', occurred_at: ago(days), raw: null, summary: null, metadata: {}, ...t })
const guestMail = (days: number, raw: string) => touch(days, { raw })
const staffMail = (days: number, raw = 'Lovely to hear from you. Any questions, just reply.') =>
  touch(days, { direction: 'outbound', raw, metadata: { counterparty: 'g@x.co', subject: 'Your trip' } })
const call = (days: number, metadata: Record<string, unknown>, direction: 'inbound' | 'outbound' = 'outbound') => touch(days, { channel: 'phone', source: 'twilio', direction, metadata })
const note = (days: number, raw: string) => touch(days, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw, metadata: { outcome: 'spoke' } })
const run = (touches: HandbackTouch[], over: Partial<HandbackInput> = {}) => {
  const d = decideHandback({
    now: NOW, eligible: true, booked: false, qualifiedStage: false, retail: true, hasEmail: true, staffTookBackAt: null, crmSendTimes: [],
    touches: [...touches].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at)), ...over,
  })
  return d.to === 'ai' ? d.rule : d.hold
}
const answered = () => [guestMail(12, 'What is the group size?'), staffMail(10)]

describe('decideHandback', () => {
  it('staff answered, both sides quiet for 7 days → AI; not a moment earlier', () => {
    expect(run(answered())).toBe('staff_replied_quiet')
    expect(run([guestMail(9, 'Hi?'), staffMail(7)])).toBe('staff_replied_quiet')
    expect(run([guestMail(9, 'Hi?'), staffMail(6.99)])).toBe('too_soon')
  })
  it('staff never answered: a question stays with staff however old, mere courtesy goes back', () => {
    expect(run([staffMail(30), guestMail(20, 'What is the group size?')])).toBe('waiting_staff')
    expect(run([staffMail(30), guestMail(20, 'Please send the itinerary')])).toBe('waiting_staff')
    expect(run([staffMail(30), guestMail(8, 'Thank you, Baker. Kind regards Jane')])).toBe('courtesy_unanswered')
    expect(run([staffMail(30), guestMail(6, 'Thank you, Baker.')])).toBe('too_soon')
  })
  it('a new form or a missed call back after staff answered means the guest is waiting again', () => {
    expect(run([...answered(), touch(8, { channel: 'meta_lead_form', source: 'meta_lead_form' })])).toBe('waiting_staff')
    expect(run([...answered(), call(8, { outcome: 'missed_inbound' }, 'inbound')])).toBe('waiting_staff')
  })
  it('opens, bounces and auto-replies are not activity; an unanswered dial and a CRM letter restart the days', () => {
    expect(run([...answered(), touch(2, { source: 'mailchimp', metadata: { engagement: 'click' } })])).toBe('staff_replied_quiet')
    expect(run([...answered(), touch(2, { raw: 'Undeliverable', metadata: { automated: true } })])).toBe('staff_replied_quiet')
    expect(run([...answered(), call(2, { outcome: 'no_answer' })])).toBe('too_soon')
    expect(run([...answered(), staffMail(2)], { crmSendTimes: [ago(2)] })).toBe('too_soon')
  })
  it('a letter the CRM sent is not staff answering the guest', () => {
    expect(run([guestMail(12, 'What is the group size?'), staffMail(10)], { crmSendTimes: [ago(10)] })).toBe('waiting_staff')
  })
  it('quoted stays with staff: by stage, by a price, by the word', () => {
    expect(run(answered(), { qualifiedStage: true })).toBe('quoted')
    expect(run([guestMail(12, 'Hi?'), staffMail(10, 'It is NZD 6,999 each.')])).toBe('quoted')
    expect(run([guestMail(12, 'Hi?'), staffMail(10, 'Please find the quotation attached.')])).toBe('quoted')
  })
  it('booked, not eligible, trade, no email, never talked', () => {
    expect(run(answered(), { booked: true })).toBe('booked')
    expect(run(answered(), { eligible: false })).toBe('not_eligible')
    expect(run(answered(), { retail: false })).toBe('not_retail')
    expect(run(answered(), { hasEmail: false })).toBe('no_email')
    expect(run([touch(20, { channel: 'meta_lead_form', source: 'meta_lead_form' }), call(10, { outcome: 'no_answer', customer_spoke: 'unclear' })])).toBe('never_talked')
  })
  it('a no, a "later" and a promised call stay with staff', () => {
    expect(run([guestMail(12, 'Not interested, thanks'), staffMail(10)])).toBe('declined')
    expect(run([guestMail(12, 'We will think about it'), staffMail(10)])).toBe('later')
    expect(run([...answered(), note(9, 'follow up in Feb 2028')])).toBe('we_owe')
    expect(run([...answered(), note(9, 'will get back to us next year')])).toBe('later')
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw: 'she will check our email', metadata: { outcome: 'callback_set', callback_at: ago(-3) } })])).toBe('callback')
  })
  it('a mail staff asked for and nobody sent is a debt; once sent it is not', () => {
    expect(run([call(12, { customer_spoke: 'yes', talk_seconds: 60 }), note(12, 'please follow up Silk Road')])).toBe('we_owe')
    expect(run([call(12, { customer_spoke: 'yes', talk_seconds: 60 }), note(12, 'please follow up Silk Road'), staffMail(10)])).toBe('staff_replied_quiet')
    expect(run([guestMail(12, 'Hi?'), staffMail(10, 'I will get back to you with the details.')])).toBe('we_owe')
  })
  it('what we cannot read or class stays with staff', () => {
    const cut = staffMail(10, 'x'.repeat(255))
    expect(run([guestMail(12, 'Hi?'), cut])).toBe('mail_unread')
    expect(run([guestMail(12, 'Hi?'), cut], { fullText: new Map([[cut.id, 'Any questions, just reply.']]) })).toBe('staff_replied_quiet')
    expect(run([guestMail(12, 'Hi?'), cut], { fullText: new Map([[cut.id, 'The price is $6,999.']]) })).toBe('quoted')
    expect(run([...answered(), touch(9, { channel: 'whatsapp', source: 'whatsapp', direction: 'outbound' })])).toBe('mail_unread')
    expect(run([...answered(), note(9, 'she hung up')])).toBe('note_unsure')
    expect(run([...answered(), call(9, { customer_spoke: 'yes', talk_seconds: 300 })])).toBe('note_unsure')
    expect(run(answered(), { callSummaries: ['客人询问价格。'] })).toBe('note_unsure')
    expect(run([...answered(), touch(9, { occurred_at: 'not a time' })])).toBe('unreadable_time')
  })
  it('a guest a person took back from the AI is not handed over again until something new happens', () => {
    expect(run(answered(), { staffTookBackAt: ago(9) })).toBe('staff_kept')
    expect(run(answered(), { staffTookBackAt: ago(11) })).toBe('staff_replied_quiet')
  })
})

describe('isMereCourtesy', () => {
  it.each(['Thanks!', 'Thank you, Lisa', 'Received, many thanks. Kind regards Jane Smith', '谢谢，收到', 'Merry Christmas to you too'])('yes: %s', (t) => expect(isMereCourtesy(t)).toBe(true))
  it.each(['', 'Thanks, what about May?', 'Thanks, please call me', 'Thank you. We want to go in 2027', 'Jane', '谢谢，请报价', 'Thanks but it did not arrive'])('no: %s', (t) => expect(isMereCourtesy(t)).toBe(false))
})
