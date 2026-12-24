// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { classifyCall, classifyGuestText, classifyNote, mayPromise, mayQuote } from '../handback-words'
import { decideHandback, type HandbackInput, type HandbackTouch } from '../handback'

const NOW = new Date('2026-12-24T00:00:00.000Z')
const ago = (days: number): string => new Date(NOW.getTime() - days * 86_400_000).toISOString()
let n = 0
const touch = (days: number, t: Partial<HandbackTouch>): HandbackTouch =>
  ({ id: `t${n++}`, channel: 'email', direction: 'inbound', source: 'microsoft_mail', occurred_at: ago(days), raw: null, summary: null, metadata: {}, ...t })
const guestMail = (days: number, raw: string, subject = 'Your trip') => touch(days, { raw, metadata: { subject: `Re: ${subject}` } })
const staffMail = (days: number, raw = 'It is a small group, lovely to hear from you.', subject = 'Your trip') =>
  touch(days, { direction: 'outbound', raw, metadata: { counterparty: 'g@x.co', subject } })
const call = (days: number, metadata: Record<string, unknown>, direction: 'inbound' | 'outbound' = 'outbound') => touch(days, { channel: 'phone', source: 'twilio', direction, metadata })
const talk = (days: number, over: Record<string, unknown> = {}) => call(days, { customer_spoke: 'yes', talk_seconds: 60, ...over })
const note = (days: number, raw: string) => touch(days, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw, metadata: { outcome: 'spoke' } })
const run = (touches: HandbackTouch[], over: Partial<HandbackInput> = {}) => {
  const d = decideHandback({
    now: NOW, eligible: true, booked: false, qualifiedStage: false, retail: true, emails: ['g@x.co'], names: ['Jane Smith', 'Baker', 'Lisa'], staffTookBackAt: null, crmSendTimes: [],
    touches: [...touches].sort((a, b) => Date.parse(a.occurred_at) - Date.parse(b.occurred_at)), ...over,
  })
  return d.to === 'ai' ? d.rule : d.hold
}
const PLAIN = '客人表示会查看邮件。'
const Q = 'What is the group size?'
const answered = () => [guestMail(12, Q), staffMail(10)]
/** Guest wrote `text`, staff answered neutrally, then silence. */
const afterReply = (text: string) => run([guestMail(12, text), staffMail(10)])
const afterStaff = (text: string, subject?: string) => run([guestMail(12, Q, subject), staffMail(10, text, subject)])
const withCall = (summary: string | null, rest: HandbackTouch[] = [], meta: Record<string, unknown> = {}) => {
  const c = talk(12, meta)
  return run([c, ...rest], summary === null ? {} : { callSummaries: new Map([[c.id, summary]]) })
}

describe('decideHandback: who goes back', () => {
  it('staff answered, both sides quiet for 7 days → AI; not a moment earlier', () => {
    expect(run(answered())).toBe('staff_replied_quiet')
    expect(run([guestMail(9, Q), staffMail(7)])).toBe('staff_replied_quiet')
    expect(run([guestMail(9, Q), staffMail(6.99)])).toBe('too_soon')
  })
  it('staff never answered: only courtesy since our last word goes back', () => {
    expect(run([staffMail(30), guestMail(20, Q)])).toBe('waiting_staff')
    expect(run([staffMail(30), guestMail(8, 'Thank you, Baker. Kind regards, Jane')])).toBe('courtesy_unanswered')
    expect(run([staffMail(30), guestMail(6, 'Thank you, Baker.')])).toBe('too_soon')
  })
  it('a later "Thanks" does not close an open question, in a mail or a form', () => {
    expect(run([staffMail(30), guestMail(21, Q), guestMail(20, 'Thanks!')])).toBe('waiting_staff')
    expect(run([touch(21, { channel: 'web_form', source: 'web_form', raw: Q }), guestMail(20, 'Thanks')])).toBe('waiting_staff')
  })
  it('"Great, thanks" to a question of ours is a yes, not courtesy', () => {
    expect(run([staffMail(30, 'Shall we keep two seats?'), guestMail(20, 'Ok great, thanks')])).toBe('guest_unsure')
  })
  it('a call where the guest said they will read the mail', () => {
    expect(withCall(PLAIN)).toBe('staff_replied_quiet')
    expect(withCall(PLAIN, [note(12, 'please follow up 2027 brochure')])).toBe('we_owe')
    expect(withCall(PLAIN, [note(12, 'please follow up 2027 brochure'), staffMail(10)])).toBe('staff_replied_quiet')
  })
})

describe('decideHandback: who stays with staff', () => {
  it('a new form, a missed call back, or a mail answered only in another thread: the guest is waiting', () => {
    expect(run([...answered(), touch(8, { channel: 'meta_lead_form', source: 'meta_lead_form' })])).toBe('waiting_staff')
    expect(run([...answered(), call(8, { outcome: 'missed_inbound' }, 'inbound')])).toBe('waiting_staff')
    expect(run([guestMail(12, Q, 'Group size'), staffMail(10, 'Lovely photos from China.', 'Newsletter')])).toBe('waiting_staff')
  })
  it('words typed into a form are read too', () => {
    expect(run([touch(12, { channel: 'web_form', source: 'web_form', raw: 'Please call me' }), guestMail(11, Q), staffMail(10)])).toBe('guest_unsure')
  })
  it('same moment on both sides, a CRM letter, a note, a mail to somebody else: not an answer', () => {
    expect(run([guestMail(10, Q), staffMail(10)])).toBe('waiting_staff')
    expect(run(answered(), { crmSendTimes: [ago(10)] })).toBe('waiting_staff')
    expect(run([guestMail(12, Q), note(11, 'she will have a look')])).toBe('waiting_staff')
    expect(run([guestMail(12, Q), touch(10, { direction: 'outbound', raw: 'Hello', metadata: { counterparty: 'hotel@y.co', subject: 'Your trip' } })])).toBe('waiting_staff')
    expect(run([guestMail(12, Q), touch(10, { direction: 'outbound', raw: 'Hello', metadata: { counterparty: 'g@x.co', subject: 'FW: Your trip' } })])).toBe('waiting_staff')
  })
  it('opens and auto-replies are not activity; an unanswered dial and a CRM letter restart the days', () => {
    expect(run([...answered(), touch(2, { source: 'mailchimp', metadata: { engagement: 'click' } })])).toBe('staff_replied_quiet')
    expect(run([...answered(), touch(2, { raw: 'I am away', metadata: { automated: true, subject: 'Automatic reply: Your trip' } })])).toBe('staff_replied_quiet')
    expect(run([...answered(), call(2, { outcome: 'no_answer' })])).toBe('too_soon')
    expect(run([...answered(), staffMail(2)], { crmSendTimes: [ago(2)] })).toBe('too_soon')
  })
  it('booked, not eligible, trade, no email, qualified stage, never talked', () => {
    expect(run(answered(), { booked: true })).toBe('booked')
    expect(run(answered(), { eligible: false })).toBe('not_eligible')
    expect(run(answered(), { retail: false })).toBe('not_retail')
    expect(run(answered(), { emails: [] })).toBe('no_email')
    expect(run(answered(), { qualifiedStage: true })).toBe('quoted')
    expect(run([touch(20, { channel: 'meta_lead_form', source: 'meta_lead_form' }), call(10, { outcome: 'no_answer' })])).toBe('never_talked')
  })
  it.each([
    'Could you please call me on Monday?', 'Could you give me a call on Friday', 'We would like to book two places', 'We would like to go ahead and book',
    'We have already booked with another company', 'We have booked with Wendy Wu', 'We have decided to go to Japan instead', "We're not going ahead", "It's not for us",
    "We'll decide after Christmas", 'We are away until March', 'Maybe next year', 'Not interested, thanks', '太贵了', '我们明年再去', '我们已经报了别的团',
    'How do I unsubscribe?', 'How do I get off this list?', 'How can I stop these emails?', 'When are you free for a chat?', 'Is it possible to speak to someone?', 'How do we go ahead?', 'Where do I sign up?', 'What are the bank details?',
    'What is the fare?', 'Is it $6,999 each?', 'Is it ok if we decide after Christmas?', 'Price, thanks', 'Thanks\n> It is $6,999 per person', 'Thanks\n> Shall we hold it?\nYes please',
    'What is the price?', 'Can you quote two people for May?', 'How do I cancel?', 'Yes, thanks', 'No, thank you', 'Cancelled, thanks', 'Thanks. Call Me', 'Not Received, thanks', 'Email the brochure again, thanks', 'Thanks but it did not arrive',
  ])('the guest wrote %j', (t) => {
    expect(afterReply(t)).toBe('guest_unsure')
    expect(run([guestMail(14, t), guestMail(12, 'Thanks!'), staffMail(10)])).toBe('guest_unsure')
    expect(run([staffMail(30), guestMail(20, t)])).toBe('guest_unsure')
  })
  it.each(['It is 6999 per adult', 'The cost is 6,999 each for two people', 'Twin share 6999pp', 'Starting from 5,980', '每人6999纽币', '价格是5980元', 'It is NZD 6,999 each.', 'Please find the quotation attached.', 'The fare is 6.9k', 'about 7k each', 'seven thousand dollars each', 'Balance of 2000 is due in March', 'Only 2099 each.', 'See attached for the fare.', 'Attached is your proposal.', 'Attached is your tailor-made itinerary', '每人六千九。', '团费见附件。', `${'x '.repeat(1700)} $6,999`])(
    'staff may have quoted: %#', (t) => { expect(run([guestMail(12, Q), touch(10, { direction: 'outbound', metadata: { counterparty: 'g@x.co', subject: 'Your trip' }, id: 'm', raw: 'short' })], { fullText: new Map([['m', t]]) })).toBe('quoted') })
  it('a quote in the subject, in a machine-marked colleague mail, in a chat or in a note', () => {
    expect(afterStaff('See attached.', 'Quotation: NZD 6,999')).toBe('quoted')
    expect(run([...answered(), touch(11, { direction: 'outbound', raw: 'It is $6,999', metadata: { automated: true, counterparty: 'g@x.co' } })])).toBe('quoted')
    expect(run([...answered(), touch(9, { channel: 'whatsapp', source: 'whatsapp', direction: 'outbound', raw: '$6,999 each' })])).toBe('quoted')
    expect(run([...answered(), note(9, 'told her the price, 6999, will check email')])).toBe('note_unsure')
  })
  it.each(["I'll check with our supplier and come back", 'Let me check the flights', "I'll give you a call on Friday", 'We will send the itinerary tomorrow', '我查一下再回复您', 'Leave it with me.', 'Will send it through shortly.', 'I am working on your itinerary.', 'Still waiting on the airline.', 'Talk to you on Friday.', '明天发给您', 'I have put two seats on hold for you.'])(
    'we promised something: %j', (t) => expect(afterStaff(t)).toBe('we_owe'))
  it('a mail that did not arrive', () => {
    expect(run([...answered(), touch(9, { direction: 'outbound', raw: 'This message could not be delivered', metadata: { subject: 'Mail delivery failed: returning message', counterparty: 'g@x.co' } })])).toBe('bounced')
    expect(run([...answered(), touch(9, { direction: 'outbound', raw: '', metadata: { subject: 'Undelivered Mail Returned to Sender', automated: true } })])).toBe('bounced')
  })
  it('a call we have no summary of, or one that says more', () => {
    expect(withCall(null)).toBe('call_unsure')
    expect(withCall(null, [], { customer_spoke: undefined, outcome: 'spoke', talk_seconds: 110 })).toBe('call_unsure')
    expect(withCall(null, [staffMail(10)], { customer_spoke: 'unclear', talk_seconds: 300 })).toBe('call_unsure')
    for (const s of ['客人询问价格，表示会看邮件。', '客人说已经在别家订了', '客人要求员工周五打过去', 'Guest wants a call on Friday', '客人表示已选择不去中国', '那可能是她孙女的想法']) expect(withCall(s)).toBe('call_unsure')
    expect(withCall(PLAIN, [], { talk_seconds: 300 })).toBe('call_unsure')
    expect(withCall(PLAIN, [note(12, 'she will check our email')], { talk_seconds: 300 })).toBe('staff_replied_quiet')
    expect(withCall(PLAIN, [], { call_stance: 'not_now' })).toBe('declined')
  })
  it('notes: anything but "will read the mail" or "send her X"', () => {
    for (const t of ['she hung up, very angry', 'will get back to us next year', 'plan to travel 2028 will check email', 'follow up next wed after she talked to her friends', '']) expect(run([...answered(), note(9, t)])).toBe('note_unsure')
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'sheet_followup', direction: 'outbound', raw: 'she hung up, very angry' })])).toBe('note_unsure')
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'me_manual', direction: 'inbound', raw: 'she rang asking for a price' })])).toBe('note_unsure')
    // Harmless words, but the guest rang us: a person must look.
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'me_manual', direction: 'inbound', raw: 'she will check our email' })])).toBe('note_unsure')
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw: 'she will check our email', metadata: { callback_at: ago(-3) } })])).toBe('callback')
    expect(run([...answered(), touch(9, { channel: 'phone', source: 'me_manual', direction: 'outbound', raw: 'she will check our email', metadata: { outcome: 'not_interested' } })])).toBe('declined')
  })
  it('what we cannot read stays with staff', () => {
    const cut = staffMail(10, 'x'.repeat(255))
    expect(run([guestMail(12, Q), cut])).toBe('mail_unread')
    expect(run([guestMail(12, Q), cut], { fullText: new Map([[cut.id, 'It is a small group.']]) })).toBe('staff_replied_quiet')
    expect(run([guestMail(12, Q), cut], { fullText: new Map([[cut.id, `${'word '.repeat(600)}…`]]) })).toBe('mail_unread')
    expect(run([touch(20, { channel: 'messenger', source: 'messenger' }), touch(15, { channel: 'meta_lead_form', source: 'meta_lead_form' }), staffMail(10)])).toBe('mail_unread')
    expect(run([...answered(), touch(9, { channel: 'sms', source: 'x', raw: 'Can you call me?' })])).toBe('unreadable')
    expect(run([...answered(), touch(9, { occurred_at: 'not a time' })])).toBe('unreadable')
    expect(run([...answered(), guestMail(-2, 'Thanks')])).toBe('unreadable')
  })
  it('a guest a person took back returns only after something new from the guest', () => {
    expect(run(answered(), { staffTookBackAt: ago(9) })).toBe('staff_kept')
    expect(run([...answered(), call(8, { outcome: 'no_answer' })], { staffTookBackAt: ago(9) })).toBe('staff_kept')
    expect(run(answered(), { staffTookBackAt: ago(13) })).toBe('staff_replied_quiet')
  })
})

describe('handback words', () => {
  const names = ['Jane Smith', 'Baker']
  it.each(['Thanks!', 'Thank you so much, Baker', 'Received, many thanks. Kind regards, Jane Smith', 'Hi Baker\nThank you for the information\nJane\nSent from my iPhone', '谢谢，收到', 'Merry Christmas to you too'])('courtesy: %j', (t) => expect(classifyGuestText(t, names)).toBe('courtesy'))
  it.each(['What is the group size?', 'Hi Baker, thanks. Is the tour in English?', 'Thanks. When does the tour leave?'])('question: %j', (t) => expect(classifyGuestText(t, names)).toBe('question'))
  it.each(['', 'Jane', 'Great', 'Thanks Wendy Wu', 'Is our booking confirmed?', 'Are you able to call?'])('unsure or not a wish: %j', (t) => expect(classifyGuestText(t, names)).not.toBe('question'))
  it('figures: years, phones and links are not a price', () => {
    expect(mayQuote('The 2027 tour. Phone +64 9 375 1717, https://x.co/a/12345')).toBe(false)
    expect(mayQuote('leaves 16 October 2027, 15 days')).toBe(false)
    expect(mayQuote('from 5980')).toBe(true)
  })
  it('"we will be happy to help" is no promise', () => {
    expect(mayPromise('We will be happy to help.')).toBe(false)
    expect(mayPromise('I will send it')).toBe(true)
  })
  it('notes and calls', () => {
    expect(classifyNote('please follow up Natural China 30 May 2027', 2026, ['Natural China'])).toBe('asks_mail')
    expect(classifyNote('please follow up Natural China 30 May 2027', 2026)).toBe('unsure')
    expect(classifyNote('left voice message and will follow up the catalog 2027', 2026)).toBe('asks_mail')
    expect(classifyNote('She answered, no questions so far, just looking', 2026)).toBe('plain')
    for (const t of ['no need to follow up', 'please follow up 13 May', 'please follow up 2027 brochure refund']) expect(classifyNote(t, 2026)).toBe('unsure')
    expect(classifyGuestText('Price, thanks', ['Hope Price'])).toBe('unsure')
    expect(classifyGuestText('Thanks. Hope Price', ['Hope Price'])).toBe('courtesy')
    expect(classifyCall('客人表示会先看邮件。')).toBe('plain')
    expect(classifyCall('客人提了几个问题。')).toBe('unsure')
    expect(classifyCall('无人接听而留言，请客人回电。')).toBe('nobody')
    expect(classifyCall('请客人回电。')).toBe('unsure')
  })
})

describe('decideHandback: what the second review slipped through', () => {
  const NOBODY = ['无人接听，进入语音信箱。', '没有可用的对话内容', '录音中未出现客人']
  it.each(NOBODY)('a voicemail is no answer: %s', (s) => {
    const c = talk(10, { customer_spoke: 'unclear' })
    const over = { callSummaries: new Map([[c.id, s]]) }
    expect(run([guestMail(12, Q), c], over)).toBe('waiting_staff')
    expect(run([...answered(), { ...c, occurred_at: ago(9) }], { ...over, staffTookBackAt: ago(9.5) })).toBe('staff_kept')
    expect(run([...answered(), { ...c, occurred_at: ago(9), direction: 'inbound' }], over)).toBe('waiting_staff')
  })
  it.each(['客人会看邮件，要求不要再打电话', '客人会看，另外已经报了别家的团', '客人会看看，但觉得太贵', '客人会查看邮件，员工承诺发送新行程', '提出可发送 2027 年宣传册；客人表示同意并致谢。'])(
    'a call that says more: %s', (s) => expect(withCall(s, [staffMail(10)])).toBe('call_unsure'))
  it.each(['she will have a look, ring her Friday', 'she will have a look but thinks too expensive', 'told her 6.9k, will check email', 'prefers email, send itinerary', 'not now, will consider', 'please follow up refund', 'follow up ready to pay', 'please follow up phone call Monday'])(
    'a note that says more: %s', (t) => expect(run([...answered(), note(9.9, t), staffMail(9)])).toBe('note_unsure'))
  it('a mail sent before the note is not what the note asks for', () => {
    expect(run([...answered(), note(9, 'please follow up the 2027 brochure')])).toBe('we_owe')
  })
  it('"Great, thanks" to an offer in a CRM letter, or without a question mark', () => {
    expect(run([staffMail(30), staffMail(21, 'Shall we keep two seats for you?'), guestMail(20, 'Great, thanks')], { crmSendTimes: [ago(21)] })).toBe('guest_unsure')
    for (const t of ['Just say so if you would like me to hold two seats.', 'I can hold two seats if you wish.', 'Reply OK and the two seats are yours.']) expect(run([staffMail(30, t), guestMail(20, 'Great, thanks!')])).toBe('guest_unsure')
  })
  it('a staff mail hours after a CRM letter is still staff\'s own', () => {
    const cut = staffMail(9.9, 'x'.repeat(255))
    expect(run([...answered(), staffMail(10 - 1 / 48), cut], { crmSendTimes: [ago(10 - 1 / 48)] })).toBe('mail_unread')
  })
  it('a quote or an answer hidden in the quoted part of a reply', () => {
    const wrote = 'Thanks\n\nOn Mon, 1 Dec 2026 at 10:00, CTS wrote:\n'
    expect(run([guestMail(12, `${wrote}> It is a small group.`), staffMail(10)])).toBe('staff_replied_quiet')
    expect(run([guestMail(12, `${wrote}> It is $6,999 per person.`), staffMail(10)])).toBe('guest_unsure')
    expect(run([guestMail(12, `${wrote}> Shall we hold it?\nYes please`), staffMail(10)])).toBe('guest_unsure')
  })
  it('mails without a subject are not one thread; a promise is not cleared by another thread', () => {
    expect(run([guestMail(12, 'Is the tour in English?', ''), staffMail(10, 'Merry Christmas.', '')])).toBe('waiting_staff')
    expect(run([guestMail(12, Q), staffMail(11, 'I will send it tomorrow'), staffMail(10, 'Lovely photos.', 'Newsletter')])).toBe('we_owe')
  })
  it('"let me know if you have any questions" is no promise', () => {
    expect(afterStaff('It is a small group. Please let me know if you have any questions.')).toBe('staff_replied_quiet')
  })
})
