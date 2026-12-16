import { describe, expect, it } from 'vitest'
import { aggregateShadowRows } from '../stats'

describe('aggregateShadowRows', () => {
  it('computes per-line and total rates', () => {
    const rates = aggregateShadowRows([
      { agent_line: 'ads', matched: true },
      { agent_line: 'ads', matched: false },
      { agent_line: 'social', matched: true },
    ])
    expect(rates.ads).toEqual({ decided: 2, matched: 1, rate: 0.5 })
    expect(rates.social).toEqual({ decided: 1, matched: 1, rate: 1 })
    expect(rates.total).toEqual({ decided: 3, matched: 2, rate: 2 / 3 })
  })

  it('returns null rate when nothing decided', () => {
    const rates = aggregateShadowRows([])
    expect(rates.total.rate).toBeNull()
  })
})