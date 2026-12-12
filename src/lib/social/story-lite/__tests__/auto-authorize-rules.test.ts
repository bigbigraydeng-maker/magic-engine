/**
 * Story weekly pack — automatic authorisation rules (pure).
 */
import { describe, expect, it } from 'vitest'

import {
  ASSET_BLOCKED_PROBLEM,
  BLOCKED_ASSET_LIST_UNREADABLE,
  ERROR_MARKER_PREFIX,
  EXPIRY_MARGIN_MINUTES,
  HOLD_MARKER_PREFIX,
  LATE_GRACE_MINUTES,
  NOTHING_TO_SEND,
  authorizedText,
  duplicatesTakenStory,
  errorMarker,
  errorText,
  holdMarker,
  holdText,
  isAutoAuthorizeKilled,
  isDailyReportSweep,
  passErrorText,
  planAutoAuthorize,
  readStoryAutoAuthorize,
  shouldReportHold,
  storyKey,
  systemVerdict,
} from '../auto-authorize-rules'
import { DEFAULT_SWEEP_CONFIG } from '../sender'
import type { LitePreviewItem } from '../service'

const NOW = new Date('2026-12-12T00:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const at = (days: number) => new Date(NOW.getTime() + days * DAY).toISOString()
const MINUTE = 60 * 1000
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE).toISOString()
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

  it('lifetime = fewest whole days covering the last slot plus the margin (past slots ignored for the length)', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(-1), at(0.5), at(6.2)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 7 })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(0.01)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 1 })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(13.9)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 14 })
  })

  it('🔴 a last slot at the same time of day as the authorisation still gets the margin (it would otherwise expire unseen)', () => {
    const plan = planAutoAuthorize({ packState: 'DRAFT', slots: [at(1), at(7)], now: NOW })
    expect(plan).toEqual({ kind: 'check', lifetimeDays: 8 })
    const lifetimeMs = plan.kind === 'check' ? plan.lifetimeDays * DAY : 0
    expect(NOW.getTime() + lifetimeMs).toBeGreaterThanOrEqual(Date.parse(at(7)) + EXPIRY_MARGIN_MINUTES * MINUTE)
  })

  it('🔴 the margin outlasts the sweep\'s late window plus one sweep; the grace stays inside the late window', () => {
    expect(EXPIRY_MARGIN_MINUTES).toBeGreaterThanOrEqual(DEFAULT_SWEEP_CONFIG.maxLateMinutes + 20)
    expect(LATE_GRACE_MINUTES).toBeLessThan(DEFAULT_SWEEP_CONFIG.maxLateMinutes)
  })

  it('a slot that passed within the grace still counts as one to send', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [minutesAgo(5)], now: NOW })).toEqual({ kind: 'check', lifetimeDays: 1 })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [minutesAgo(LATE_GRACE_MINUTES + 1)], now: NOW })).toEqual({ kind: 'skip', reason: 'NO_FUTURE_SLOT' })
  })

  it('a last slot needing more than 14 days waits for a later sweep', () => {
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(1), at(14.01)], now: NOW })).toEqual({ kind: 'skip', reason: 'TOO_FAR_AHEAD' })
    expect(planAutoAuthorize({ packState: 'DRAFT', slots: [at(14)], now: NOW })).toEqual({ kind: 'skip', reason: 'TOO_FAR_AHEAD' })
  })
})

describe('error marker and the daily report sweep', () => {
  it('the error marker is the code alone, apart from hold markers', () => {
    expect(errorMarker('PACK_CHANGED_SINCE_PREVIEW')).toBe(`${ERROR_MARKER_PREFIX}PACK_CHANGED_SINCE_PREVIEW`)
    expect(errorMarker('X')).not.toBe(holdMarker(['X']))
  })

  it.each([
    ['NZ summer 09:05', '2026-12-11T20:05:00Z', true],
    ['NZ summer 09:19', '2026-12-11T20:19:59Z', true],
    ['NZ summer 09:20', '2026-12-11T20:20:00Z', false],
    ['NZ summer 08:59', '2026-12-11T19:59:00Z', false],
    ['NZ summer 13:00', '2026-12-12T00:00:00Z', false],
    ['NZ winter 09:00', '2026-06-30T21:00:00Z', true],
  ])('%s → %s', (_label, iso, expected) => {
    expect(isDailyReportSweep(new Date(iso))).toBe(expected)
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
    const text = authorizedText({ itemCount: 16, missedCount: 0, firstSlot: at(1), lastSlot: at(6), expiresAt: at(7), basis: BASIS }, words)
    expect(text).toContain('已自动授权')
    expect(text).toContain('16 条')
    expect(text).not.toContain('错过')
    expect(authorizedText({ itemCount: 16, missedCount: 7, firstSlot: at(1), lastSlot: at(6), expiresAt: at(7), basis: BASIS }, words))
      .toContain('另有 7 条授权前已过点，记成「错过」，不补发。')
    expect(text).toContain(`依据：${BASIS}`)
    expect(text).toContain('https://app.example.com/story')
  })

  it('error texts say nothing will be sent, give the reason and where to look', () => {
    const pack = errorText({ reason: 'database down' }, words)
    expect(pack).toContain('Test Client 的 Story 周包自动授权出错了，这一周还没授权，到点一条都不会发：Week pack 12/14')
    expect(pack).toContain('技术原因：database down')
    expect(pack).toContain('https://app.example.com/story')
    const pass = passErrorText({ clientName: null, reason: 'clients unreadable', href: null })
    expect(pass).toContain('开了自动授权的客户这一轮没有周包被授权')
    expect(pass).toContain('一天最多发一次')
    expect(pass).not.toContain('看后台')
    expect(passErrorText({ clientName: 'Test Client', reason: 'x', href: 'https://app.example.com/story' })).toContain('看后台：https://app.example.com/story')
  })
})

function item(index: number, status: LitePreviewItem['status'], problems: string[]): LitePreviewItem {
  return { ...previewItem(index, problems), item_id: `item-${index}`, status }
}

describe('systemVerdict — a passed slot no longer holds the whole week back', () => {
  it('a clean week: nothing blocks, every slot is sendable', () => {
    const verdict = systemVerdict({ items: [item(1, 'PENDING', []), item(2, 'PENDING', [])], blocking: [] }, NOW)
    expect(verdict).toEqual({ blocking: [], overdueItemIds: [], droppedItems: [], sendableSlots: [at(1), at(2)], listedItems: expect.any(Array) })
  })

  it('passed pending items are left out (to be recorded as missed); the rest goes ahead', () => {
    const items = [item(-2, 'PENDING', ['SLOT_IN_PAST']), item(-1, 'PENDING', ['SLOT_IN_PAST', 'FILE_UNREACHABLE']), item(1, 'PENDING', [])]
    const verdict = systemVerdict({ items, blocking: ['SLOT_IN_PAST', 'FILE_UNREACHABLE'] }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.overdueItemIds).toEqual(['item--2', 'item--1'])
    expect(verdict.sendableSlots).toEqual([at(1)])
    expect(verdict.listedItems.map((i) => i.item_id)).toEqual(['item-1'])
  })

  it('items already missed are ignored, not counted as NOT_PENDING', () => {
    const verdict = systemVerdict({ items: [item(-1, 'MISSED', ['NOT_PENDING', 'SLOT_IN_PAST']), item(1, 'PENDING', [])], blocking: ['NOT_PENDING', 'SLOT_IN_PAST'] }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.overdueItemIds).toEqual([])
  })

  it('🔴 a pending item with a failed check is left out on its own; the rest goes ahead', () => {
    const verdict = systemVerdict({
      items: [item(1, 'PENDING', ['PRICE_IN_TEXT']), item(2, 'PENDING', ['FILE_CHANGED']), item(3, 'PENDING', [])],
      blocking: ['PRICE_IN_TEXT', 'FILE_CHANGED'],
    }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.droppedItems.map((i) => i.item_id)).toEqual(['item-1', 'item-2'])
    expect(verdict.sendableSlots).toEqual([at(3)])
  })

  it('🔴 a picture on the blocked list drops that item only', () => {
    const verdict = systemVerdict({ items: [item(1, 'PENDING', [ASSET_BLOCKED_PROBLEM]), item(2, 'PENDING', [])], blocking: [ASSET_BLOCKED_PROBLEM] }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.droppedItems.map((i) => [i.item_id, i.problems])).toEqual([['item-1', [ASSET_BLOCKED_PROBLEM]]])
    expect(verdict.sendableSlots).toEqual([at(2)])
  })

  it('🔴 a blocked list that cannot be read holds the whole week', () => {
    const verdict = systemVerdict({ items: [item(1, 'PENDING', []), item(2, 'PENDING', [])], blocking: [BLOCKED_ASSET_LIST_UNREADABLE] }, NOW)
    expect(verdict.blocking).toEqual([BLOCKED_ASSET_LIST_UNREADABLE])
  })

  it('a file that could not be opened just now stays in (the sender checks it again before sending)', () => {
    const verdict = systemVerdict({ items: [item(1, 'PENDING', ['FILE_UNREACHABLE']), item(2, 'PENDING', ['FILE_UNREACHABLE', 'PRICE_IN_TEXT'])], blocking: [] }, NOW)
    expect(verdict.sendableSlots).toEqual([at(1)])
    expect(verdict.droppedItems.map((i) => i.item_id)).toEqual(['item-2'])
  })

  it('🔴 pack-wide problems and an item that is not pending still hold the week', () => {
    const verdict = systemVerdict({
      items: [item(-1, 'PENDING', ['SLOT_IN_PAST']), item(1, 'PENDING', ['PRICE_IN_TEXT']), item(2, 'SENT', ['NOT_PENDING']), item(3, 'PENDING', [])],
      blocking: ['SLOT_IN_PAST', 'PRICE_IN_TEXT', 'NOT_PENDING', 'CLIENT_NOT_ACTIVE'],
    }, NOW)
    expect(verdict.blocking).toEqual(['CLIENT_NOT_ACTIVE', 'NOT_PENDING'])
    expect(verdict.listedItems.map((i) => i.item_id)).toEqual(['item-1', 'item-2', 'item-3'])
  })

  it('🔴 every pending item failing is a hold (nothing is dropped, nothing sent)', () => {
    const verdict = systemVerdict({ items: [item(1, 'PENDING', ['PRICE_IN_TEXT'])], blocking: ['PRICE_IN_TEXT'] }, NOW)
    expect(verdict.blocking).toEqual([NOTHING_TO_SEND])
  })

  it('nothing left to send is a hold of its own', () => {
    const verdict = systemVerdict({ items: [item(-1, 'PENDING', ['SLOT_IN_PAST'])], blocking: ['SLOT_IN_PAST'] }, NOW)
    expect(verdict.blocking).toEqual([NOTHING_TO_SEND])
    expect(holdText({ items: verdict.listedItems, blocking: verdict.blocking }, words)).toContain('整包：没有还能发的条目了')
  })

  it('🔴 an item that passed within the grace is still sent (the sweep right after sends it), not recorded as missed', () => {
    const justPassed = { ...item(0, 'PENDING', ['SLOT_IN_PAST']), item_id: 'just', slot_at: minutesAgo(5) }
    const verdict = systemVerdict({ items: [justPassed, item(1, 'PENDING', [])], blocking: ['SLOT_IN_PAST'] }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.overdueItemIds).toEqual([])
    expect(verdict.sendableSlots).toEqual([minutesAgo(5), at(1)])
  })

  it('within the grace, an item with another problem is dropped for that problem, listed without "time passed"', () => {
    const justPassed = { ...item(0, 'PENDING', ['SLOT_IN_PAST', 'PRICE_IN_TEXT']), item_id: 'just', slot_at: minutesAgo(5) }
    const verdict = systemVerdict({ items: [justPassed, item(1, 'PENDING', [])], blocking: ['SLOT_IN_PAST', 'PRICE_IN_TEXT'] }, NOW)
    expect(verdict.blocking).toEqual([])
    expect(verdict.droppedItems.map((i) => [i.item_id, i.problems])).toEqual([['just', ['PRICE_IN_TEXT']]])
  })
})

describe('the same story in two packs is never authorised twice', () => {
  const story = { channel: 'facebook_story', slot_at: at(1), media_sha256: 'a'.repeat(64), status: 'PENDING' }

  it('the key ignores how the time is spelled', () => {
    expect(storyKey({ ...story, slot_at: '2026-12-13T00:00:00+00:00' })).toBe(storyKey({ ...story, slot_at: '2026-12-13T00:00:00.000Z' }))
    expect(storyKey(story)).not.toBe(storyKey({ ...story, media_sha256: 'b'.repeat(64) }))
  })

  it('a pending future copy of a taken story is a duplicate; passed or settled copies are not', () => {
    const taken = new Set([storyKey(story)])
    expect(duplicatesTakenStory([story], taken, NOW)).toBe(true)
    expect(duplicatesTakenStory([{ ...story, status: 'MISSED' }], taken, NOW)).toBe(false)
    expect(duplicatesTakenStory([{ ...story, slot_at: at(-1) }], new Set([storyKey({ ...story, slot_at: at(-1) })]), NOW)).toBe(false)
    expect(duplicatesTakenStory([story], new Set(), NOW)).toBe(false)
  })

  it('a copy that passed within the grace is still a duplicate (the sweep would still send it)', () => {
    const justPassed = { ...story, slot_at: minutesAgo(5) }
    expect(duplicatesTakenStory([justPassed], new Set([storyKey(justPassed)]), NOW)).toBe(true)
  })
})
