/**
 * Auto-answer decision, as a pure function: which rule applies, and exactly
 * what the customer would read. No database, no network, no model.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { formatDepartureDisplay } from '@/lib/tour-catalog/dates'
import type { PublishedTourFact } from '@/lib/tour-catalog/publish-contract'
import type { CommentCategory } from '../comment-classifier'
import { asksAboutSingleTravel, asksInWords, routeComment, type CommentIntent } from '../comment-routing'
import { composeReply, talksMoney } from '../comment-tour-draft'
import {
  answerDm,
  autoAnswerFlags,
  composePriceDm,
  effectiveAutoAnswerMode,
  genericDm,
  handoffReason,
  intendedPublicText,
  isAutoAnswerMode,
  isEmptyPlan,
  MAX_DMS_PER_24H,
  MIN_CONFIDENCE,
  parseAutoAnswerMode,
  planAutoAnswer,
  pleaseMessageUsLine,
  priceDmFor,
  privateOnlyLine,
  sentPrivateMessageLine,
  ungroundedDigits,
  type CatalogDraft,
  type PlanInput,
} from '../comment-auto-answer'

function tour(over: Partial<PublishedTourFact> = {}): PublishedTourFact {
  return {
    id: 't-loop',
    slug: 'harbour-loop',
    destination: 'land',
    tier: 'classic',
    name: 'Land Classic — Harbour Loop',
    title: null,
    durationText: '10 Days',
    displayPriceText: 'NZD $2,000 per person',
    highlights: [],
    inclusions: ['English-speaking tour guide'],
    exclusions: [],
    singleSupplement: 'NZD $400',
    soldOut: false,
    managesDepartures: true,
    isActive: true,
    departures: [{ departOn: '2027-03-25', displayDate: '25 March 2027', status: 'open', priceTextOverride: null }],
    ...over,
  }
}

const DRAFT: CatalogDraft = {
  reply: 'Hi Sam, thanks for asking. Included in this tour: English-speaking tour guide.',
  tourName: 'Land Classic — Harbour Loop',
  evidence: ['Included: English-speaking tour guide'],
}

const CTX = { clientName: 'Example Travel', siteUrl: 'https://example.test', authorFirstName: 'Sam' }

type DecisionOver = Partial<PlanInput['decision']>

/** A plan for one top-level comment, routed by the real keyword router. The classifier is sure and says "not their own booking". */
function plan(message: string, category: CommentCategory, over: Partial<PlanInput> = {}, decision: DecisionOver = {}) {
  const intent = routeComment({ category, comment_text: message }).intent
  return planAutoAnswer({
    decision: {
      category,
      confidence: 0.9,
      publicReply: category === 'praise' ? 'thanks-template' : null,
      needsHuman: category !== 'praise',
      ownBookingIssue: false,
      ...decision,
    },
    intent,
    asksInWords: asksInWords(message, category),
    asksSingle: asksAboutSingleTravel(message),
    ctx: CTX,
    isReply: false,
    hasTourCatalog: true,
    tour: null,
    draft: null,
    allowDm: true,
    allowPublicPraise: true,
    allowPublicQuestion: true,
    ...over,
  })
}

const GENERIC_DM = 'Hi Sam, thanks for your comment on our page. If you would like tour details, dates or prices, just reply here and tell us which tour you are interested in.'
/** After a private message that carries the answer (a price, catalog facts). */
const SENT_LINE = 'Thanks for asking, Sam — we have sent you a private message with the details.'
/** After the generic private message: nothing is promised about its content. */
const SENT_PLAIN = 'Thanks for asking, Sam — we have sent you a private message.'
/** When no private message landed. */
const NO_DM = 'Thanks for asking, Sam. Please send us a message and we will be glad to help.'

describe('mode', () => {
  beforeEach(() => { delete process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL })
  afterEach(() => { delete process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL })

  it('only the three known values are modes; anything else reads as off', () => {
    expect(['off', 'dry_run', 'live'].every(isAutoAnswerMode)).toBe(true)
    for (const bad of [undefined, null, '', 'on', 'LIVE', 1, true, {}]) {
      expect(isAutoAnswerMode(bad)).toBe(false)
      expect(parseAutoAnswerMode(bad)).toBe('off')
    }
  })

  it('the kill switch forces off, and only the exact value 1 is the kill switch', () => {
    expect(effectiveAutoAnswerMode('live')).toBe('live')
    expect(effectiveAutoAnswerMode('dry_run')).toBe('dry_run')
    expect(effectiveAutoAnswerMode(undefined)).toBe('off')
    process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL = '1'
    expect(effectiveAutoAnswerMode('live')).toBe('off')
    expect(effectiveAutoAnswerMode('dry_run')).toBe('off')
    process.env.SOCIAL_COMMENT_AUTO_ANSWER_KILL = 'true'
    expect(effectiveAutoAnswerMode('live')).toBe('live')
  })

  it('the limits are the ones the settings page tells the operator about', () => {
    expect(MAX_DMS_PER_24H).toBe(40)
    expect(MIN_CONFIDENCE).toBe(0.7)
  })
})

describe('never answered by the machine: wording', () => {
  // English and CJK wording from comment-routing.ts, including the phrases that
  // use price words or none of the older keywords.
  const HUMAN_ONLY: Array<[string, CommentCategory, string]> = [
    ['I want a refund', 'question', 'refund'],
    ['Can I get my money back?', 'question', 'refund'],
    ['I need to cancel my booking', 'other', 'refund'],
    ['Can I cancel?', 'question', 'refund'],
    ['My tour got canceled', 'other', 'refund'],
    ['我要退款', 'question', 'refund'],
    ['可以退团吗', 'question', 'refund'],
    ['取消订单', 'other', 'refund'],
    ['能退吗', 'question', 'refund'],
    ['Can I change my booking to April?', 'question', 'booking_change'],
    ['Can I change the date of my booking?', 'question', 'booking_change'],
    ['I need to reschedule', 'question', 'booking_change'],
    ['postpone', 'other', 'booking_change'],
    ['可以改期吗', 'question', 'booking_change'],
    ['可以改日期吗', 'question', 'booking_change'],
    ['我想延期', 'question', 'booking_change'],
    ['想换团', 'other', 'booking_change'],
    ['This is a scam', 'other', 'complaint'],
    ['Why was I charged twice for my deposit?', 'question', 'complaint'],
    ['I was overcharged, please explain', 'question', 'complaint'],
    ['Terrible service, no reply for weeks', 'praise', 'complaint'],
    ['Very disappointed with this trip', 'question', 'complaint'],
    ['我要投诉', 'other', 'complaint'],
    ['态度差，骗子', 'question', 'complaint'],
    ['太失望了', 'praise', 'complaint'],
    // No keyword at all: the classifier's word is enough.
    ['You ruined our holiday', 'complaint', 'complaint'],
    // A complaint that also asks the price is still a complaint.
    ['How much to fix the terrible room you gave us?', 'question', 'complaint'],
    ['Hello, thank you', 'complaint', 'complaint'],
    // Money on the writer's own booking: price words, but not a price enquiry.
    ['Still waiting for my deposit to come back', 'question', 'complaint'],
    ['We paid in full and heard nothing', 'question', 'complaint'],
    ['我已经付了定金，能换到四月那团吗', 'question', 'complaint'],
    ['付了钱没人理', 'other', 'complaint'],
  ]

  it.each(HUMAN_ONLY)('%j (%s) is handed off as %s', (message, category, reason) => {
    const result = plan(message, category, { tour: tour(), draft: DRAFT })
    expect(result).toMatchObject({ rule: 'handoff', handoff: reason, dm: null, publicAfterDm: null, publicNoDm: null })
    expect(intendedPublicText(result)).toBeNull()
    expect(isEmptyPlan(result)).toBe(true)
  })

  it('the classifier calling it a complaint is enough on its own, whatever intent the caller passes', () => {
    // The router already maps this category to the complaint intent; this is the
    // second lock for a caller that worked the intent out some other way.
    for (const intent of ['greeting', 'praise', 'faq_visa', 'price', 'unknown'] as const) {
      expect(handoffReason('complaint', 0.9, intent, false)).toBe('complaint')
      const result = planAutoAnswer({
        decision: { category: 'complaint', confidence: 0.9, publicReply: 'sorry-template', needsHuman: true, ownBookingIssue: false },
        intent, asksInWords: false, asksSingle: false, ctx: CTX, isReply: false, hasTourCatalog: true, tour: tour(), draft: DRAFT,
        allowDm: true, allowPublicPraise: true, allowPublicQuestion: true,
      })
      expect(result).toMatchObject({ rule: 'handoff', dm: null, publicAfterDm: null, publicNoDm: null })
    }
  })
})

describe('never answered by the machine: what the classifier says', () => {
  const ANSWERABLE: Array<[string, CommentCategory]> = [
    ['How much is this tour?', 'question'],
    ['Are they guided?', 'question'],
    ['What a wonderful day out', 'praise'],
    ['wow', 'other'],
  ]

  it.each(ANSWERABLE)('%j: the writer\'s own booking problem is handed off, keywords or not', (message, category) => {
    const result = plan(message, category, { tour: tour(), draft: DRAFT }, { ownBookingIssue: true })
    expect(result).toMatchObject({ rule: 'handoff', handoff: 'own_booking_issue', dm: null, publicAfterDm: null, publicNoDm: null })
  })

  it.each(ANSWERABLE)('%j: a classifier that did not say whether it is their own booking is not trusted', (message, category) => {
    for (const missing of [undefined, null] as const) {
      const result = plan(message, category, { tour: tour(), draft: DRAFT }, { ownBookingIssue: missing })
      expect(result).toMatchObject({ rule: 'handoff', handoff: 'classifier_unsure', dm: null, publicAfterDm: null, publicNoDm: null })
    }
  })

  it('only an explicit "no" lets a comment through', () => {
    expect(handoffReason('question', 0.95, 'unknown', false)).toBeNull()
    expect(handoffReason('question', 0.95, 'unknown', true)).toBe('own_booking_issue')
    expect(handoffReason('question', 0.95, 'unknown', null)).toBe('classifier_unsure')
    expect(handoffReason('question', 0.95, 'unknown', undefined)).toBe('classifier_unsure')
  })

  it.each(ANSWERABLE)('%j: under 0.7 confidence nothing is answered, whatever the category', (message, category) => {
    for (const confidence of [0, 0.3, 0.69, Number.NaN]) {
      const result = plan(message, category, { tour: tour(), draft: DRAFT }, { confidence })
      expect(result).toMatchObject({ rule: 'handoff', handoff: 'classifier_unsure' })
    }
    for (const confidence of [0.7, 0.85, 1]) {
      expect(plan(message, category, { tour: tour(), draft: DRAFT }, { confidence }).rule).not.toBe('handoff')
    }
  })

  it('spam, a missing category and an unknown category are handed off', () => {
    const intents: CommentIntent[] = ['unknown', 'greeting', 'price']
    for (const intent of intents) {
      expect(handoffReason('spam', 0.9, intent, false)).toBe('spam')
      expect(handoffReason(null, 0.9, intent, false)).toBe('classifier_unsure')
      expect(handoffReason('weird', 0.9, intent, false)).toBe('classifier_unsure')
    }
  })
})

describe('price questions', () => {
  it('answers in the private message with catalog strings only; the public reply has no money in it', () => {
    const result = plan('How much is this tour?', 'question', { tour: tour() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toBe(
      'Hi Sam, thanks for asking about Land Classic — Harbour Loop. Price: NZD $2,000 per person. Single supplement: NZD $400. If you have any other questions, just reply here.',
    )
    expect(result.publicAfterDm).toBe(SENT_LINE)
    expect(result.publicNoDm).toBe(NO_DM)
    for (const text of [result.publicAfterDm, result.publicNoDm]) {
      expect(text).not.toBeNull()
      expect(talksMoney(text ?? '')).toBe(false)
      expect(text).not.toMatch(/\d/)
      // The auto-answer path never uses the older wording with an emoji and the site link.
      expect(text).not.toMatch(/https?:|\p{Extended_Pictographic}/u)
    }
    // Answered only if the private message lands.
    expect(result).toMatchObject({ needsHumanAfterDm: false, needsHumanNoDm: true, tourName: 'Land Classic — Harbour Loop' })
  })

  it('single-room wording is a price question and gets the published supplement', () => {
    const result = plan('What is the price for a single room?', 'question', { tour: tour() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toContain('Single supplement: NZD $400.')
  })

  it.each([
    'Is it possible to travel alone?',
    'Can a single traveller join?',
    'Do you take solo travellers',
    'Any single rooms?',
  ])('"%s" has no price word: it is sent the price with the single supplement, and stays with a person', (message) => {
    expect(routeComment({ category: 'question', comment_text: message }).intent).toBe('unknown')
    const result = plan(message, 'question', { tour: tour() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toContain('Single supplement: NZD $400.')
    // The machine cannot tell whether that was the whole question: no "with the details", and a person still looks.
    expect(result).toMatchObject({ publicAfterDm: SENT_PLAIN, publicNoDm: NO_DM, needsHumanAfterDm: true, needsHumanNoDm: true })
  })

  it.each([
    'I will travel alone — do you include airport transfers?',
    'Can I travel alone at 85 with a walker?',
    'Travelling alone, will someone meet my mum at the airport?',
  ])('a single-travel question that also asks something else (%j) is never marked as answered', (message) => {
    const result = plan(message, 'question', { tour: tour() })
    expect(result).toMatchObject({ needsHumanAfterDm: true, needsHumanNoDm: true, publicAfterDm: SENT_PLAIN })
  })

  it('when the catalog draft answers such a question, the catalog answer is what goes out', () => {
    const result = plan('I will travel alone, is there a guide?', 'question', { tour: tour(), draft: DRAFT })
    expect(result).toMatchObject({ rule: 'answer_from_catalog', publicAfterDm: DRAFT.reply })
    expect(result.dm).not.toContain('Single supplement')
  })

  it('a single-travel question that keyword routing files under another topic is left as an ordinary question', () => {
    const message = 'I am a solo traveller, do I need a visa?'
    expect(routeComment({ category: 'question', comment_text: message }).intent).toBe('faq_visa')
    expect(plan(message, 'question', { tour: tour() })).toMatchObject({ rule: 'question_generic', dm: GENERIC_DM, needsHumanAfterDm: true })
  })

  it.each([
    'How much for someone travelling alone?',
    'Price for solo?',
    'How much if I go on my own?',
    'Cost for a single person please',
  ])('a price question about travelling alone (%j) gets no figure unless a single supplement is published', (message) => {
    expect(plan(message, 'question', { tour: tour({ singleSupplement: null }) })).toMatchObject({
      rule: 'price_generic', dm: GENERIC_DM, needsHumanAfterDm: true, needsHumanNoDm: true,
    })
    const withSupplement = plan(message, 'question', { tour: tour() })
    expect(withSupplement).toMatchObject({ rule: 'price_from_catalog', publicAfterDm: SENT_LINE, needsHumanAfterDm: false })
    expect(withSupplement.dm).toContain('Single supplement: NZD $400.')
  })

  it('a single-travel question is NOT answered with the tour price when no single supplement is published', () => {
    const noSupplement = tour({ singleSupplement: null })
    // No price word: it is an ordinary question again, and stays with a person.
    const plainAsk = plan('Can I travel alone on this tour?', 'question', { tour: noSupplement })
    expect(plainAsk).toMatchObject({ rule: 'question_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN, needsHumanAfterDm: true, needsHumanNoDm: true })
    // With a price word: still no figure, because the figure would not be what this person pays.
    const priced = plan('How much for a single traveller?', 'question', { tour: noSupplement })
    expect(priced).toMatchObject({ rule: 'price_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN, needsHumanAfterDm: true, needsHumanNoDm: true })
    for (const result of [plainAsk, priced]) expect(result.dm).not.toMatch(/\d/)
    // The same tour still answers an ordinary price question.
    expect(plan('How much?', 'question', { tour: noSupplement }).rule).toBe('price_from_catalog')
  })

  it('single-travel wording outside a question changes nothing', () => {
    expect(plan('As a solo traveller I felt so welcome', 'praise', { tour: tour() })).toMatchObject({ rule: 'keep_public', publicAfterDm: 'thanks-template' })
    expect(plan('solo traveller here', 'other', { tour: tour() }).rule).toBe('dm_only')
  })

  it('leaves the supplement out when the catalog has none', () => {
    const result = plan('How much?', 'question', { tour: tour({ singleSupplement: null }) })
    expect(result.dm).toBe(
      'Hi Sam, thanks for asking about Land Classic — Harbour Loop. Price: NZD $2,000 per person. If you have any other questions, just reply here.',
    )
  })

  it('every word of the price message is a fixed lead-in or a published string', () => {
    const t = tour()
    const dm = composePriceDm(t, null)
    const leftover = [t.name, t.displayPriceText ?? '', t.singleSupplement ?? '']
      .reduce((text, part) => text.split(part).join(''), dm)
    expect(leftover).toBe('Hi, thanks for asking about . Price: . Single supplement: . If you have any other questions, just reply here.')
  })

  it.each([
    ['the post names no single tour', { tour: null }],
    ['the tour has no published price', { tour: tour({ displayPriceText: null }) }],
    ['the published price is blank', { tour: tour({ displayPriceText: '  ' }) }],
    ['the published price carries a link', { tour: tour({ displayPriceText: 'see www.example.test' }) }],
    ['the published price carries a bare domain', { tour: tour({ displayPriceText: 'NZD $2,000, book at example.co.nz' }) }],
    ['the published price has a line break in it', { tour: tour({ displayPriceText: 'NZD $2,000 per person\nCall now for a secret deal' }) }],
    ['the published price carries a phone number', { tour: tour({ displayPriceText: 'NZD $2,000, ring 09 123 4567' }) }],
    ['the published price carries an @', { tour: tour({ displayPriceText: 'NZD $2,000, ask sales@example.test' }) }],
    ['the single supplement has a line break in it', { tour: tour({ singleSupplement: 'NZD $400\r\nor message us' }) }],
    ['the single supplement carries a phone number', { tour: tour({ singleSupplement: 'call +64 21 555 0100' }) }],
    ['the single supplement carries an @', { tour: tour({ singleSupplement: '@someone' }) }],
    ['the single supplement carries a link', { tour: tour({ singleSupplement: 'https://example.test/single' }) }],
  ])('falls back to the generic message when %s', (_why, over) => {
    const result = plan('How much is it?', 'question', over)
    // The generic message carries no answer, so the public line does not say "with the details".
    expect(result).toMatchObject({
      rule: 'price_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN, publicNoDm: NO_DM,
      needsHumanAfterDm: true, needsHumanNoDm: true,
    })
    expect(result.dm).not.toMatch(/\d/)
  })

  it('a trailing line break or full stop on a plain price is tidied, not refused', () => {
    const result = plan('How much is it?', 'question', { tour: tour({ displayPriceText: ' NZD $2,000 per person.\n', singleSupplement: 'NZD $400. ' }) })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toContain('Price: NZD $2,000 per person. Single supplement: NZD $400. If you have')
  })

  it('a number the catalog does not contain forces the generic message', () => {
    const t = tour()
    const withStrayNumber = () => 'Hi, thanks for asking about Land Classic — Harbour Loop. Price: NZD $2,000 per person. Only 3 seats left.'
    expect(ungroundedDigits(withStrayNumber(), t)).toEqual(['3'])
    expect(priceDmFor(t, null, withStrayNumber)).toBeNull()
    const result = plan('How much is it?', 'question', { tour: t, composePrice: withStrayNumber })
    expect(result).toMatchObject({ rule: 'price_generic', dm: GENERIC_DM, needsHumanAfterDm: true })
  })

  it('a number must be the whole number, not a piece of a published one', () => {
    expect(ungroundedDigits('Price: NZD $2,000. Single supplement: NZD $400.', tour())).toEqual([])
    expect(ungroundedDigits('Price: NZD $200.', tour())).toEqual(['200'])
    expect(ungroundedDigits('Only 2 left at NZD $2,000.', tour())).toEqual(['2'])
    expect(ungroundedDigits('Price: NZD $２，０００.', tour())).toEqual([])
  })

  it('a tour that is not priced by departure does not excuse a number just because a departure date has it', () => {
    // tour() departs on 25 March 2027; its price message lists no dates.
    expect(ungroundedDigits('Price: NZD $2,000. Only 25 seats left for 2027.', tour())).toEqual(['25', '2027'])
  })

  it('a price question inside praise is still a price question', () => {
    const result = plan('Looks amazing! How much per person?', 'praise', { tour: tour() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.publicAfterDm).toBe(SENT_LINE)
  })

  it('a first name that reads as money talk is dropped from the public reply, never sent as is', () => {
    const result = plan('How much?', 'question', { tour: tour(), ctx: { ...CTX, authorFirstName: 'Price' } })
    expect(result.publicAfterDm).toBe('Thanks for asking — we have sent you a private message with the details.')
    expect(result.publicNoDm).toBe('Thanks for asking. Please send us a message and we will be glad to help.')
  })
})

describe('a tour whose departures are priced differently', () => {
  const dep = (departOn: string, displayDate: string, priceTextOverride: string | null) =>
    ({ departOn, displayDate, status: 'open' as const, priceTextOverride })
  /** The first departure is sold at the tour's price, the next two at their own. */
  const mixed = () => tour({
    departures: [
      dep('2027-03-25', '25 March 2027', null),
      dep('2027-05-25', '25 May 2027', 'NZD $2,200'),
      dep('2027-11-05', '5 November 2027', 'NZD $2,200'),
    ],
  })

  it('says each price next to the departure dates it applies to, in the private message only', () => {
    const result = plan('How much is this tour?', 'question', { tour: mixed() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toBe(
      'Hi Sam, thanks for asking about Land Classic — Harbour Loop. The price depends on the departure date. '
      + 'Departing 25 March 2027: NZD $2,000 per person. Departing 25 May 2027, 5 November 2027: NZD $2,200. '
      + 'Single supplement: NZD $400. If you have any other questions, just reply here.',
    )
    expect(result.publicAfterDm).toBe(SENT_LINE)
    expect(result.publicNoDm).toBe(NO_DM)
    for (const text of [result.publicAfterDm, result.publicNoDm]) {
      expect(talksMoney(text ?? '')).toBe(false)
      expect(text).not.toMatch(/\d/)
    }
    expect(result).toMatchObject({ needsHumanAfterDm: false, needsHumanNoDm: true, tourName: 'Land Classic — Harbour Loop' })
  })

  it('a single-room question gets the same list and the published supplement', () => {
    const result = plan('What about single travellers, how much extra does it cost', 'question', { tour: mixed() })
    expect(result.rule).toBe('price_from_catalog')
    expect(result.dm).toContain('Departing 25 May 2027, 5 November 2027: NZD $2,200. Single supplement: NZD $400.')
  })

  it('never quotes the tour-level price for a date that has its own price', () => {
    // Every bookable departure has its own price: the "From" figure on the tour is not said at all.
    const t = tour({
      displayPriceText: 'From NZD $3,000',
      departures: [
        dep('2027-03-18', '18 March 2027', 'NZD $3,000'),
        dep('2027-06-10', '10 June 2027', 'NZD $3,300'),
        dep('2027-08-21', '21 August 2027', 'NZD $3,300'),
      ],
    })
    const dm = priceDmFor(t, null)
    expect(dm).toBe(
      'Hi, thanks for asking about Land Classic — Harbour Loop. The price depends on the departure date. '
      + 'Departing 18 March 2027: NZD $3,000. Departing 10 June 2027, 21 August 2027: NZD $3,300. '
      + 'Single supplement: NZD $400. If you have any other questions, just reply here.',
    )
    expect(dm).not.toContain('From')
  })

  it('when every bookable departure shares one price, that price is said once, without dates', () => {
    const t = tour({
      displayPriceText: 'From NZD $3,000',
      departures: [dep('2027-06-10', '10 June 2027', 'NZD $3,300'), dep('2027-08-21', '21 August 2027', 'NZD $3,300.')],
    })
    expect(priceDmFor(t, null)).toBe(
      'Hi, thanks for asking about Land Classic — Harbour Loop. Price: NZD $3,300. Single supplement: NZD $400. If you have any other questions, just reply here.',
    )
  })

  it('every word of the message is a fixed lead-in or a published string', () => {
    const t = mixed()
    const publishedStrings = [
      t.name, t.displayPriceText ?? '', t.singleSupplement ?? '',
      ...t.departures.flatMap((d) => [d.displayDate, d.priceTextOverride ?? '']),
    ].filter((part) => part.length > 0).sort((a, b) => b.length - a.length)
    const leftover = publishedStrings.reduce((text, part) => text.split(part).join(''), composePriceDm(t, null))
    expect(leftover).toBe(
      'Hi, thanks for asking about . The price depends on the departure date. Departing : . Departing , : . Single supplement: . If you have any other questions, just reply here.',
    )
  })

  it.each([
    ['a departure price carries a link', 'see www.example.test'],
    ['a departure price carries a bare domain', 'NZD $2,200, book at example.co.nz'],
    ['a departure price has a line break in it', 'NZD $2,200\nCall now for a secret deal'],
    ['a departure price carries a phone number', 'NZD $2,200, ring 09 123 4567'],
    ['a departure price carries an @', 'ask sales@example.test'],
  ])('falls back to the generic message when %s', (_why, bad) => {
    const t = tour({ departures: [dep('2027-03-25', '25 March 2027', null), dep('2027-05-25', '25 May 2027', bad)] })
    expect(priceDmFor(t, 'Sam')).toBeNull()
    expect(plan('How much is it?', 'question', { tour: t })).toMatchObject({ rule: 'price_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN })
  })

  it.each(['', '25/05/2027', '25 May 2027 (only 2 seats left)', 'Call 09 123 4567'])(
    'falls back to the generic message when a departure date reads %j instead of a plain date',
    (displayDate) => {
      const t = tour({ departures: [dep('2027-03-25', '25 March 2027', null), dep('2027-05-25', displayDate, 'NZD $2,200')] })
      expect(priceDmFor(t, 'Sam')).toBeNull()
    },
  )

  it('a number that is neither a published price nor a published date still forces the generic message', () => {
    const t = mixed()
    const withStrayNumber = () => `${composePriceDm(t, null)} Only 3 seats left.`
    expect(ungroundedDigits(composePriceDm(t, null), t)).toEqual([])
    expect(ungroundedDigits(withStrayNumber(), t)).toEqual(['3'])
    expect(priceDmFor(t, null, withStrayNumber)).toBeNull()
  })

  it.each(['Sold out', 'Price on request', 'TBC'])('a departure "price" with no figure in it (%j) is never listed', (note) => {
    const t = tour({ departures: [dep('2027-03-25', '25 March 2027', null), dep('2027-05-25', '25 May 2027', note)] })
    expect(priceDmFor(t, 'Sam')).toBeNull()
    expect(plan('How much is it?', 'question', { tour: t })).toMatchObject({ rule: 'price_generic', dm: GENERIC_DM, needsHumanAfterDm: true })
  })

  it('a tour price with no figure in it is not put next to a date either', () => {
    const t = tour({ displayPriceText: 'Price on application', departures: [dep('2027-03-25', '25 March 2027', null), dep('2027-05-25', '25 May 2027', 'NZD $2,200')] })
    expect(priceDmFor(t, 'Sam')).toBeNull()
  })

  it('a line or paragraph separator in a price field counts as a line break', () => {
    for (const sep of ['\u2028', '\u2029']) {
      const t = tour({ departures: [dep('2027-03-25', '25 March 2027', null), dep('2027-05-25', '25 May 2027', `NZD $2,200${sep}Call now`)] })
      expect(priceDmFor(t, 'Sam')).toBeNull()
      expect(priceDmFor(tour({ displayPriceText: `NZD $2,000${sep}Call now` }), 'Sam')).toBeNull()
    }
  })

  it('accepts every date the catalog itself formats', () => {
    // If the catalog's display format ever changes, this fails instead of every by-departure price silently going generic.
    for (let month = 1; month <= 12; month++) {
      const first = `2027-${String(month).padStart(2, '0')}-05`
      const second = `2027-${String(month).padStart(2, '0')}-28`
      const t = tour({ departures: [dep(first, formatDepartureDisplay(first), null), dep(second, formatDepartureDisplay(second), 'NZD $2,200')] })
      expect(priceDmFor(t, null)).toContain(`Departing ${formatDepartureDisplay(second)}: NZD $2,200.`)
    }
  })

  it('a list too long to be one of our short messages falls back to the generic message', () => {
    const many = Array.from({ length: 120 }, (_, i) => {
      const day = String((i % 28) + 1)
      return dep(`2027-01-${day.padStart(2, '0')}`, `${day} January 2027`, `NZD $${3000 + i}`)
    })
    expect(priceDmFor(tour({ departures: many }), null)).toBeNull()
  })
})

describe('a price word in a comment that asks nothing', () => {
  const REMARK = 'The last time I went it cost me a fortune for the flight but everything else was paid for'

  it('is not a price question: no "Thanks for asking", no price, the generic private message only', () => {
    expect(routeComment({ category: 'other', comment_text: REMARK }).intent).toBe('price')
    expect(asksInWords(REMARK)).toBe(false)
    const result = plan(REMARK, 'other', { tour: tour() })
    expect(result).toMatchObject({ rule: 'dm_only', dm: GENERIC_DM, publicAfterDm: null, publicNoDm: null, tourName: null })
    // It may be a price enquiry in words we do not know, so it stays with a person.
    expect(result).toMatchObject({ needsHumanAfterDm: true, needsHumanNoDm: true })
  })

  const FIXED_THANKS = 'Sam, thank you so much — that genuinely means a lot to our team. 🙏'

  it('inside praise it gets the fixed thank-you, never the model-written one, and no price', () => {
    const result = plan('Great value, not expensive at all', 'praise', { tour: tour() })
    expect(result).toMatchObject({ rule: 'keep_public', dm: GENERIC_DM, publicAfterDm: FIXED_THANKS, publicNoDm: FIXED_THANKS })
  })

  it.each([
    'Thank you, Sam! So glad you found it cheap and wonderful 🙏',
    'Thank you! We work hard to keep our prices fair.',
  ])('a model-written thank-you that says the money word back (%j) is not posted', (draft) => {
    expect(talksMoney(draft)).toBe(true)
    const result = plan('Such a cheap and wonderful trip, loved every minute', 'praise', { tour: tour() }, { publicReply: draft })
    expect(result.rule).toBe('keep_public')
    for (const text of [result.publicAfterDm, result.publicNoDm]) {
      expect(text).toBe(FIXED_THANKS)
      expect(talksMoney(text ?? '')).toBe(false)
    }
  })

  it('the fixed thank-you drops a first name that reads as money talk', () => {
    const result = plan('So cheap and wonderful', 'praise', { ctx: { ...CTX, authorFirstName: 'Price' } })
    expect(result.publicAfterDm).toBe('Thank you so much — that genuinely means a lot to our team. 🙏')
  })

  it('praise with no money word in it keeps the thank-you it always got', () => {
    expect(plan('What a wonderful day out', 'praise').publicAfterDm).toBe('thanks-template')
  })

  it.each([
    'Please keep posting these, the price is so fair',
    'Fantastic tour, worth the price. Please thank Lily our guide!',
    'Great price',
    'Great price, more tours like this please',
  ])('"please" or a price noun inside praise (%j) is not a request', (message) => {
    const result = plan(message, 'praise', { tour: tour() })
    expect(result).toMatchObject({ rule: 'keep_public', dm: GENERIC_DM, publicAfterDm: FIXED_THANKS })
  })

  it('nobody is thanked "for asking" unless the classifier or the wording says they asked', () => {
    for (const category of ['praise', 'other'] as const) {
      const result = plan(REMARK, category, { tour: tour() })
      for (const text of [result.dm, result.publicAfterDm, result.publicNoDm]) expect(text ?? '').not.toMatch(/thanks for asking/i)
    }
  })

  it.each([
    ['the classifier calls it a question', 'Single cost', 'question' as const],
    ['it carries a question mark', 'Looks lovely. Price?', 'other' as const],
    ['it says "how much"', 'Single how much', 'other' as const],
    ['it says "please"', 'Cost please', 'other' as const],
    ['it opens with "please send"', 'Please send the price', 'other' as const],
    ['it is nothing but a price noun', 'Price', 'other' as const],
    ['it is a price noun and filler words', 'price for 2 adults', 'other' as const],
    ['it is a price noun and "pls"', 'Price pls', 'other' as const],
  ])('is still a price question when %s', (_why, message, category) => {
    expect(plan(message, category, { tour: tour() }).rule).toBe('price_from_catalog')
  })

  it('under another comment nothing is sent, and it still stays with a person', () => {
    expect(plan(REMARK, 'other', { tour: tour(), isReply: true })).toMatchObject({
      rule: 'no_action', dm: null, publicAfterDm: null, publicNoDm: null, needsHumanAfterDm: true, needsHumanNoDm: true,
    })
    // A reply with no price word in it is not kept for anyone.
    expect(plan('wow', 'other', { isReply: true })).toMatchObject({ rule: 'no_action', needsHumanAfterDm: false, needsHumanNoDm: false })
  })
})

describe('other questions', () => {
  it('with a catalog draft: the public reply is the draft, the private message says the same and names the tour', () => {
    const result = plan('Are they guided?', 'question', { draft: DRAFT })
    expect(result).toMatchObject({
      rule: 'answer_from_catalog',
      publicAfterDm: DRAFT.reply,
      publicNoDm: DRAFT.reply,
      needsHumanAfterDm: false,
      needsHumanNoDm: false,
      publicIsCatalogDraft: true,
      tourName: DRAFT.tourName,
    })
    expect(result.dm).toBe(
      'Hi Sam, thanks for asking about Land Classic — Harbour Loop. Included in this tour: English-speaking tour guide. If you have any other questions, just reply here.',
    )
  })

  it('without a draft: acknowledged, not answered', () => {
    const result = plan('Is it suitable for slow walkers?', 'question')
    expect(result).toMatchObject({
      rule: 'question_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN, publicNoDm: NO_DM,
      needsHumanAfterDm: true, needsHumanNoDm: true,
    })
  })

  it('an FAQ question follows the same rule as any other question', () => {
    expect(plan('Do I need a visa?', 'question').rule).toBe('question_generic')
    expect(plan('Do I need a visa?', 'question', { draft: DRAFT }).rule).toBe('answer_from_catalog')
  })

  it('a draft with nothing to say in private is treated as no draft', () => {
    expect(answerDm({ ...DRAFT, evidence: ['Tour name: X'] }, 'Sam')).toBeNull()
    expect(plan('Are they guided?', 'question', { draft: { ...DRAFT, evidence: [] } }).rule).toBe('question_generic')
  })
})

describe('"included / not included" lines with a number in them stay out of public replies', () => {
  // The reviewer's reproduction: two charges that sit in the catalog as "not included" lines.
  const GRATUITIES = 'Not included: Gratuities approx 15 a day'
  const SINGLE_ROOM = 'Not included: Single room 950 extra'

  it('knows which lines are private-message only', () => {
    expect(privateOnlyLine(GRATUITIES)).toBe(true)
    expect(privateOnlyLine(SINGLE_ROOM)).toBe(true)
    expect(privateOnlyLine('Included: 13 meals')).toBe(true)
    expect(privateOnlyLine('Included: １３ meals')).toBe(true)
    expect(privateOnlyLine('Included: English-speaking tour guide')).toBe(false)
    // Lengths and dates are not charges; they stay public.
    expect(privateOnlyLine('Duration: 10 Days')).toBe(false)
    expect(privateOnlyLine('Departure date: 25 March 2027')).toBe(false)
  })

  it('when every picked line is such a line: nothing of it is said in public, the private message carries it', () => {
    const draft: CatalogDraft = {
      reply: 'Hi Sam, thanks for asking. Not included: Gratuities approx 15 a day; Single room 950 extra.',
      tourName: DRAFT.tourName,
      evidence: [GRATUITIES, SINGLE_ROOM],
    }
    const result = plan('What is not covered?', 'question', { draft })
    expect(result).toMatchObject({
      rule: 'answer_from_catalog',
      publicAfterDm: SENT_LINE,
      publicNoDm: NO_DM,
      needsHumanAfterDm: false,
      needsHumanNoDm: true,
      publicIsCatalogDraft: false,
    })
    for (const text of [result.publicAfterDm, result.publicNoDm]) {
      expect(text).not.toMatch(/Gratuit|950|15|Single room|extra/i)
    }
    expect(result.dm).toContain('Not included: Gratuities approx 15 a day; Single room 950 extra.')
  })

  it('when some picked lines are such lines: the public reply keeps only the others', () => {
    const draft: CatalogDraft = {
      reply: 'Hi Sam, thanks for asking. Tour length: 10 Days. Included in this tour: English-speaking tour guide; 13 meals. Not included: Single room 950 extra; Travel insurance.',
      tourName: DRAFT.tourName,
      evidence: ['Duration: 10 Days', 'Included: English-speaking tour guide', 'Included: 13 meals', SINGLE_ROOM, 'Not included: Travel insurance'],
    }
    const result = plan('What is included?', 'question', { draft })
    const publicText = 'Hi Sam, thanks for asking. Tour length: 10 Days. Included in this tour: English-speaking tour guide. Not included: Travel insurance.'
    expect(result).toMatchObject({
      rule: 'answer_from_catalog', publicAfterDm: publicText, publicNoDm: publicText, publicIsCatalogDraft: true,
      needsHumanAfterDm: false,
      // Without the private message the answer is incomplete.
      needsHumanNoDm: true,
    })
    expect(result.dm).toContain('Included in this tour: English-speaking tour guide; 13 meals.')
    expect(result.dm).toContain('Not included: Single room 950 extra; Travel insurance.')
  })

  it('a draft that still reads as money talk is not posted at all', () => {
    const draft: CatalogDraft = { reply: 'Thanks for asking. Highlights include: a free of charge upgrade.', tourName: DRAFT.tourName, evidence: ['Highlight: a free of charge upgrade'] }
    const result = plan('Any upgrades?', 'question', { draft })
    expect(result.publicAfterDm).toBe(SENT_LINE)
    expect(result.publicNoDm).toBe(NO_DM)
  })
})

describe('a "highlight" line with a number in it stays out of public replies', () => {
  // The reviewer's reproduction: two prices that sit in the catalog as highlights.
  const TWIN_SHARE = 'Highlight: Only 2,999 twin share this spring'
  const EARLY_BIRD = 'Highlight: 早鸟特惠￥2999'
  // A number the money detector has no word for: only this rule keeps it out of public.
  const BARE_NUMBER = 'Highlight: Only 2,999 this spring'
  const PRICE_IN_PUBLIC = /2,999|2999|twin share|早鸟|特惠|[￥¥]/

  const draftOf = (evidence: string[]): CatalogDraft => ({
    reply: composeReply(evidence, 'Sam'),
    tourName: DRAFT.tourName,
    evidence,
  })

  it('a highlight with a digit is private-message only, in any width; one without stays public', () => {
    expect(privateOnlyLine(TWIN_SHARE)).toBe(true)
    expect(privateOnlyLine(EARLY_BIRD)).toBe(true)
    expect(privateOnlyLine(BARE_NUMBER)).toBe(true)
    expect(privateOnlyLine('Highlight: 3 nights by the lake')).toBe(true)
    expect(privateOnlyLine('Highlight: ３ nights by the lake')).toBe(true)
    expect(privateOnlyLine('Highlight: Old town walk and a lake boat ride')).toBe(false)
    // The rule is about the line's own label, not the word appearing somewhere in it.
    expect(privateOnlyLine('Duration: 10 Days, Highlight: none')).toBe(false)
  })

  it('"Only 2,999 twin share this spring" and "早鸟特惠￥2999" never appear in a public reply', () => {
    for (const evidence of [
      [TWIN_SHARE],
      [EARLY_BIRD],
      [TWIN_SHARE, EARLY_BIRD],
      ['Duration: 10 Days', TWIN_SHARE, 'Included: English-speaking tour guide', EARLY_BIRD],
    ]) {
      const result = plan('What makes this trip special?', 'question', { draft: draftOf(evidence) })
      expect(result.rule).toBe('answer_from_catalog')
      for (const text of [result.publicAfterDm, result.publicNoDm, intendedPublicText(result)]) {
        expect(text).not.toBeNull()
        expect(text).not.toMatch(PRICE_IN_PUBLIC)
      }
    }
  })

  it('a picked highlight with a number goes to the private message; the public reply keeps the other lines', () => {
    const result = plan('What makes this trip special?', 'question', {
      draft: draftOf(['Duration: 10 Days', BARE_NUMBER, 'Highlight: Old town walk and a lake boat ride']),
    })
    const publicText = 'Hi Sam, thanks for asking. Tour length: 10 Days. Highlights include: Old town walk and a lake boat ride.'
    expect(result).toMatchObject({
      rule: 'answer_from_catalog', publicAfterDm: publicText, publicNoDm: publicText, publicIsCatalogDraft: true,
      needsHumanAfterDm: false,
      // Without the private message the answer is incomplete.
      needsHumanNoDm: true,
    })
    expect(result.dm).toContain('Highlights include: Only 2,999 this spring; Old town walk and a lake boat ride.')
  })

  it('when the only picked line is such a highlight, the public reply only points to the private message', () => {
    const result = plan('What makes this trip special?', 'question', { draft: draftOf([BARE_NUMBER]) })
    expect(result).toMatchObject({
      rule: 'answer_from_catalog', publicAfterDm: SENT_LINE, publicNoDm: NO_DM, publicIsCatalogDraft: false,
      needsHumanAfterDm: false, needsHumanNoDm: true,
    })
    expect(result.dm).toContain('Highlights include: Only 2,999 this spring.')
  })

  it('lengths and dates are still said in public', () => {
    const evidence = ['Duration: 10 Days', 'Departure date: 25 March 2027']
    const result = plan('How long is it and when does it leave?', 'question', { draft: draftOf(evidence) })
    const publicText = 'Hi Sam, thanks for asking. Tour length: 10 Days. Departure dates: 25 March 2027.'
    expect(result).toMatchObject({ publicAfterDm: publicText, publicNoDm: publicText, needsHumanNoDm: false })
  })
})

describe('a reply under another comment', () => {
  const nested = (message: string, category: CommentCategory, over: Partial<PlanInput> = {}) =>
    plan(message, category, { isReply: true, ...over })

  it('never gets a private message, whatever it says', () => {
    const cases: Array<[string, CommentCategory, Partial<PlanInput>]> = [
      ['How much is this tour?', 'question', { tour: tour() }],
      ['How much is this tour?', 'question', {}],
      ['Are they guided?', 'question', { draft: DRAFT }],
      ['Is it suitable for slow walkers?', 'question', {}],
      ['Thank you so much!', 'praise', {}],
      ['@Alex look at this', 'other', {}],
      ['😍', 'other', {}],
    ]
    for (const [message, category, over] of cases) expect(nested(message, category, over).dm).toBeNull()
  })

  it('a question the catalog answers gets the public answer', () => {
    expect(nested('Are they guided?', 'question', { draft: DRAFT })).toMatchObject({
      rule: 'answer_from_catalog', dm: null, publicNoDm: DRAFT.reply, needsHumanNoDm: false, publicIsCatalogDraft: true,
    })
  })

  it('a question it cannot answer in public gets "please send us a message" and still needs a person', () => {
    for (const result of [
      nested('Is it suitable for slow walkers?', 'question'),
      nested('How much is this tour?', 'question', { tour: tour() }),
      nested('How much is this tour?', 'praise', { tour: tour() }),
    ]) {
      expect(result).toMatchObject({ dm: null, publicNoDm: NO_DM, needsHumanNoDm: true, tourName: null })
      expect(intendedPublicText(result)).toBe(NO_DM)
      expect(result.publicNoDm).not.toMatch(/\d/)
    }
    expect(nested('How much is this tour?', 'question', { tour: tour() }).rule).toBe('price_generic')
    expect(nested('Is it suitable for slow walkers?', 'question').rule).toBe('question_generic')
  })

  it('a catalog answer whose lines are all private-message only is not delivered, so it needs a person', () => {
    const draft: CatalogDraft = { reply: 'x', tourName: DRAFT.tourName, evidence: ['Included: 13 meals'] }
    expect(nested('How many meals?', 'question', { draft })).toMatchObject({ dm: null, publicNoDm: NO_DM, needsHumanNoDm: true })
  })

  it('anything that is not a question gets no action at all: no thanks for the thanks', () => {
    for (const [message, category] of [['Thank you so much!', 'praise'], ['Lovely trip', 'praise'], ['@Alex look', 'other'], ['😍', 'other']] as const) {
      const result = nested(message, category)
      expect(result).toMatchObject({ rule: 'no_action', dm: null, publicAfterDm: null, publicNoDm: null, needsHumanAfterDm: false, needsHumanNoDm: false })
      expect(isEmptyPlan(result)).toBe(true)
    }
  })

  it('a refund or complaint under another comment is still handed off', () => {
    expect(nested('I want a refund', 'question').rule).toBe('handoff')
    expect(nested('This is a scam', 'other').rule).toBe('handoff')
  })

  it('the same comments at top level behave as before', () => {
    expect(plan('Thank you so much!', 'praise')).toMatchObject({ rule: 'keep_public', dm: GENERIC_DM, publicAfterDm: 'thanks-template' })
    expect(plan('😍', 'other')).toMatchObject({ rule: 'dm_only', dm: GENERIC_DM })
  })
})

describe('praise and everything else', () => {
  it('praise keeps the thank-you it always got and gets the generic private message', () => {
    const result = plan('What a wonderful day out', 'praise')
    expect(result).toMatchObject({ rule: 'keep_public', dm: GENERIC_DM, publicAfterDm: 'thanks-template', publicNoDm: 'thanks-template', needsHumanAfterDm: false })
  })

  it('tagging a friend or an emoji gets a private message and no public reply', () => {
    for (const message of ['@Alex look at this', '😍😍', 'wow']) {
      expect(plan(message, 'other')).toMatchObject({ rule: 'dm_only', dm: GENERIC_DM, publicAfterDm: null, publicNoDm: null, needsHumanAfterDm: false, needsHumanNoDm: false })
    }
  })
})

describe('the client switches', () => {
  it('no private messages: the plan has none and uses the no-message wording', () => {
    const result = plan('How much is it?', 'question', { tour: tour(), allowDm: false })
    expect(result.dm).toBeNull()
    expect(intendedPublicText(result)).toBe(NO_DM)
    expect(result.needsHumanNoDm).toBe(true)
  })

  it('no public replies to questions: the answer goes by private message only, and is unanswered if that fails', () => {
    const result = plan('Are they guided?', 'question', { draft: DRAFT, allowPublicQuestion: false })
    expect(result).toMatchObject({ publicAfterDm: null, publicNoDm: null, needsHumanAfterDm: false, needsHumanNoDm: true })
    expect(result.dm).toContain('English-speaking tour guide')
  })

  it('no public replies to praise leaves the question switch alone, and the other way round', () => {
    expect(plan('Lovely trip', 'praise', { allowPublicPraise: false })).toMatchObject({ publicAfterDm: null, dm: GENERIC_DM })
    expect(plan('Lovely trip', 'praise', { allowPublicQuestion: false }).publicAfterDm).toBe('thanks-template')
    expect(plan('Are they guided?', 'question', { draft: DRAFT, allowPublicPraise: false }).publicAfterDm).toBe(DRAFT.reply)
  })

  it('everything switched off leaves nothing to send', () => {
    expect(isEmptyPlan(plan('wow', 'other', { allowDm: false }))).toBe(true)
    expect(isEmptyPlan(plan('wow', 'other'))).toBe(false)
  })
})

describe('wording', () => {
  it('the customer-facing strings, word for word', () => {
    expect(genericDm('Sam', true)).toBe(GENERIC_DM)
    expect(genericDm(null, true)).toBe('Hi, thanks for your comment on our page. If you would like tour details, dates or prices, just reply here and tell us which tour you are interested in.')
    expect(genericDm(null, false)).toBe('Hi, thanks for your comment on our page. If you would like more details or prices, just reply here and tell us what you are interested in.')
    expect(sentPrivateMessageLine('Sam', true)).toBe(SENT_LINE)
    expect(sentPrivateMessageLine(null, true)).toBe('Thanks for asking — we have sent you a private message with the details.')
    expect(sentPrivateMessageLine('Sam', false)).toBe(SENT_PLAIN)
    expect(sentPrivateMessageLine(null, false)).toBe('Thanks for asking — we have sent you a private message.')
    expect(pleaseMessageUsLine('Sam')).toBe(NO_DM)
    expect(pleaseMessageUsLine(null)).toBe('Thanks for asking. Please send us a message and we will be glad to help.')
  })

  it('"with the details" is said only after a private message that carries an answer', () => {
    expect(plan('How much is this tour?', 'question', { tour: tour() }).publicAfterDm).toBe(SENT_LINE)
    expect(plan('How much is this tour?', 'question').publicAfterDm).toBe(SENT_PLAIN)
    expect(plan('Is it suitable for slow walkers?', 'question').publicAfterDm).toBe(SENT_PLAIN)
    // A catalog answer is its own public reply; it does not point to the private message at all.
    expect(plan('Are they guided?', 'question', { draft: DRAFT }).publicAfterDm).toBe(DRAFT.reply)
  })

  it('a client without a tour catalog is never told about tours', () => {
    const result = plan('wow', 'other', { hasTourCatalog: false })
    expect(result.dm).not.toMatch(/tour/i)
  })

  it('our own strings carry no link, no emoji, no number and no promise that someone will be in touch', () => {
    const ours = [
      genericDm('Sam', true), genericDm(null, false),
      sentPrivateMessageLine('Sam', true), sentPrivateMessageLine('Sam', false), pleaseMessageUsLine('Sam'),
      composePriceDm(tour({ displayPriceText: 'x', singleSupplement: 'y', name: 'z' }), 'Sam'),
    ]
    for (const text of ours) {
      expect(text).not.toMatch(/https?:|www\.|@/)
      expect(text).not.toMatch(/\p{Extended_Pictographic}/u)
      expect(text).not.toMatch(/\d/)
      expect(text).not.toMatch(/in touch|contact you|get back to you|shortly|soon|within/i)
    }
  })

  it('the public lines we wrote are not themselves money talk under the wider detector', () => {
    for (const text of [sentPrivateMessageLine('Sam', true), sentPrivateMessageLine(null, false), pleaseMessageUsLine('Sam'), pleaseMessageUsLine(null)]) {
      expect(talksMoney(text)).toBe(false)
    }
  })

  it('only a plausible first name is ever used', () => {
    for (const bad of ['Sam http://x.test', 'S4m', 'FACTS:', 'a'.repeat(40), '']) {
      const result = plan('wow', 'other', { ctx: { ...CTX, authorFirstName: bad } })
      expect(result.dm).toBe(genericDm(null, true))
    }
  })
})

describe('row flags', () => {
  it('a live answer is marked auto_answer and names its tour', () => {
    expect(autoAnswerFlags(['not_greeting_or_faq'], 'live', { tourName: 'Harbour Loop', publicIsCatalogDraft: true }))
      .toEqual(['not_greeting_or_faq', 'tour:Harbour Loop', 'auto_answer'])
  })

  it('a dry run is marked auto_answer_dry_run; a stored catalog draft keeps the draft flags a person sends from', () => {
    expect(autoAnswerFlags(['not_greeting_or_faq'], 'dry_run', { tourName: 'Harbour Loop', publicIsCatalogDraft: true }))
      .toEqual(['not_greeting_or_faq', 'tour_draft', 'tour:Harbour Loop', 'auto_answer_dry_run'])
    expect(autoAnswerFlags([], 'dry_run', { tourName: null, publicIsCatalogDraft: false })).toEqual(['auto_answer_dry_run'])
  })

  it('replanning replaces the old markers instead of stacking them', () => {
    const carried = ['not_greeting_or_faq', 'tour_draft', 'tour:Old Tour', 'auto_answer_dry_run', 'dm_cap_reached', 'dm_cap_unknown']
    expect(autoAnswerFlags(carried, 'live', { tourName: null, publicIsCatalogDraft: false })).toEqual(['not_greeting_or_faq', 'auto_answer'])
  })

  it('carries the reason a private message was held back', () => {
    expect(autoAnswerFlags([], 'live', { tourName: null, publicIsCatalogDraft: false }, ['dm_cap_reached']))
      .toEqual(['dm_cap_reached', 'auto_answer'])
  })
})
