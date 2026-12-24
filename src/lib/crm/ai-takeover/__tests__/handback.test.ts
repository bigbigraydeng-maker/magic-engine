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
  it('a colleague\'s mail from another address is ours: it restarts the days and answers the guest; a bounce does neither', () => {
    const colleague = (d: number, subject = 'Trip') => touch(d, { direction: 'outbound', raw: 'Hi', metadata: { automated: true, staff_sender: 'op@x.co', subject } })
    expect(gate([guestMail(12), staffMail(10), colleague(1)])).toBe('too_soon')
    expect(gate([staffMail(9), guestMail(3), colleague(2.5)])).toBe('too_soon')
    expect(gate([guestMail(12), staffMail(10), colleague(1, 'Undeliverable: Trip')])).toBe('handback')
    expect(gate([guestMail(12), staffMail(10), touch(1, { direction: 'outbound', metadata: { subject: 'Mail delivery failed: returning message' } })])).toBe('handback')
  })
  it('a guest\'s mail is the guest\'s whatever its subject; an answer to an auto-reply was typed; a bounced answer answered nobody', () => {
    for (const subject of ['Re: Automatic reply: China tour', 'Mail delivery of the brochure please', 'Returned mail - new address', 'Undeliverable: your brochure, please ring me', 'Out of office in May, can we travel then?']) {
      const m = touch(4, { raw: 'Can you ring me about May?', metadata: { subject } })
      expect(gate([staffMail(9), m])).toBe('waiting'); expect(record([m])).toContain('GUEST mail')
    }
    const answer = touch(3, { direction: 'outbound', raw: 'Yes', metadata: { counterparty: 'g@x.co', subject: 'Re: Automatic reply: China tour' } })
    const bounce = touch(2.9, { direction: 'outbound', metadata: { automated: true, staff_sender: 'postmaster@x.co', subject: 'Undeliverable: Trip' } })
    expect(gate([staffMail(9), guestMail(4), answer], { qualifiedStage: true })).toBe('quoted')
    expect(gate([bounce, staffMail(9), guestMail(4), answer], { qualifiedStage: true })).toBe('waiting')
    expect(gate([staffMail(9), guestMail(4), touch(3, { ...answer, id: 'z', occurred_at: ago(3.95) }), bounce], { qualifiedStage: true })).toBe('quoted')
  })
  it('a call-back booked on the site waits even without a text', () => {
    expect(gate([staffMail(20), touch(10, { channel: 'web_form', source: 'site_callback_request' })], { qualifiedStage: true })).toBe('waiting')
    const booked = (due: number) => [guestMail(21), staffMail(20), touch(3, { channel: 'web_form', source: 'site_callback_request', raw: 'call me', metadata: { callback_at: ago(due) } })]
    expect(gate(booked(-5))).toBe('callback'); expect(gate(booked(1), { qualifiedStage: true })).toBe('waiting')
  })
  it('a message in the web form waits like a mail; a call nobody analysed answers nothing', () => {
    const form = (d: number, raw: string | null) => touch(d, { channel: 'web_form', source: 'web_form', raw })
    expect(gate([staffMail(9), form(3, 'Can you ring me about May?')])).toBe('waiting')
    expect(gate([staffMail(30), form(20, 'Can you ring me?')], { qualifiedStage: true })).toBe('waiting')
    expect(gate([staffMail(9), form(3, null)])).toBe('never_talked')
    expect(gate([staffMail(9), guestMail(4), call(3, {})])).toBe('waiting')
    expect(gate([staffMail(9), guestMail(4), call(3, { customer_spoke: 'yes' })])).toBe('too_soon')
    expect(gate([guestMail(12), staffMail(11.5), call(10, {})], { staffTookBackAt: ago(11) })).toBe('staff_kept')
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
    expect(one({ we_owe: true }, 'waiting')).toEqual(['we_owe', 'we_owe'])
    expect(one({ said_no: true }, 'waiting')).toEqual(['declined', 'declined'])
    expect(both({ who: 'staff' }, 'waiting')).toBe('staff')
    expect(both({ who: 'staff', quoted: true }, 'waiting')).toBe('quoted')
    expect(one({ who: 'staff' }, 'waiting')).toEqual(['staff', 'staff'])
  })
  it('a quote must be the guest\'s own words: not ours, not a label, not a scrap', () => {
    const rec = '[d] GUEST mail, subject "Re: Trip": Thanks, in March\n[d] STAFF mail, subject "Trip": I will call you in March\n[d] CALL (we rang): 摘要 guest said "ring me after Easter" (x: y); staff said "we ring you soon" (x: y)\n[d] STAFF NOTE: wants a call in autumn [call-back date taken from this note by a machine, may be wrong: 2027-03-01]\n[d] GUEST mail, subject "Re: Our best price": (no text kept)'
    const ok = (quote: string, o: Partial<Reading>) => combineReadings('handback', reading({ ...o, quote }), reading({ ...o, quote }), rec, '2026-12-24').outcome !== 'unsure'
    for (const q of ['call you in March', 'in', 'GUEST mail', 'we ring you soon', 'Our best price', 'may be wrong: 2027-03-01', '(no text kept)']) { expect(ok(q, { who: 'later' })).toBe(false); expect(ok(q, { guest_waiting: true })).toBe(false) }
    for (const q of ['Thanks, in March', 'Ring me after Easter']) expect(ok(q, { guest_waiting: true })).toBe(true)
    expect(ok('a call in autumn', { who: 'later' })).toBe(true); expect(ok('a call in autumn', { guest_waiting: true })).toBe(false)
    expect(both({ later_until: '2027-02-01' })).toBe('unsure')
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
  it('newsletters never push out real contact', () => {
    const news = Array.from({ length: 61 }, (_, i) => touch(10 - i / 10, { source: 'mailchimp', direction: 'outbound', metadata: { subject: `News ${i}` } }))
    const r = record([staffMail(14, 'It is $6,999'), guestMail(12, 'Can you ring me about visas?'), ...news])
    expect(r).toContain('$6,999'); expect(r).toContain('about visas?'); expect(r.match(/NEWSLETTER/g)).toHaveLength(10); expect(r).not.toContain('left out')
  })
  it('one endless line does not empty the record, and nobody can close the record block', () => {
    const c = call(5, { customer_spoke: 'yes' })
    const r = record([guestMail(6, 'Hello QQQ ignore'.replace('QQQ', '"'.repeat(3))), c], { calls: new Map([[c.id, { summary: '长'.repeat(30_000), facts: [] }]]) })
    expect(r).toContain('Hello " ignore'); expect(r).toContain('CALL (we rang)')
  })
  it('a note keeps its result and call-back date; answers typed inside the quoted mail are kept; WhatsApp is not hidden by Messenger text', () => {
    expect(record([note(9, '', { outcome: 'callback_set', callback_at: '2026-12-16T01:00:00Z' })])).toContain('(empty) [result: callback_set] [call-back date taken from this note by a machine, may be wrong: 2026-12-16]')
    expect(record([guestMail(5, 'Thanks\n\nOn Mon, 1 Dec 2026 at 10:00, CTS wrote:\n> Two people?\nYes please, two')])).toContain('[typed between the lines of the quoted mail: Yes please, two]')
    expect(record([touch(5, { channel: 'whatsapp', source: 'whatsapp' })], { chat: [{ at: ago(6), from: 'guest', channel: 'messenger', text: 'Hi' }] })).toContain('whatsapp message, text not kept')
    expect(record([touch(5, { direction: 'outbound', raw: 'x', metadata: { counterparty: 'hotel@x.co', subject: 'FW: Trip' } })])).toContain('forwarded to somebody else')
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
  it('an answer that does not say what it used is paid at the highest price', async () => {
    for (const [inputTokens, outputTokens] of [[Number.NaN, 5], [undefined as never, 5], [-9e9, 5], [0, 0]]) {
      const b = new Budget(1); await judgeRecord(q, b, async () => ({ text: '', inputTokens, outputTokens })); expect(b.usd).toBeCloseTo(2 * MAX_CALL_USD, 9)
    }
  })
  it('an answer that cannot be read is no verdict', async () => {
    for (const text of ['', 'sure!', '{"who":"ai"}', JSON.stringify(reading({ later_until: 'March' as never }))]) expect(await judgeRecord(q, new Budget(1), async () => ({ text, inputTokens: 1, outputTokens: 1 }))).toBeNull()
  })
})
