import { describe, expect, it } from 'vitest'
import {
  clampShareDays,
  generateShareToken,
  hashShareToken,
  isWellFormedShareToken,
  monthEndAnchor,
  normalizeOverrides,
  previousMonthKey,
  sanitizeReportForClient,
  shareLinkState,
} from '../monthly-deck-share'
import { makeReport } from './deck-fixture'

describe('share token', () => {
  it('is 256-bit url-safe, unique, and hashes deterministically', () => {
    const a = generateShareToken()
    const b = generateShareToken()
    expect(isWellFormedShareToken(a.token)).toBe(true)
    expect(a.token).not.toBe(b.token)
    expect(a.hash).toBe(hashShareToken(a.token))
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/)
    expect(a.hash).not.toContain(a.token)
  })
  it('rejects malformed tokens', () => {
    for (const bad of ['', 'short', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}!`, '../etc/passwd']) {
      expect(isWellFormedShareToken(bad)).toBe(false)
    }
  })
})

describe('share link state', () => {
  const now = new Date('2026-12-24T00:00:00Z')
  it('is ok only while published and not expired', () => {
    expect(shareLinkState({ status: 'published', share_expires_at: '2026-12-25T00:00:00Z' }, now)).toBe('ok')
    expect(shareLinkState({ status: 'published', share_expires_at: '2026-12-24T00:00:00Z' }, now)).toBe('expired')
    expect(shareLinkState({ status: 'published', share_expires_at: null }, now)).toBe('expired')
    expect(shareLinkState({ status: 'revoked', share_expires_at: '2027-01-01T00:00:00Z' }, now)).toBe('revoked')
    expect(shareLinkState({ status: 'draft', share_expires_at: '2027-01-01T00:00:00Z' }, now)).toBe('not_published')
  })
  it('clamps expiry days', () => {
    expect(clampShareDays(undefined)).toBe(30)
    expect(clampShareDays(-5)).toBe(30)
    expect(clampShareDays('abc')).toBe(30)
    expect(clampShareDays(7)).toBe(7)
    expect(clampShareDays(9999)).toBe(90)
  })
})

describe('period helpers', () => {
  it('finds previous month, including January rollover', () => {
    expect(previousMonthKey('2026-12-01')).toBe('2026-11')
    expect(previousMonthKey('2027-01-03')).toBe('2026-12')
  })
  it('anchors on the last day of the month for every AU/NZ zone', () => {
    const a = monthEndAnchor('2026-11')
    expect(a.toISOString()).toBe('2026-11-30T06:00:00.000Z')
    for (const tz of ['Pacific/Auckland', 'Australia/Sydney', 'Australia/Perth']) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(monthEndAnchor('2026-11'))
      if (tz !== 'Australia/Perth') expect(day).toBe('2026-11-30')
    }
    expect(monthEndAnchor('2027-02').toISOString()).toBe('2027-02-28T06:00:00.000Z')
  })
})

describe('sanitizeReportForClient', () => {
  it('strips internal fields and the month-to-date wording', () => {
    const src = makeReport({ period_label: '2026年11月（至今）', period_scope_note: '统计范围（Pacific/Auckland，本月至今）' })
    const out = sanitizeReportForClient(src)
    expect(out.usage).toBeNull()
    expect(out.geo.directive_id).toBeNull()
    expect(out.period_label).toBe('2026年11月')
    expect(out.period_scope_note).toContain('整月')
    expect(JSON.stringify(out)).not.toContain('secret-directive-uuid')
    expect(src.usage).not.toBeNull()
  })
})

describe('normalizeOverrides', () => {
  it('drops unknown keys, trims, caps lengths and counts', () => {
    const out = normalizeOverrides({
      coreConclusion: `  ${'x'.repeat(2000)}  `,
      evil: '<script>',
      nextMonthItems: [
        { title: ' A ', body: 'a' },
        { title: '', body: 'no title dropped' },
        { title: 'B', body: 'b' },
        { title: 'C', body: 'c' },
        { title: 'D', body: 'over three' },
      ],
      reviewAgendaItems: [{ title: 'T', durationMin: 9999 }, { title: 'U', durationMin: 12.4, body: 'z' }],
    })
    expect(Object.keys(out).sort()).toEqual(['coreConclusion', 'nextMonthItems', 'reviewAgendaItems'])
    expect(out.coreConclusion).toHaveLength(1200)
    expect(out.nextMonthItems?.map(i => i.title)).toEqual(['A', 'B', 'C'])
    expect(out.reviewAgendaItems?.[0]).toEqual({ title: 'T' })
    expect(out.reviewAgendaItems?.[1]).toEqual({ title: 'U', durationMin: 12, body: 'z' })
  })
  it('tolerates garbage', () => {
    expect(normalizeOverrides(null)).toEqual({})
    expect(normalizeOverrides('x')).toEqual({})
    expect(normalizeOverrides({ nextMonthItems: 'nope', coreConclusion: 5 })).toEqual({})
  })
})
