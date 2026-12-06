import { describe, expect, it } from 'vitest'
import { isSafeInternalPath, safeInternalPath } from '../safe-internal-path'

describe('isSafeInternalPath', () => {
  it.each([
    '/dashboard',
    '/dashboard/clients/abc/execution',
    '/meta-ads-ai/mine',
    '/portal',
    '/prospect',
    '/dashboard/clients/abc/brief?welcome=1',
    '/dashboard/clients/abc#section',
    '/dashboard/clients/abc/onboarding?next=%2Fmeta-ads-ai%2Fmine',
    '/files/v1.2/report',
  ])('accepts the in-site path %j', (value) => {
    expect(isSafeInternalPath(value)).toBe(true)
  })

  it.each([
    // the reported bypass: browsers read `\` as `/`
    '/\\evil.com',
    '/\\/evil.com',
    // plain off-site forms the old check already caught — must stay caught
    '//evil.com',
    'https://evil.com',
    'evil.com',
    '',
    // tab / newline / other control characters are dropped by the URL parser
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r/evil.com',
    '/\u0000/evil.com',
    // the same tricks percent-encoded once
    '/%5Cevil.com',
    '/%5cevil.com',
    '/%2F/evil.com',
    '/%2f/evil.com',
    '/%09/evil.com',
    '/%0A/evil.com',
    // dot segments: escape a prefix check, or collapse into `//`
    '/..//evil.com',
    '/dashboard/../admin',
    '/dashboard/./x',
    '/dashboard/%2e%2e/admin',
    '/a/%23/%2e%2e/x',
    // malformed encoding is rejected, not guessed at
    '/dashboard%',
    '/dashboard/%E0%A4%A',
  ])('rejects %j', (value) => {
    expect(isSafeInternalPath(value)).toBe(false)
  })

  it('rejects non-strings', () => {
    expect(isSafeInternalPath(undefined)).toBe(false)
    expect(isSafeInternalPath(null)).toBe(false)
    expect(isSafeInternalPath(42)).toBe(false)
    expect(isSafeInternalPath(['/dashboard'])).toBe(false)
  })

  it('decodes exactly once (a doubly-encoded backslash stays an inert in-site path)', () => {
    // %255C decodes once to the literal text `%5C`, which a browser keeps as
    // part of the path — it does not turn into a `\`.
    expect(isSafeInternalPath('/%255Cevil.com')).toBe(true)
    expect(new URL('/%255Cevil.com', 'https://app.example').host).toBe('app.example')
  })

  it('every rejected bypass really would have left the site under the old check', () => {
    const oldCheck = (v: string) => v.startsWith('/') && !v.startsWith('//')
    for (const v of ['/\\evil.com', '/\t/evil.com']) {
      expect(oldCheck(v)).toBe(true)
      expect(new URL(v, 'https://app.example/login').host).toBe('evil.com')
      expect(isSafeInternalPath(v)).toBe(false)
    }
  })
})

describe('safeInternalPath', () => {
  it('returns the value when safe and the fallback otherwise', () => {
    expect(safeInternalPath('/dashboard/clients/abc', '/dashboard')).toBe('/dashboard/clients/abc')
    expect(safeInternalPath('/\\evil.com', '/dashboard')).toBe('/dashboard')
    expect(safeInternalPath(undefined, '/portal')).toBe('/portal')
  })
})
