/**
 * Decision-engine tests — decideByCategory maps an LLM classification to a
 * guardrailed reply. Pure function, no network. Proves the LLM is never
 * trusted to answer a factual question, that a claim-laden or low-confidence
 * praise draft is replaced by a safe template, and that DM-first public
 * variants exist.
 */

import { describe, it, expect } from 'vitest'
import { decideByCategory, PRAISE_CONFIDENCE_THRESHOLD } from '../comment-classifier'
import { isSafeToAutoSend, safePraiseReply, ReplyContext } from '../comment-guardrails'

const CTX: ReplyContext = {
  clientName: 'CTS Tours',
  siteUrl: 'https://ctstours.co.nz',
  authorFirstName: 'Dave',
}

describe('decideByCategory — praise', () => {
  it('uses the LLM draft when confident and claim-free', () => {
    const d = decideByCategory(
      { category: 'praise', confidence: 0.95, purchase_intent: false, praise_reply: 'So glad you loved it, thank you! 🙏' },
      CTX,
      0,
      'We did this tour last year and loved it',
    )
    expect(d.replySource).toBe('llm')
    expect(d.publicReply).toContain('thank you')
    expect(d.needsHuman).toBe(false)
    expect(d.privateReply).toBeNull()
  })

  it('falls back to a safe template when the LLM draft smuggles a price', () => {
    const d = decideByCategory(
      { category: 'praise', confidence: 0.95, purchase_intent: false, praise_reply: 'Thanks! Our tour is $999 with flights included' },
      CTX,
    )
    expect(d.replySource).toBe('fallback')
    expect(isSafeToAutoSend(d.publicReply!)).toBe(true)
  })

  it('falls back when the draft has any digit (spelled-out escapes still blocked by whitelist)', () => {
    const d = decideByCategory(
      { category: 'praise', confidence: 0.95, purchase_intent: false, praise_reply: 'Thanks, see you in 2026!' },
      CTX,
    )
    expect(d.replySource).toBe('fallback')
  })

  it('falls back when confidence is below threshold even if the draft is clean', () => {
    const d = decideByCategory(
      { category: 'praise', confidence: PRAISE_CONFIDENCE_THRESHOLD - 0.01, purchase_intent: false, praise_reply: 'Thank you! 🙏' },
      CTX,
    )
    expect(d.replySource).toBe('fallback')
  })

  it('purchase intent in praise: no automatic DM, thank-you kept, handed to a person', () => {
    const withIntent = decideByCategory(
      { category: 'praise', confidence: 0.95, purchase_intent: true, praise_reply: 'Thank you! 🙏' },
      CTX,
    )
    expect(withIntent.privateReply).toBeNull()
    expect(withIntent.needsHuman).toBe(true)
    expect(withIntent.publicReply).toBeTruthy()
    const noIntent = decideByCategory(
      { category: 'praise', confidence: 0.95, purchase_intent: false, praise_reply: 'Thank you! 🙏' },
      CTX,
    )
    expect(noIntent.privateReply).toBeNull()
    expect(noIntent.needsHuman).toBe(false)
  })
})

describe('decideByCategory — a praise draft that presumes a trip the comment never mentions', () => {
  const draft = "That's wonderful to hear! We're so glad you had such a great experience with us. 🙏"
  const llm = { category: 'praise' as const, confidence: 0.95, purchase_intent: false, praise_reply: draft }

  it('falls back to a fixed thank-you for a bare compliment on the post', () => {
    const d = decideByCategory(llm, CTX, 0, 'This is best')
    expect(d.replySource).toBe('fallback')
    expect(d.publicReply).toBe(safePraiseReply(CTX, 0))
    expect(d.publicReply).not.toMatch(/experience|with us|your trip/i)
    expect(d.category).toBe('praise')
  })

  it('falls back when no comment text is given at all', () => {
    expect(decideByCategory(llm, CTX).replySource).toBe('fallback')
  })

  it.each(['I would love to do this tour one day', 'My friend went on this and loved it', 'I loved this'])(
    'falls back when the comment (%j) is not the writer\'s own past trip',
    (comment) => {
      expect(decideByCategory(llm, CTX, 0, comment).replySource).toBe('fallback')
    },
  )

  it('a plain thank-you draft is still used for a bare compliment', () => {
    const d = decideByCategory({ ...llm, praise_reply: 'Thank you so much, that is very kind! 🙏' }, CTX, 0, 'This is best')
    expect(d.replySource).toBe('llm')
  })

  it('is kept when the commenter tells of their own trip', () => {
    const d = decideByCategory(llm, CTX, 0, 'We did this tour last spring and loved it')
    expect(d.replySource).toBe('llm')
    expect(d.publicReply).toBe(draft)
  })
})

describe('decideByCategory — question never gets an LLM answer', () => {
  it('routes to safe no-DM + with-DM public variants + human, ignoring any leaked praise_reply', () => {
    const d = decideByCategory(
      { category: 'question', confidence: 0.95, purchase_intent: true, praise_reply: 'It costs $1299 for 5 days' },
      CTX,
    )
    expect(d.needsHuman).toBe(true)
    expect(d.replySource).toBe('fallback')
    expect(isSafeToAutoSend(d.publicReply!)).toBe(true)
    expect(isSafeToAutoSend(d.publicReplyAfterDm!)).toBe(true)
    expect(isSafeToAutoSend(d.privateReply!)).toBe(true)
    expect(d.publicReply).not.toContain('1299')
    expect(d.publicReplyAfterDm).not.toContain('1299')
    // no-DM variant must not falsely claim a DM was sent
    expect(d.publicReply!.toLowerCase()).not.toContain('sent you a message')
  })
})

describe('decideByCategory — complaint / spam / other', () => {
  it('complaint → empathetic no-DM + with-DM variants + human', () => {
    const d = decideByCategory(
      { category: 'complaint', confidence: 0.7, purchase_intent: false, praise_reply: null },
      CTX,
    )
    expect(d.needsHuman).toBe(true)
    expect(d.shouldHide).toBe(false)
    expect(isSafeToAutoSend(d.publicReply!)).toBe(true)
    expect(isSafeToAutoSend(d.publicReplyAfterDm!)).toBe(true)
  })

  it('spam → hide, no reply', () => {
    const d = decideByCategory(
      { category: 'spam', confidence: 0.9, purchase_intent: false, praise_reply: null },
      CTX,
    )
    expect(d.shouldHide).toBe(true)
    expect(d.publicReply).toBeNull()
    expect(d.privateReply).toBeNull()
  })

  it('other → no auto reply, route to human', () => {
    const d = decideByCategory(
      { category: 'other', confidence: 0.4, purchase_intent: false, praise_reply: null },
      CTX,
    )
    expect(d.needsHuman).toBe(true)
    expect(d.publicReply).toBeNull()
  })
})

describe('decideByCategory — the writer\'s own booking problem', () => {
  const base = { confidence: 0.9, purchase_intent: false, praise_reply: null }

  it('carries the classifier\'s yes or no onto the decision, for every category', () => {
    for (const category of ['praise', 'question', 'complaint', 'spam', 'other'] as const) {
      expect(decideByCategory({ ...base, category, own_booking_issue: true }, CTX).ownBookingIssue).toBe(true)
      expect(decideByCategory({ ...base, category, own_booking_issue: false }, CTX).ownBookingIssue).toBe(false)
    }
  })

  it('an answer that leaves the field out, or gives null, is "did not say" — never a quiet "no"', () => {
    expect(decideByCategory({ ...base, category: 'question' }, CTX).ownBookingIssue).toBeNull()
    expect(decideByCategory({ ...base, category: 'question', own_booking_issue: null }, CTX).ownBookingIssue).toBeNull()
  })

  it('the reply templates are the same whatever the field says', () => {
    const { ownBookingIssue: _a, ...yes } = decideByCategory({ ...base, category: 'question', own_booking_issue: true }, CTX)
    const { ownBookingIssue: _b, ...no } = decideByCategory({ ...base, category: 'question', own_booking_issue: false }, CTX)
    expect(yes).toEqual(no)
  })
})
