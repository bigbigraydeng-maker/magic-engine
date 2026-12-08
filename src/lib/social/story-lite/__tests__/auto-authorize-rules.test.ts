/**
 * Story weekly pack — automatic authorisation rules (pure).
 */
import { describe, expect, it } from 'vitest'

import {
  HOLD_MARKER_PREFIX,
  authorizedText,
  holdMarker,
  holdText,
  isAutoAuthorizeKilled,
  planAutoAuthorize,
  previewPasses,
  readStoryAutoAuthorize,
  shouldReportHold,
} from '../auto-authorize-rules'
import type { LitePreviewItem } from '../service'

const NOW = new Date('2026-12-12T00:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
const BASIS = 'PM 2026-12-08: Story 不再等人工授权'

describe('readStoryAutoAuthorize — default off, basis required', () => {
  it('is on only with enabled === true and a non-empty basis', () => {
    expect(readStoryAutoAuthorize({ story_auto_authorize: { enabled: true, basis: `  ${BASIS}  ` } })).toEqual({ enabled: true, basis: BASIS })
  })

  it.each([
    ['no config', null],
    ['not an object', 'on'],
    ['no section', { weekly_loop: { enabled: true } }],
    ['section is an array', { story_auto_authorize: [true] }],
    ['enabled is the string "true"', { story_auto_authorize: { enabled: 'true', basis: BASIS } }],
    ['enabled false', { story_auto_authorize: { enabled: false, basis: BASIS } }],
    ['no basis', { story_auto_authorize: { enabled: true } }],
    ['blank basis', { story_auto_authorize: { enabled: true, basis: '   ' } }],
    ['basis not a string', { story_auto_authorize: { enabled: true, basis: 1 } }],
    ['basis too long', { story_auto_authorize: { enabled: true, basis: 'x'.repeat(301) } }],
  ])('%s → off', (_label, config) => {
    expect(readStoryAutoAuthorize(config)).toEqual({ enabled: false, basis: null })
  })
})

describe('isAutoAuthorizeKilled — fail-closed kill switch', () => {
  it.each([[undefined, false], ['', false], ['  ', false], ['false', false], ['FALSE', false]])('%s → allowed', (raw, killed) => {
    expect(isAutoAuthorizeKilled(raw)).toBe(killed)
  })
  it.each(['true', '1', 'yes', 'off', 'on'])('%s → off (any other value stops it)', (raw) => {
    expect(isAutoAuthorizeKilled(raw)).toBe(true)
  })
})

describe('planAutoAuthorize', () => {
  it('only drafts are looked at', () => {
    for (const state of ['AUTHORIZED', 'REVOKED', 'EXPIRED']) {
      expect(planAutoAuthorize({ packState: state, slots: [at(1)], now: NOW })).toEqual({ kind: 'skip', reason: 'NOT_DRAFT' })
    }
  })

  it('a draft with nothing left in the future is stale and skipped quietly', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(-2), at(-1), 'not a date'], now: NOW })).toEqual({ kind: 'skip', reason: 'NO_FUTURE_SLOT' })
  })

  it('lifetime = fewest whole days covering the last slot (past slots ignored for the length)', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(-1), at(0.5), at(6.2)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 7 })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(0.01)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 1 })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(14)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 14 })
  })

  it('a last slot more than 14 days away waits for a later sweep', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(1), at(14.01)], now: NOW })).toEqual({ kind: 'skip', reason: 'TOO_FAR_AHEAD' })
  })
})

describe('previewPasses', () => {
  it('needs a draft, can_authorize and nothing blocking', () => {
    expect(previewPasses({ state: 'DRAFT', can_authorize: true, blocking: [] })).toBe(true)
    expect(previewPasses({ state: 'DRAFT', can_authorize: false, blocking: ['SLOT_IN_PAST'] })).toBe(false)
    expect(previewPasses({ state: 'DRAFT', can_authorize: true, blocking: ['PRICE_IN_TEXT'] })).toBe(false)
    expect(previewPasses({ state: 'AUTHORIZED', can_authorize: true, blocking: [] })).toBe(false)
  })
})

describe('hold marker — report the same hold once', () => {
  it('is the sorted, de-duplicated codes', () => {
    expect(holdMarker(['SLOT_IN_PAST', 'PRICE_IN_TEXT', 'SLOT_IN_PAST'])).toBe(`${HOLD_MARKER_PREFIX}PRICE_IN_TEXT,SLOT_IN_PAST`)
    expect(holdMarker(['B', 'A'])).toBe(holdMarker(['A', 'B']))
  })

  it('reports when nothing or something else was recorded', () => {
    const marker = holdMarker(['SLOT_IN_PAST'])
    expect(shouldReportHold(null, marker)).toBe(true)
    expect(shouldReportHold('OK', marker)).toBe(true)
    expect(shouldReportHold(holdMarker(['PRICE_IN_TEXT']), marker)).toBe(true)
    expect(shouldReportHold(marker, marker)).toBe(false)
  })
})

const words = {
  clientName: 'Test Client',
  packTitle: 'Week pack 12/14',
  href: 'https://app.example.com/story',
  describeProblem: (code: string) => `text:${code}`,
  formatSlot: (iso: string) => `slot:${iso.slice(0, 10)}`,
}

function previewItem(index: number, problems: string[]): LitePreviewItem {
  return {
    item_id: `item-${index}`, channel: 'facebook_story', slot_at: at(index), media_kind: 'image',
    media_url: 'https://cdn.example.com/a.jpg', text_line: 'line', source_ref: 'https://example.com', status: 'PENDING', problems,
  }
}

describe('messages', () => {
  it('hold text says what is stuck, lists at most five items, and links the week', () => {
    const items = [previewItem(1, []), ...Array.from({ length: 7 }, (_, i) => previewItem(i + 2, ['SLOT_IN_PAST']))]
    const text = holdText({ items, blocking: ['SLOT_IN_PAST', 'CLIENT_NOT_ACTIVE'] }, words)
    expect(text).toContain('Test Client 的 Story 周包没有自动授权')
    expect(text).toContain('有 7 条没过')
    expect(text.match(/text:SLOT_IN_PAST/g)).toHaveLength(5)
    expect(text).toContain('另外还有 2 条')
    expect(text).toContain('整包：text:CLIENT_NOT_ACTIVE')
    expect(text).toContain('https://app.example.com/story')
  })

  it('authorized text carries the count, the window and the basis', () => {
    const text = authorizedText({ itemCount: 16, firstSlot: at(1), lastSlot: at(6), expiresAt: at(7), basis: BASIS }, words)
    expect(text).toContain('已自动授权')
    expect(text).toContain('16 条')
    expect(text).toContain(`依据：${BASIS}`)
    expect(text).toContain('https://app.example.com/story')
  })
})
