/**
 * Auto-answer decision, as a pure function: which rule applies, and exactly
 * what the customer would read. No database, no network, no model.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PublishedTourFact } from '@/lib/tour-catalog/publish-contract'
import type { CommentCategory } from '../comment-classifier'
import { routeComment } from '../comment-routing'
import { talksMoney } from '../comment-tour-draft'
import {
  answerDm,
  autoAnswerFlags,
  composePriceDm,
  effectiveAutoAnswerMode,
  genericDm,
  handoffReason,
  intendedPublicText,
  isAutoAnswerMode,
  parseAutoAnswerMode,
  planAutoAnswer,
  pleaseMessageUsLine,
  priceDmFor,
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

/** A plan for one comment, routed by the real keyword router. */
function plan(message: string, category: CommentCategory, over: Partial<PlanInput> = {}) {
  const intent = routeComment({ category, comment_text: message }).intent
  return planAutoAnswer({
    decision: { category, confidence: 0.9, publicReply: category === 'praise' ? 'thanks-template' : null, needsHuman: category !== 'praise' },
    intent,
    ctx: CTX,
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
/** After a private message that carries the answer (a price). */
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
})

describe('never answered by the machine', () => {
  // English and CJK wording straight from comment-routing.ts.
  const HUMAN_ONLY: Array<[string, CommentCategory, string]> = [
    ['I want a refund', 'question', 'refund'],
    ['Can I get my money back?', 'question', 'refund'],
    ['I need to cancel my booking', 'other', 'refund'],
    ['我要退款', 'question', 'refund'],
    ['可以退团吗', 'question', 'refund'],
    ['取消订单', 'other', 'refund'],
    ['Can I change my booking to April?', 'question', 'booking_change'],
    ['I need to reschedule', 'question', 'booking_change'],
    ['可以改期吗', 'question', 'booking_change'],
    ['想换团', 'other', 'booking_change'],
    ['This is a scam', 'other', 'complaint'],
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
  ]

  it.each(HUMAN_ONLY)('%j (%s) is handed off as %s', (message, category, reason) => {
    const result = plan(message, category, { tour: tour(), draft: DRAFT })
    expect(result).toMatchObject({ rule: 'handoff', handoff: reason, dm: null, publicAfterDm: null, publicNoDm: null })
    expect(intendedPublicText(result)).toBeNull()
  })

  it('the classifier calling it a complaint is enough on its own, whatever intent the caller passes', () => {
    // The router already maps this category to the complaint intent; this is the
    // second lock for a caller that worked the intent out some other way.
    for (const intent of ['greeting', 'praise', 'faq_visa', 'price', 'unknown'] as const) {
      expect(handoffReason('complaint', 0.9, intent)).toBe('complaint')
      const result = planAutoAnswer({
        decision: { category: 'complaint', confidence: 0.9, publicReply: 'sorry-template', needsHuman: true },
        intent, ctx: CTX, hasTourCatalog: true, tour: tour(), draft: DRAFT,
        allowDm: true, allowPublicPraise: true, allowPublicQuestion: true,
      })
      expect(result).toMatchObject({ rule: 'handoff', dm: null, publicAfterDm: null, publicNoDm: null })
    }
  })

  it('spam and an unsure classifier are handed off too', () => {
    expect(handoffReason('spam', 0.9, 'unknown')).toBe('spam')
    expect(handoffReason('other', 0, 'unknown')).toBe('classifier_unsure')
    expect(handoffReason('other', Number.NaN, 'greeting')).toBe('classifier_unsure')
    expect(handoffReason(null, 0.9, 'unknown')).toBe('classifier_unsure')
    expect(handoffReason('other', 0.6, 'unknown')).toBeNull()
    expect(handoffReason('question', 0, 'unknown')).toBeNull()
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
    ['a departure is priced differently from the tour', { tour: tour({ departures: [{ departOn: '2027-04-10', displayDate: '10 April 2027', status: 'open' as const, priceTextOverride: 'NZD $2,300 per person' }] }) }],
    ['the published price carries a link', { tour: tour({ displayPriceText: 'see www.example.test' }) }],
  ])('falls back to the generic message when %s', (_why, over) => {
    const result = plan('How much is it?', 'question', over)
    // The generic message carries no answer, so the public line does not say "with the details".
    expect(result).toMatchObject({
      rule: 'price_generic', dm: GENERIC_DM, publicAfterDm: SENT_PLAIN, publicNoDm: NO_DM,
      needsHumanAfterDm: true, needsHumanNoDm: true,
    })
    expect(result.dm).not.toMatch(/\d/)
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
    expect(ungroundedDigits('Price: NZD $２，０００.', tour())).toEqual([])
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
    expect(intendedPublicText(result)).toBe(result.publicNoDm)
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

  it('our own strings carry no link, no emoji, no digit and no promise that someone will be in touch', () => {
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
    const carried = ['not_greeting_or_faq', 'tour_draft', 'tour:Old Tour', 'auto_answer_dry_run']
    expect(autoAnswerFlags(carried, 'live', { tourName: null, publicIsCatalogDraft: false })).toEqual(['not_greeting_or_faq', 'auto_answer'])
  })
})
