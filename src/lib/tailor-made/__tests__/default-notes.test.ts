import { describe, expect, it } from 'vitest'
import { createBlankItinerary } from '../types'

// Quotes go straight to end customers, so a brand-new one must not carry
// trade wording; consultants add it by hand on agent quotes.
describe('createBlankItinerary default notes', () => {
  const notes = createBlankItinerary('TM-2026-0001').notes

  it('carries no net-rate / commission wording', () => {
    expect(notes.some(n => /net rates?|commission/i.test(n))).toBe(false)
  })

  it('reserves the right to adjust prices for exchange-rate changes', () => {
    expect(notes.some(n => /exchange rate/i.test(n) && /reserve the right/i.test(n))).toBe(true)
  })
})
