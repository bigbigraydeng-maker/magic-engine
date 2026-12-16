import { describe, expect, it } from 'vitest'
import {
  decideReplyRecontact,
  prefilterReply,
  readReplyRecontactConfig,
  stripQuotedHistory,
  buildStaffNote,
  type Extraction,
  type ReplyRecontactConfig,
} from '../reply-recontact'
import { extractReplyRecontact } from '../reply-recontact-extract'
import { guardAgainstFreshRow } from '@/lib/inngest/functions/conversation-reply-recontact'

const NOW = new Date('2026-12-02T00:00:00.000Z')
const CTS: ReplyRecontactConfig = { enabled: true, leadMonths: 7, timeZone: 'Pacific/Auckland' }

function run(
  body: string,
  extraction: Extraction,
  over: Partial<{ config: ReplyRecontactConfig; now: Date; existing: string | null }> = {},
) {
  return decideReplyRecontact({
    cleanedBody: stripQuotedHistory(body),
    extraction,
    config: over.config ?? CTS,
    now: over.now ?? NOW,
    existingSnoozeUntil: over.existing ?? null,
  })
}

const COLE = 'Thanks for the information, touch base with me in February. I plan to make booking then.'
const TUTI =
  'Thank you we will be keen for October 2027. Our grandchildren preferred Japan in August so that was our trip away.'
const COLE_X: Extraction = { kind: 'recontact', quote: 'touch base with me in February', month: 2, year: null }
const TUTI_X: Extraction = { kind: 'travel_window', quote: 'we will be keen for October 2027', month: 10, year: 2027 }

describe('reply-recontact decision', () => {
  it('explicit recontact month -> start of that month (NZ time)', () => {
    const r = run(COLE, COLE_X)
    expect(r).toMatchObject({ action: 'snooze', kind: 'recontact', targetYear: 2027, targetMonth: 2 })
    // 1 Feb 2027 00:00 NZDT (UTC+13)
    if (r.action === 'snooze') expect(r.until).toBe('2027-01-31T11:00:00.000Z')
  })

  it('travel window only -> travel start minus configured lead months', () => {
    const r = run(TUTI, TUTI_X)
    expect(r).toMatchObject({ action: 'snooze', kind: 'travel_window', leadMonths: 7, travelStart: '2027-10-01' })
    // 1 Mar 2027 00:00 NZDT (UTC+13)
    if (r.action === 'snooze') expect(r.until).toBe('2027-02-28T11:00:00.000Z')
  })

  it('lead months come from config, not code', () => {
    const r = run(TUTI, TUTI_X, { config: { ...CTS, leadMonths: 6 } })
    expect(r.action).toBe('snooze')
    // 1 Apr 2027 00:00 NZDT (daylight time ends 4 Apr 2027)
    if (r.action === 'snooze') expect(r.until).toBe('2027-03-31T11:00:00.000Z')
  })

  it('the other month in the message (August) is not picked up', () => {
    const r = run(TUTI, { kind: 'travel_window', quote: 'Our grandchildren preferred Japan in August', month: 8, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'past_or_rejected_time' })
  })

  it('a question is never acted on', () => {
    const r = run('Can you send me the price for May?', { kind: 'recontact', quote: 'the price for May', month: 5, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'asks_question' })
  })

  it('asking for a quote / call now is not a deferral', () => {
    expect(prefilterReply('Please send a quote for the March tour')).toBe('asks_now')
    expect(prefilterReply('Call me tomorrow, touch base again in February')).toBe('asks_now')
  })

  it('already committing / paying is not a deferral', () => {
    expect(prefilterReply('Hi we have confirmed we would love to do a trip in October')).toBe('commits_now')
  })

  it('a reply that fills the stored preview is treated as possibly cut off', () => {
    const long = `Touch base with me in February. ${'x'.repeat(230)}`
    const r = decideReplyRecontact({
      cleanedBody: stripQuotedHistory(long),
      rawBody: long,
      extraction: COLE_X,
      config: CTS,
      now: NOW,
      existingSnoozeUntil: null,
    })
    expect(r).toEqual({ action: 'skip', reason: 'preview_truncated' })
    // a short reply followed by long quoted history is complete -> not truncated
    const withHistory = `Touch base with me in February.\n\nOn Mon, 1 Dec 2026 at 10:00 AM, CTS <a@b.c> wrote:\n${'y'.repeat(230)}`
    expect(
      decideReplyRecontact({
        cleanedBody: stripQuotedHistory(withHistory),
        rawBody: withHistory,
        extraction: COLE_X,
        config: CTS,
        now: NOW,
        existingSnoozeUntil: null,
      }).action,
    ).toBe('snooze')
  })

  it('out-of-office auto replies are ignored', () => {
    expect(prefilterReply('I am out of the office until 5 February with limited email access.')).toBe('auto_reply')
    expect(prefilterReply('Automatic reply: back in February')).toBe('auto_reply')
  })

  it('a date that only appears in quoted earlier mail is ignored', () => {
    const body =
      'Thanks!\n\nOn Mon, 1 Dec 2026 at 10:00 AM, CTS Tours <info@example.com> wrote:\n> We could touch base in February'
    expect(stripQuotedHistory(body)).toBe('Thanks!')
    const r = run(body, { kind: 'recontact', quote: 'touch base in February', month: 2, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'no_date_token' })
  })

  it('"From:" headers and > quoting are stripped too', () => {
    expect(stripQuotedHistory('OK will do\nFrom: CTS <a@b.c>\nSent: Monday\nin February')).toBe('OK will do')
    expect(stripQuotedHistory('Fine\n> in February')).toBe('Fine')
  })

  it('a quote the model made up is rejected', () => {
    const r = run(COLE, { kind: 'recontact', quote: 'please call me back in March', month: 3, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'quote_not_in_customer_text' })
  })

  it('model month disagreeing with the quote is rejected', () => {
    expect(run(COLE, { ...COLE_X, month: 3 })).toEqual({ action: 'skip', reason: 'model_month_disagrees_with_quote' })
  })

  it('model year not written by the customer and not the inferred one is rejected', () => {
    expect(run(COLE, { ...COLE_X, year: 2030 })).toEqual({ action: 'skip', reason: 'model_year_disagrees_with_inferred' })
  })

  it('qualifiers like "after" are unsure -> no action', () => {
    const r = run('Please touch base after February', { kind: 'recontact', quote: 'touch base after February', month: 2, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'qualifier_unsure' })
  })

  it('"may" the verb is not a month', () => {
    expect(prefilterReply('We may go later in the year, thanks')).toBe('no_date_token')
    expect(prefilterReply('Touch base with me in May thanks')).toBeNull()
  })

  it('less than 14 days away -> no action', () => {
    const r = run(
      'Touch base with me in January',
      { kind: 'recontact', quote: 'Touch base with me in January', month: 1, year: null },
      { now: new Date('2026-12-20T00:00:00Z') },
    )
    expect(r).toEqual({ action: 'skip', reason: 'less_than_14_days_away' })
  })

  it('current month is ambiguous -> no action', () => {
    const r = run('touch base with me in December', { kind: 'recontact', quote: 'touch base with me in December', month: 12, year: null })
    expect(r).toEqual({ action: 'skip', reason: 'current_month_ambiguous' })
  })

  it('beyond the 365 day cap -> no action', () => {
    const r = run(
      'we are keen for October 2028',
      { kind: 'travel_window', quote: 'keen for October 2028', month: 10, year: 2028 },
      { config: { ...CTS, leadMonths: 6 } },
    )
    expect(r).toEqual({ action: 'skip', reason: 'beyond_365_day_cap' })
  })

  it('never shortens an existing later snooze', () => {
    const r = run(COLE, COLE_X, { existing: '2027-03-15T00:00:00.000Z' })
    expect(r).toEqual({ action: 'skip', reason: 'existing_snooze_is_later_or_equal' })
  })

  it('an earlier existing snooze is replaced', () => {
    expect(run(COLE, COLE_X, { existing: '2026-12-20T00:00:00.000Z' }).action).toBe('snooze')
  })

  it('switch off -> no action', () => {
    const r = run(COLE, COLE_X, { config: readReplyRecontactConfig(null) })
    expect(r).toEqual({ action: 'skip', reason: 'switch_off' })
  })

  it('model "none" -> no action', () => {
    expect(run(COLE, { kind: 'none', quote: '', month: null, year: null })).toEqual({
      action: 'skip',
      reason: 'model_found_nothing',
    })
  })

  it('recontact kind needs a recontact cue in the quote', () => {
    const r = run(TUTI, { ...TUTI_X, kind: 'recontact' })
    expect(r).toEqual({ action: 'skip', reason: 'recontact_without_cue' })
  })

  it('staff note quotes the customer in Chinese', () => {
    const r = run(COLE, COLE_X)
    if (r.action !== 'snooze') throw new Error('expected snooze')
    expect(buildStaffNote(r, '2027/2/1')).toBe(
      '客人回信说："touch base with me in February"，系统自动放到 2027/2/1 再联系（不对可在客人页取消推迟）',
    )
  })
})

describe('config switch', () => {
  it('is off unless enabled is exactly true', () => {
    expect(readReplyRecontactConfig(undefined).enabled).toBe(false)
    expect(readReplyRecontactConfig({ crm_reply_recontact: { enabled: 'true' } }).enabled).toBe(false)
    expect(readReplyRecontactConfig({ crm_reply_recontact: { lead_months: 7 } }).enabled).toBe(false)
  })
  it('reads lead months and falls back on bad values', () => {
    expect(readReplyRecontactConfig({ crm_reply_recontact: { enabled: true, lead_months: 7 } })).toMatchObject({
      enabled: true,
      leadMonths: 7,
    })
    expect(
      readReplyRecontactConfig({ crm_reply_recontact: { enabled: true, lead_months: 99, time_zone: 'Nope/Zone' } }),
    ).toMatchObject({ leadMonths: 6, timeZone: 'Pacific/Auckland' })
  })
})

describe('write guard on the fresh contact row', () => {
  const row = { id: 'c1', last_seen_at: null, snooze_until: null, do_not_contact: false, stage: null }
  const until = '2027-01-31T11:00:00.000Z'
  it('blocks do-not-contact, suppressed stages and later snoozes', () => {
    expect(guardAgainstFreshRow({ ...row, do_not_contact: true }, until, [])).toBe('do_not_contact')
    expect(guardAgainstFreshRow({ ...row, stage: 'won' }, until, ['won'])).toBe('stage_suppressed')
    expect(guardAgainstFreshRow({ ...row, snooze_until: '2027-06-01T00:00:00Z' }, until, [])).toBe(
      'existing_snooze_is_later_or_equal',
    )
    expect(guardAgainstFreshRow(row, until, ['won'])).toBeNull()
  })
})

describe('extractor wrapper', () => {
  it('parses valid model JSON', async () => {
    const r = await extractReplyRecontact('x', NOW, async () => '{"kind":"recontact","quote":"in February","month":2,"year":null}')
    expect(r).toEqual({ ok: true, extraction: { kind: 'recontact', quote: 'in February', month: 2, year: null } })
  })
  it('bad output or a thrown call never throws, and yields no extraction', async () => {
    expect((await extractReplyRecontact('x', NOW, async () => 'sorry')).ok).toBe(false)
    expect((await extractReplyRecontact('x', NOW, async () => '{"kind":"maybe"}')).ok).toBe(false)
    expect(
      (
        await extractReplyRecontact('x', NOW, async () => {
          throw new Error('boom')
        })
      ).ok,
    ).toBe(false)
  })
})
