import { describe, expect, it } from 'vitest'
import { fxIsCurrent } from '../contracts'

const NOW = new Date('2026-12-13T17:00:00.000Z')

describe('fxIsCurrent', () => {
  it('matches the reservation gate: 31 days back is still current', () => {
    expect(fxIsCurrent('2026-11-12', NOW)).toBe(true)
    expect(fxIsCurrent('2026-12-13', NOW)).toBe(true)
  })

  it('rejects stale, future and missing rates', () => {
    expect(fxIsCurrent('2026-11-11', NOW)).toBe(false)
    expect(fxIsCurrent('2026-09-08', NOW)).toBe(false)
    expect(fxIsCurrent('2026-12-14', NOW)).toBe(false)
    expect(fxIsCurrent(null, NOW)).toBe(false)
  })
})
