// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { tourCodeOf } from '../../keys'
import { checkDraft, daysNamed, linkIdentity, linksOf, namesIt, numbersOf, type DraftFacts, type DraftProblem } from '../checks'
import type { Reference } from '../select'
import { REFERENCE_BODY, TOUR_A, TOUR_B, registered } from './fixtures'

const refs: Reference[] = [{ role: 'same_batch_same_months', letter: registered(TOUR_A, '2027-01-06', '2027-03-11', 2) }]
const facts: DraftFacts = { tourName: 'River Towns', tourCode: tourCodeOf(TOUR_B), otherTourNames: ['Harbour Lights', 'Great Peaks', 'Highlights', 'River Towns and Lakes'], departOn: '2027-03-25', sendDate: '2027-01-06', monthsLeft: 2 }
const good = {
  subject: 'Your tour: the lantern festival, and three things to do early',
  body: REFERENCE_BODY.replace('Harbour Lights', 'River Towns'),
}

function codes(body: string, subject = good.subject, f: DraftFacts = facts, r: Reference[] = refs): DraftProblem[] {
  return checkDraft({ subject, body }, f, r).problems
}
const swap = (from: string, to: string) => good.body.replace(from, to)

describe('checkDraft: what passes', () => {
  it('a letter that only swaps the tour name', () => {
    expect(checkDraft(good, facts, refs)).toEqual({ ok: true, problems: [] })
  })
  it('the same link with other tracking, the target dates, and the stage written as a word', () => {
    const body = swap('utm_source=crm&utm_campaign=m2', 'utm_campaign=m3&utm_source=mail').replace('about two months away', 'leaving on 25 March 2027')
    expect(codes(body)).toEqual([])
    expect(codes(swap('about two months away', 'about three months away'), good.subject, { ...facts, monthsLeft: 3 })).toEqual([])
  })
  it('ordinary letter wording: quotes in brackets, numbered lists, the phone number, the tour name in quotes or with "and"', () => {
    expect(codes(swap('This month', 'Three small things to try: "Nǐ hǎo" (hello). This month'))).toEqual([])
    expect(codes(swap('River Towns', '"River Towns"'))).toEqual([])
    const amp: DraftFacts = { ...facts, tourName: 'Shanghai & Beyond' }
    expect(codes(swap('River Towns', 'Shanghai and Beyond'), good.subject, amp)).toEqual([])
    expect(codes(swap('River Towns', 'Xi’an Explorer'), good.subject, { ...facts, tourName: "Xi'an Explorer" })).toEqual([])
  })
  it('a money word the references themselves use', () => {
    const withYuan: Reference[] = [{ role: 'same_batch', letter: { ...refs[0].letter, body: `${REFERENCE_BODY}\nCarry some yuan in cash.` } }]
    expect(codes(`${good.body}\nCarry some yuan in cash.`, good.subject, facts, withYuan)).toEqual([])
  })
})

describe('checkDraft: links', () => {
  it.each([
    ['another page of the same site', 'https://www.example.govt.nz/destinations/other'],
    ['another site', 'https://other.example.com/deal'],
    ['a link without https', 'www.other-example.com/deal'],
    ['a bare domain', 'other-example.com/deal'],
    ['a capitalised bare domain', 'Other-Example.com/deal'],
    ['an email address', 'deals@other-example.com'],
  ])('refuses %s', (_name, link) => {
    expect(codes(`${good.body}\nMore: ${link}`)).toEqual(['link_not_in_references'])
  })
  it('refuses the same page with another non-tracking parameter', () => {
    const video: Reference[] = [{ role: 'same_batch', letter: { ...refs[0].letter, body: `${REFERENCE_BODY}\nWatch: https://www.video.example/watch?v=AAA111` } }]
    expect(codes(`${good.body}\nWatch: https://www.video.example/watch?v=AAA111&utm_source=x`, good.subject, facts, video)).toEqual([])
    expect(codes(`${good.body}\nWatch: https://www.video.example/watch?v=ZZZ999`, good.subject, facts, video)).toEqual(['link_not_in_references'])
  })
})

describe('checkDraft: numbers, prices and promises', () => {
  it.each<[string, string, string, DraftProblem]>([
    ['a new digit', 'at least six months', 'at least 9 months', 'number_not_in_references'],
    ['a full-width digit', 'at least six months', 'at least ９ months', 'number_not_in_references'],
    ['a number written as a word', 'at least six months', 'at least nine months', 'number_word_not_in_references'],
    ['a larger number written as a word', 'at least six months', 'at least eighteen months', 'number_word_not_in_references'],
    ['a demand for payment', 'We strongly recommend it.', 'Your final payment is now due.', 'money_or_promise_not_in_references'],
    ['a phone number with its groups swapped', '0800 123 456', '0800 456 123', 'phone_not_in_references'],
    ['a price with a symbol', 'We strongly recommend it.', 'From NZ$120 per person.', 'money_or_promise_not_in_references'],
    ['a price in words', 'We strongly recommend it.', 'It costs fifty dollars.', 'money_or_promise_not_in_references'],
    ['a promise', 'We strongly recommend it.', 'You get a free upgrade and a full refund.', 'money_or_promise_not_in_references'],
  ])('refuses %s', (_name, from, to, code) => {
    expect(codes(swap(from, to))).toContain(code)
  })
})

describe('checkDraft: calendar days', () => {
  const other = registered(TOUR_A, '2027-01-06', '2027-03-11', 2)
  const itinerary = `${REFERENCE_BODY}\nBeijing, 12–16 March.`
  const oneGroup: Reference[] = [{ role: 'same_batch_same_months', letter: { ...other, body: itinerary } }]
  const body = `${good.body}\nBeijing, 12–16 March.`
  it('refuses a day inside another group\'s trip (its itinerary), however it is written, and its departure day', () => {
    expect(codes(body, good.subject, facts, oneGroup)).toEqual(['other_group_date'])
    expect(codes(`${good.body}\nBeijing from March 12.`, good.subject, facts, oneGroup)).toEqual(['other_group_date'])
    expect(codes(`${good.body}\nBeijing from the 12th of March.`, good.subject, facts, oneGroup)).toEqual(['other_group_date'])
    expect(codes(`${good.body}\nYou fly out on 11 March.`, good.subject, facts, [{ role: 'same_batch', letter: { ...other, body: `${REFERENCE_BODY}\nYou fly out on 11 March.` } }])).toEqual(['other_group_date'])
  })
  it('refuses a day no reference carries', () => {
    expect(codes(`${good.body}\nThe fair opens on 2 January.`)).toEqual(['other_group_date'])
  })
  it('passes the month\'s shared day (outside the other group\'s trip), this group\'s own earlier letter, and the target\'s own days', () => {
    expect(codes(good.body)).toEqual([])
    const ownEarlier = registered(TOUR_B, '2026-12-02', '2027-03-25', 3, { body: itinerary })
    expect(codes(body, good.subject, facts, [refs[0], { role: 'same_tour_earlier', letter: ownEarlier }])).toEqual([])
    expect(codes(`${good.body}\nYou fly out on 25 March, and this note went out on January 6.`)).toEqual([])
  })
})

describe('checkDraft: another group left in', () => {
  it('refuses the reference group\'s departure day, a month nobody mentioned, and another tour\'s name', () => {
    expect(codes(swap('Happy New Year.', 'Happy New Year. You leave in April.'))).toEqual(['month_not_in_references'])
    expect(codes(swap('Happy New Year.', 'Happy New Year. Like our Harbour Lights guests, you will love it.'))).toEqual(['other_tour_named'])
    expect(codes(swap('Happy New Year.', 'Happy New Year. Highlights this month follow.'))).toEqual([])
    expect(codes(swap('Happy New Year.', 'Happy New Year. You may want a jacket.'))).toEqual([])
  })
  it('refuses a letter that names a longer tour or never names the tour', () => {
    expect(codes(REFERENCE_BODY)).toEqual(['tour_name_missing', 'other_tour_named'])
    expect(codes(swap('River Towns', 'River Towns and Lakes'))).toEqual(['tour_name_missing', 'other_tour_named'])
    expect(codes(swap('River Towns tour', 'River Towns Tour'))).toEqual([])
    expect(codes(swap('River Towns', 'Shanghai Beyond'), good.subject, { ...facts, tourName: 'Shanghai & Beyond' })).toEqual(['tour_name_missing'])
  })
})

describe('checkDraft: placeholders, markers, size', () => {
  it.each([
    ['another placeholder', 'Warm regards,', 'Warm regards, {{agent_name}}', 'placeholder_not_allowed'],
    ['the greeting placeholder used twice', 'Warm regards,', 'Warm regards, {{first_name}}', 'placeholder_not_allowed'],
    ['a single-brace placeholder', 'Warm regards,', 'Warm regards, {first_name}', 'leftover_marker'],
    ['a merge tag of another tool', 'Warm regards,', 'Warm regards, *|FNAME|*', 'leftover_marker'],
    ['a fill-me note', 'This month', '【fill in the news】', 'leftover_marker'],
    ['a bracketed note', 'This month', '[insert festival]', 'leftover_marker'],
    ['a round-bracket note', 'This month', '(insert date)', 'leftover_marker'],
    ['a percent merge tag', 'Warm regards,', 'Warm regards, %FIRST_NAME%', 'leftover_marker'],
    ['a lower-case tbc', 'This month', 'This month tbc', 'leftover_marker'],
    ['a blank line to fill', 'This month', 'This month ____', 'leftover_marker'],
    ['markdown bold', 'This month', '**This month**', 'leftover_marker'],
  ] as const)('refuses %s', (_name, from, to, code) => {
    expect(codes(swap(from, to))).toContain(code)
  })
  it('refuses the placeholder missing or in the subject', () => {
    expect(codes(swap('{{first_name}}', 'there'))).toEqual(['placeholder_not_allowed'])
    expect(codes(good.body, 'Hello {{first_name}}')).toEqual(['placeholder_not_allowed'])
  })
  it('does not take "<2 degrees, days >6" style comparisons in a reference for a marker', () => {
    const cold: Reference[] = [{ role: 'same_batch', letter: { ...refs[0].letter, body: `${REFERENCE_BODY}\nNights are <2 degrees, days >6.` } }]
    expect(codes(`${good.body}\nNights are <2 degrees, days >6.`, good.subject, facts, cold)).toEqual([])
  })
  it('refuses an empty letter and one that is too short or too long', () => {
    expect(codes('   ')).toEqual(['empty'])
    expect(codes('Kia ora {{first_name}}, your River Towns tour is close.')).toEqual(['too_short'])
    expect(codes(`${good.body}\n${'More soon. '.repeat(400)}`)).toEqual(['too_long'])
    expect(codes(good.body, 'x'.repeat(121))).toEqual(['subject_too_long'])
  })
})

describe('helpers', () => {
  it('linkIdentity keeps the page and its own parameters, drops tracking and a trailing full stop', () => {
    expect(linkIdentity('https://WWW.Example.govt.nz/destinations/region/?utm_source=1.')).toBe('example.govt.nz/destinations/region')
    expect(linkIdentity('www.example.govt.nz/destinations/region')).toBe('example.govt.nz/destinations/region')
    expect(linkIdentity('https://v.example/watch?v=A&utm_x=1')).toBe('v.example/watch?v=A')
  })
  it('linksOf finds bare domains and addresses, not abbreviations', () => {
    expect(linksOf('Mail a@b.co or see b.example.com/x, e.g. at 9 a.m. today.')).toEqual(['a@b.co', 'b.example.com/x'])
  })
  it('numbersOf ignores digits inside links and reads 1,200 as 1200', () => {
    expect(numbersOf('See https://x.co/a/2027?b=3 on 6 February, 1,200 steps')).toEqual(['6', '1200'])
  })
  it('namesIt wants whole words', () => {
    expect(namesIt('your River Towns tour', 'River Towns')).toBe(true)
    expect(namesIt('your River Townsfolk tour', 'River Towns')).toBe(false)
  })
  it('daysNamed reads the ways a day is written, not temperatures or years', () => {
    expect(daysNamed('Beijing, 12–16 March; on March 18, the 11th of March, Saturday 6 February 2027. March 2027. Around 1°C in March.')).toEqual(['12 march', '16 march', '11 march', '6 february', '18 march'])
  })
})
