// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { tourCodeOf } from '../../keys'
import { hasUsableReference, lettersNeedingDraft, parseCountdownTemplateKey, referencesFor } from '../select'
import { TOUR_A, TOUR_B, keyOf, planned, registered } from './fixtures'

const TODAY = '2026-12-15'

describe('parseCountdownTemplateKey', () => {
  it('reads the parts of a countdown key, monthly and weekly', () => {
    expect(parseCountdownTemplateKey(keyOf(TOUR_A, '2027-01-06', '2027-03-11', 2))).toEqual({ sendDate: '2027-01-06', tourCode: tourCodeOf(TOUR_A), departOn: '2027-03-11', monthsLeft: 2 })
    expect(parseCountdownTemplateKey(keyOf(TOUR_A, '2027-03-03', '2027-03-11', 'weekly'))?.monthsLeft).toBe('weekly')
  })
  it('refuses keys of other letters', () => {
    for (const key of ['auto-welcome', 'countdown-202612-boc-mar11', 'auto-countdown-20270106-short-20270311-m2', 'auto-countdown-20270106-0orsesq-20270318-m7']) {
      expect(parseCountdownTemplateKey(key)).toBeNull()
    }
  })
})

describe('lettersNeedingDraft', () => {
  const a = planned(TOUR_A, 'Line — Harbour Lights', '2027-01-06', '2027-03-11', 2)
  const b = planned(TOUR_B, 'Line — River Towns', '2027-01-06', '2027-03-25', 3)
  const later = planned(TOUR_A, 'Line — Harbour Lights', '2027-02-03', '2027-03-11', 1)
  const past = planned(TOUR_A, 'Line — Harbour Lights', '2026-12-02', '2027-03-11', 3)

  it('lists planned letters with no registered text, soonest first', () => {
    const out = lettersNeedingDraft([later, b, a], new Set(), TODAY, 60)
    expect(out.map((t) => t.planned.letterKey)).toEqual([a.letterKey, b.letterKey, later.letterKey])
  })
  it('leaves out a registered letter, a past batch and a batch beyond the horizon', () => {
    const out = lettersNeedingDraft([past, a, b, later], new Set([keyOf(TOUR_A, '2027-01-06', '2027-03-11', 2)]), TODAY, 30)
    expect(out.map((t) => t.templateKey)).toEqual([keyOf(TOUR_B, '2027-01-06', '2027-03-25', 3)])
  })
})

describe('referencesFor', () => {
  const target = { planned: planned(TOUR_B, 'Line — River Towns', '2027-01-06', '2027-03-25', 3), templateKey: keyOf(TOUR_B, '2027-01-06', '2027-03-25', 3) }
  const sameBatchSameMonths = registered(TOUR_A, '2027-01-06', '2027-04-08', 3)
  const sameBatch = registered(TOUR_A, '2027-01-06', '2027-03-11', 2)
  const ownEarlier = registered(TOUR_B, '2026-12-02', '2027-03-25', 4)
  const stageEarlier = registered(TOUR_A, '2026-12-02', '2027-03-11', 3)
  const otherStageEarlier = registered(TOUR_A, '2026-11-04', '2027-03-11', 4)
  const future = registered(TOUR_A, '2027-02-03', '2027-03-11', 1)

  it('orders the references: same letter for another tour, same batch, own earlier letters, same stage earlier', () => {
    const refs = referencesFor(target, tourCodeOf(TOUR_B), [stageEarlier, future, ownEarlier, otherStageEarlier, sameBatch, sameBatchSameMonths])
    expect(refs.map((r) => r.role)).toEqual(['same_batch_same_months', 'same_batch', 'same_tour_earlier', 'same_months_earlier'])
    expect(refs.map((r) => r.letter.templateKey)).toEqual([sameBatchSameMonths, sameBatch, ownEarlier, stageEarlier].map((l) => l.templateKey))
  })
  it('never uses a machine draft, a later batch or the letter itself', () => {
    const self = registered(TOUR_B, '2027-01-06', '2027-03-25', 3)
    const refs = referencesFor(target, tourCodeOf(TOUR_B), [{ ...sameBatch, machineDraft: true }, future, self])
    expect(refs).toEqual([])
    expect(hasUsableReference(refs)).toBe(false)
  })
  it('needs a letter of the same send day: earlier letters alone are not enough', () => {
    expect(hasUsableReference(referencesFor(target, tourCodeOf(TOUR_B), [ownEarlier, stageEarlier]))).toBe(false)
    expect(hasUsableReference(referencesFor(target, tourCodeOf(TOUR_B), [sameBatch]))).toBe(true)
  })
})
