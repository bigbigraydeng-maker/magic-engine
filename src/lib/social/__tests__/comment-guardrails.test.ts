/**
 * Guardrail tests — the red-line enforcement layer.
 *
 * Adversarial by design. Includes the escape strings a red-team pass found
 * against the first (form-based) filter — currency-first, spelled-out numbers,
 * numeric dates, minutes, "percent", past-tense "included", full-width chars.
 * If someone weakens the filter, one of these fails.
 */

import { describe, it, expect } from 'vitest'
import {
  detectUnverifiableClaims,
  isSafeToAutoSend,
  isPraiseReplySafe,
  presumesUnstatedTrip,
  tellsOwnTrip,
  safePraiseReply,
  safeQuestionPublicReplyNoDm,
  safeQuestionPublicReplyWithDm,
  safeQuestionPrivateReply,
  safeComplaintPublicReplyNoDm,
  safeComplaintPublicReplyWithDm,
  safeComplaintPrivateReply,
  ReplyContext,
} from '../comment-guardrails'

const CTX: ReplyContext = {
  clientName: 'CTS Tours',
  siteUrl: 'https://ctstours.co.nz',
  authorFirstName: 'Annette',
}

describe('detectUnverifiableClaims — obvious claims', () => {
  it('flags a dollar price', () => {
    expect(detectUnverifiableClaims('Our tour is only $1,299!')).toContain('price')
  })
  it('flags a duration claim', () => {
    expect(detectUnverifiableClaims('This is a 5 day tour')).toContain('duration')
  })
  it('flags an itinerary/includes claim', () => {
    expect(detectUnverifiableClaims('The package includes the Yangtze cruise')).toContain('itinerary_claim')
  })
  it('flags a percentage discount', () => {
    expect(detectUnverifiableClaims('Get 20% off this week')).toContain('discount')
  })
})

describe('detectUnverifiableClaims — red-team escape strings are now caught', () => {
  const escapes: Array<[string, string, string]> = [
    ['currency-first AUD', 'AUD 900 per person', 'price'],
    ['currency-first NZD', 'just NZD 500', 'price'],
    ['spelled-out dollars', 'only nine hundred dollars for the trip', 'price'],
    ['full-width price', '＄９００ total', 'price'],
    ['spelled-out duration', 'a lovely five day trip', 'duration'],
    ['week-long', 'a week-long adventure', 'duration'],
    ['minutes dimension', 'the show runs for 90 minutes', 'duration'],
    ['hrs abbrev', 'about 48 hrs on the road', 'duration'],
    ['numeric date', 'we go on 08/06/2026', 'date'],
    ['iso date', 'departs 2026-06-08', 'date'],
    ['relative date', 'leaving next weekend', 'date'],
    ['percent word', 'twenty percent off', 'discount'],
    ['half price', 'half price this month', 'discount'],
    ['past-tense included', 'the tour included the cable car', 'itinerary_claim'],
    ['we arrange', 'we arrange a private guide', 'itinerary_claim'],
    ['guarantee', 'we guarantee the lowest price', 'itinerary_claim'],
    ['airport pickup', 'we do airport pickup for you', 'itinerary_claim'],
  ]
  for (const [name, text, flag] of escapes) {
    it(`catches: ${name}`, () => {
      expect(detectUnverifiableClaims(text)).toContain(flag)
    })
  }
})

describe('isPraiseReplySafe — any digit / link / handle blocks an LLM praise reply', () => {
  it('rejects a spelled-out price the regex might miss, via a different lens', () => {
    // even if a claim escaped the regex, a praise reply with a link is blocked
    expect(isPraiseReplySafe('Thanks! Book at ctstours.co.nz')).toBe(false)
  })
  it('rejects any digit', () => {
    expect(isPraiseReplySafe('Thanks, see you in 2026!')).toBe(false)
  })
  it('rejects an @ handle', () => {
    expect(isPraiseReplySafe('Thanks! DM @ctstours')).toBe(false)
  })
  it('accepts a genuine claim-free thank-you', () => {
    expect(isPraiseReplySafe('Thank you so much, so glad you enjoyed it! 🙏')).toBe(true)
  })
})

describe('genuine claim-free praise passes', () => {
  it('passes a plain thank-you', () => {
    expect(isSafeToAutoSend('Thank you so much, so glad you enjoyed it! 🙏')).toBe(true)
  })
})

describe('safe templates are themselves claim-free (all variants)', () => {
  it('praise variants all pass + rotate', () => {
    const a = safePraiseReply(CTX, 0)
    const b = safePraiseReply(CTX, 1)
    expect(isSafeToAutoSend(a)).toBe(true)
    expect(isSafeToAutoSend(b)).toBe(true)
    expect(a).not.toEqual(b) // rotation avoids a botted-looking feed
  })
  it('question templates pass (no-DM + with-DM + private)', () => {
    expect(isSafeToAutoSend(safeQuestionPublicReplyNoDm(CTX))).toBe(true)
    expect(isSafeToAutoSend(safeQuestionPublicReplyWithDm(CTX))).toBe(true)
    expect(isSafeToAutoSend(safeQuestionPrivateReply(CTX))).toBe(true)
  })
  it('complaint templates pass (no-DM + with-DM + private)', () => {
    expect(isSafeToAutoSend(safeComplaintPublicReplyNoDm(CTX))).toBe(true)
    expect(isSafeToAutoSend(safeComplaintPublicReplyWithDm(CTX))).toBe(true)
    expect(isSafeToAutoSend(safeComplaintPrivateReply(CTX))).toBe(true)
  })
  it('no-DM variants do NOT claim a message was sent', () => {
    expect(safeQuestionPublicReplyNoDm(CTX).toLowerCase()).not.toContain('sent you a message')
    expect(safeComplaintPublicReplyNoDm(CTX).toLowerCase()).not.toContain('private message')
  })
})

describe('presumesUnstatedTrip — a thank-you must not invent a trip the commenter never mentioned', () => {
  const PRESUMING = [
    "That's wonderful to hear! We're so glad you had such a great experience with us. 🙏",
    'So glad you enjoyed your trip!',
    'Thank you for travelling with us.',
    'Lovely to hear you travelled to Shanghai, thank you!',
    'We loved having you join us, thank you.',
    'Thank you — what a lovely memory of your holiday.',
    'So glad you loved it, thank you! 🙏',
    'So happy you enjoyed it!',
    'So happy you loved China!',
    'Thank you for choosing us, Ann!',
    'We hope to welcome you back again soon!',
    'So glad you’ve had such a great time',
    'So glad it was a trip to remember',
    'Hope it brings back lovely memories',
  ]
  const BARE_COMPLIMENTS = [
    'This is best',
    'Looks great',
    'I love this',
    'I loved this',
    'We loved these photos!',
    'We were just talking about going',
    'Looks like a great trip',
    // Wishing, planning, or someone else's trip is not the writer's own past trip.
    'I would love to do this tour one day',
    'I wish we had a trip like this',
    'My friend went on this and loved it',
    'My friend did this tour',
    "Can't wait for our trip in May",
    'We did not know about this',
    // First-person wording that is not a trip taken.
    "We've been following your page for years, beautiful photos",
    'We booked this tour for May!',
    'My tour starts next month, so excited',
    'We have been talking about this all week',
    'I took a screenshot of this tour',
  ]
  const OWN_TRIPS = [
    'We did this tour last year and loved every minute',
    'Best holiday I ever had',
    'I went in March, fantastic',
    'Our guide Lily was amazing',
    'We travelled with you last year',
    'Loved our trip',
    "We've been twice",
    'I had a lovely holiday',
  ]

  it.each(PRESUMING)('%j presumes a trip under any comment that tells of none', (reply) => {
    for (const comment of BARE_COMPLIMENTS) expect(presumesUnstatedTrip(reply, comment)).toBe(true)
    // With no comment text to go by, the wording alone decides.
    expect(presumesUnstatedTrip(reply)).toBe(true)
  })

  it.each(PRESUMING)('%j is fine when the commenter tells of their own trip', (reply) => {
    for (const comment of OWN_TRIPS) expect(presumesUnstatedTrip(reply, comment)).toBe(false)
  })

  it('tellsOwnTrip reads the comment the same way on its own', () => {
    for (const comment of OWN_TRIPS) expect(tellsOwnTrip(comment)).toBe(true)
    for (const comment of BARE_COMPLIMENTS) expect(tellsOwnTrip(comment)).toBe(false)
    expect(tellsOwnTrip('')).toBe(false)
  })

  it.each([
    'Thank you so much — that genuinely means a lot to our team. 🙏',
    'Thank you so much, that is very kind!',
    'So glad you like it!',
    'Thanks for the kind words!',
    'Thank you, as with usual posts we will pass this on.',
    '谢谢您的鼓励，我们会继续努力。',
  ])('a plain thank-you %j presumes nothing', (reply) => {
    expect(presumesUnstatedTrip(reply, 'This is best')).toBe(false)
    expect(presumesUnstatedTrip(reply)).toBe(false)
  })

  it('the fixed praise templates presume nothing', () => {
    for (let seed = 0; seed < 3; seed++) expect(presumesUnstatedTrip(safePraiseReply(CTX, seed), 'This is best')).toBe(false)
  })

  it('covers a Chinese thank-you the same way', () => {
    const reply = '谢谢您！很高兴您的旅程这么愉快。'
    expect(presumesUnstatedTrip(reply, '太棒了')).toBe(true)
    expect(presumesUnstatedTrip(reply, '我想去')).toBe(true)
    expect(presumesUnstatedTrip(reply, '我们去年参加过，非常好')).toBe(false)
  })
})

describe('praise templates read as sentences when the commenter has no name on record', () => {
  it('every variant starts with a capital letter, with and without a name', () => {
    const noName: ReplyContext = { ...CTX, authorFirstName: undefined }
    for (let seed = 0; seed < 3; seed++) {
      expect(safePraiseReply(noName, seed)).toMatch(/^[A-Z]/)
      expect(safePraiseReply(CTX, seed)).toMatch(/^[A-Z]/)
    }
    expect(safePraiseReply(noName, 0)).toBe('Thank you so much — that genuinely means a lot to our team. 🙏')
  })
})
