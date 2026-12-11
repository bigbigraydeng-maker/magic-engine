import { describe, expect, it } from 'vitest'
import { applyPatch } from '../extract'
import { normaliseItinerary } from '../normalise'
import { createBlankItinerary, type TailorMadeItinerary } from '../types'

// Real shape found on saved quotes: the model returned plain strings. The editor
// then crashed on the first keystroke ("Cannot create property 'label' on string")
// and the printed "Costs to allow for" rows came out blank.
const fromModel = [
  'Domestic flight Chongqing to Beijing: NZD 640 per person',
  'Tips for guides and drivers: NZD 15 per person per day',
  'Airport transfer at 10:30',
] as unknown as TailorMadeItinerary['pricing']['optional']

const expected = [
  { label: 'Domestic flight Chongqing to Beijing', value: 'NZD 640 per person' },
  { label: 'Tips for guides and drivers', value: 'NZD 15 per person per day' },
  { label: 'Airport transfer at 10:30', value: '' },
]

describe('plain-string fee lines', () => {
  it('are turned into editable rows when an AI patch is applied', () => {
    const base = createBlankItinerary('TM-2026-0001')
    const out = applyPatch(base, { pricing: { ...base.pricing, optional: fromModel } })
    expect(out.pricing.optional).toEqual(expected)
    expect(() => { out.pricing.optional[0].label = 'x' }).not.toThrow()
  })

  it('print with their text instead of blank rows', () => {
    const it0 = createBlankItinerary('TM-2026-0001')
    it0.pricing.optional = fromModel
    expect(normaliseItinerary(it0).pricing.optional).toEqual(expected)
  })
})
