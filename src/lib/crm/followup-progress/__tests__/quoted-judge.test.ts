import { describe, expect, it } from 'vitest'
import { datesIn, judgeQuoted, toursIn, type JudgeInput, type TouchIn } from '../quoted-judge'

const NOW = new Date('2026-12-17T01:00:00Z')
const day = (n: number): string => new Date(NOW.getTime() - n * 86_400_000).toISOString()

const quoteMail = (daysAgo: number, text: string): TouchIn => ({
  channel: 'email',
  direction: 'outbound',
  occurredAt: day(daysAgo),
  source: 'microsoft_mail',
  summary: 'Re: Tour enquiry',
  text,
  metadata: { counterparty: 'guest@example.test', subject: 'Re: Tour enquiry' },
})
const guestMail = (daysAgo: number, text: string): TouchIn => ({
  channel: 'email',
  direction: 'inbound',
  occurredAt: day(daysAgo),
  source: 'microsoft_mail',
  summary: text.slice(0, 40),
  text,
  metadata: null,
})
const SHANGHAI_QUOTE = 'Shanghai & Beyond departs 25 March 2027 at NZD $2,699 per person twin share.'

function input(touches: TouchIn[], over: Partial<JudgeInput['contact']> = {}, booked = false): JudgeInput {
  return {
    now: NOW,
    contact: { doNotContact: false, snoozeUntil: null, aiTakeoverSince: null, hasEmail: true, hasPhone: true, ...over },
    booked,
    touches,
  }
}

describe('quoted-judge: reading helpers', () => {
  it('finds tours and dates in a quote', () => {
    expect(toursIn('A Tale of Two Cities on 18 March 2027')).toEqual(['tale_two_cities'])
    expect(toursIn('Shanghai and Beyond or Best of China')).toEqual(['shanghai_beyond', 'best_of_china'])
    expect(datesIn('25 March 2027 and 25 May 2027')).toHaveLength(2)
  })
})

describe('quoted-judge: hard rules', () => {
  const quiet = [quoteMail(40, SHANGHAI_QUOTE)]
  it('nudges a silent quote of 40 days on one identified tour', () => {
    const r = judgeQuoted(input(quiet))
    expect(r).toMatchObject({ action: 'nudge', tour: 'shanghai_beyond', daysSinceQuote: 40 })
  })
  it.each([
    ['dnc flag', { doNotContact: true }, 'dnc'],
    ['snoozed', { snoozeUntil: '2027-02-01T00:00:00Z' }, 'snoozed'],
    ['ai takeover', { aiTakeoverSince: day(2) }, 'ai_takeover'],
    ['no channel', { hasEmail: false, hasPhone: false }, 'no_channel'],
  ])('holds: %s', (_n, over, reason) => {
    expect(judgeQuoted(input(quiet, over))).toMatchObject({ action: 'hold', reasons: [reason] })
  })
  it('holds a booked guest', () => {
    expect(judgeQuoted(input(quiet, {}, true))).toMatchObject({ action: 'hold', reasons: ['booked'] })
  })
  it('holds when we wrote in the last 7 days, bulk or not', () => {
    const bulk: TouchIn = { ...quoteMail(2, 'x'), source: 'mailchimp', metadata: { automated: true } }
    expect(judgeQuoted(input([...quiet, bulk]))).toMatchObject({ action: 'hold', reasons: ['mail_within_7d'] })
  })
})

describe('quoted-judge: reading the guest words', () => {
  it('trade (travel agent) is held, never nudged', () => {
    const r = judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(39, 'Thanks, will advise my clients. Travel Expert, Flight Centre')]))
    expect(r).toMatchObject({ action: 'hold', reasons: ['trade'] })
  })
  it('guest who said they cannot go is held', () => {
    const r = judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(39, 'Thank you but I am flying to Europe on March 26th')]))
    expect(r).toMatchObject({ action: 'hold', reasons: ['guest_declined'] })
  })
  it('guest question we never answered goes to staff first', () => {
    const r = judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(30, 'Could you tell me when you use the plane vs coach?')]))
    expect(r).toMatchObject({ action: 'staff_first' })
  })
  it('a fresh thank-you is not a question: wait 14 days', () => {
    const r = judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(5, 'Thanks, I will let you know.')]))
    expect(r).toMatchObject({ action: 'hold', reasons: ['closer_wait_14d'] })
  })
  it('an old thank-you may be nudged', () => {
    const r = judgeQuoted(input([quoteMail(60, SHANGHAI_QUOTE), guestMail(30, 'Thanks, I will let you know.')]))
    expect(r.action).toBe('nudge')
  })
  it('"decided to" alone is not a refusal; "decided not to" is', () => {
    expect(judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(39, 'We have decided to go ahead, thank you')])).action).toBe('nudge')
    expect(judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), guestMail(39, 'We have decided not to travel')]))).toMatchObject({
      reasons: ['guest_declined'],
    })
  })
  it('a guest who wrote twice is in a real conversation: a person calls', () => {
    const r = judgeQuoted(input([guestMail(70, 'I want to start in Beijing'), quoteMail(60, SHANGHAI_QUOTE), guestMail(55, 'Land only please'), quoteMail(50, 'Land only price attached.')]))
    expect(r).toMatchObject({ action: 'staff_review', reasons: ['engaged_conversation_staff_call'] })
  })
  it('messenger after our last contact: who spoke last is unknown', () => {
    const m: TouchIn = { channel: 'messenger', direction: 'inbound', occurredAt: day(20), source: 'meta', summary: 'Messenger 私信（4 条往来）', text: null, metadata: null }
    expect(judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), m]))).toMatchObject({
      action: 'staff_review',
      reasons: ['messenger_or_phone_after_our_last_contact'],
    })
  })
  it('opened-mail and form-fill rows are not guest words', () => {
    const opened: TouchIn = { channel: 'email', direction: 'inbound', occurredAt: day(3), source: 'mailchimp', summary: '打开了《Black Friday》', text: null, metadata: null }
    expect(judgeQuoted(input([quoteMail(40, SHANGHAI_QUOTE), opened])).action).toBe('nudge')
  })
})

describe('quoted-judge: which quote', () => {
  it('no staff quote mail → staff review', () => {
    expect(judgeQuoted(input([guestMail(30, 'hello')]))).toMatchObject({ action: 'staff_review', reasons: ['no_staff_quote_mail'] })
  })
  it('a forward is not our quote mail', () => {
    const fwd: TouchIn = { ...quoteMail(40, SHANGHAI_QUOTE), metadata: { counterparty: 'x@example.test', subject: 'Fwd: itinerary' } }
    expect(judgeQuoted(input([fwd])).reasons).toEqual(['no_staff_quote_mail'])
  })
  it('two tours in one quote → staff review, never pick one', () => {
    const r = judgeQuoted(input([quoteMail(40, 'Shanghai & Beyond 25 March 2027, or Best of China 13 May 2027')]))
    expect(r).toMatchObject({ action: 'staff_review', reasons: ['several_tours_in_quote'] })
  })
  it('tour not named → staff review', () => {
    expect(judgeQuoted(input([quoteMail(40, 'Thank you for your enquiry, we will send details.')])).reasons).toEqual(['tour_not_identified'])
  })
  it('the tour can be in the subject, and in an older mail than the last one', () => {
    const subjectOnly: TouchIn = {
      ...quoteMail(60, 'Please see the itinerary attached.'),
      metadata: { counterparty: 'g@example.test', subject: 'Re: Tour enquiry: China Discovery — A Tale of Two Cities' },
    }
    const shortLast = quoteMail(40, 'Happy to call you any time.')
    expect(judgeQuoted(input([subjectOnly, shortLast]))).toMatchObject({ action: 'nudge', tour: 'tale_two_cities', daysSinceQuote: 40 })
  })
  it('every quoted date already passed → staff review', () => {
    const r = judgeQuoted(input([quoteMail(60, 'Shanghai & Beyond departs 5 November 2026 at NZD $2,699')]))
    expect(r).toMatchObject({ action: 'staff_review', reasons: ['quoted_dates_passed'] })
  })
})

describe('quoted-judge: age', () => {
  it('under 14 days holds, over 120 days is for the next bulk round', () => {
    expect(judgeQuoted(input([quoteMail(8, SHANGHAI_QUOTE)]))).toMatchObject({ action: 'hold', reasons: ['quote_under_14d'] })
    expect(judgeQuoted(input([quoteMail(150, SHANGHAI_QUOTE)]))).toMatchObject({ action: 'nurture_later', reasons: ['quote_over_120d'] })
  })
})
