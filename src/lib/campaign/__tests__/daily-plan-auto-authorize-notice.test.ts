/**
 * What a person hears about the standing authorisation (daily-plan-auto-authorize-notice.ts) and how it is sent
 * (daily-plan-auto-authorize-notify.ts, with fakes). No repeats without a store: granted = once per grant, stuck =
 * once a day at the 09:xx NZ run.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

import { grantedNotice, hasNotice, stuckDigest, type NoticeWords } from '../daily-plan-auto-authorize-notice'
import { notifyAutoAuthorize } from '../daily-plan-auto-authorize-notify'
import type { AutoAuthorizePlanRecord, AutoAuthorizeSummary } from '../daily-plan-auto-authorize'

const NINE_TWENTY_NZ = new Date('2026-12-10T20:20:00Z') // 09:20 on 12-11 in NZ (summer time)
const TEN_TWENTY_NZ = new Date('2026-12-10T21:20:00Z')
const WORDS: NoticeWords = { clientName: id => (id === 'c1' ? 'Client One' : 'Client Two'), postsHref: id => `https://app.test/${id}/posts`, live: true }

function summary(records: AutoAuthorizePlanRecord[]): AutoAuthorizeSummary {
  return { killed: false, clients: 2, records, quiet: { ALREADY_AUTHORIZED: 3, REVOKED: 1 } }
}

const GRANTED: AutoAuthorizePlanRecord = { client_id: 'c1', plan_id: 'p1', result: 'authorized', dates: ['2026-12-14', '2026-12-15'] }
const STALE: AutoAuthorizePlanRecord = { client_id: 'c1', plan_id: 'p2', result: 'skipped', reason: 'QUEUE_RECEIPT_STALE', dates: ['2026-12-16'] }
const RACE: AutoAuthorizePlanRecord = { client_id: 'c2', plan_id: 'p3', result: 'skipped', reason: 'REVOKED_MEANWHILE (ROLLBACK_FAILED)', dates: ['2026-12-16'] }
const BROKEN: AutoAuthorizePlanRecord = { client_id: 'c2', plan_id: '*', result: 'error', reason: 'plans unreadable' }

describe('grantedNotice', () => {
  it('names the client, the dates and where to stop it; nothing when nothing was granted', () => {
    const another: AutoAuthorizePlanRecord = { client_id: 'c1', plan_id: 'p7', result: 'authorized', dates: ['2026-12-14'] }
    const text = grantedNotice(summary([GRANTED, another, STALE]), WORDS)
    expect(text).toContain('放行了 2 份方案')
    expect(text).toContain('Client One（2 份）：12-14 2 条、12-15 1 条')
    expect(text).toContain('https://app.test/c1/posts')
    expect(text).toContain('停止自动发布')
    expect(text).not.toContain('演练')
    expect(grantedNotice(summary([STALE]), WORDS)).toBeNull()
  })

  it('🔴 says so when the global real-publish switch is off: a granted date is only rehearsed', () => {
    expect(grantedNotice(summary([GRANTED]), { ...WORDS, live: false })).toContain('到点只演练，不会真发')
  })
})

describe('stuckDigest', () => {
  it('only in the 09:xx NZ run: once a day, never once an hour', () => {
    expect(stuckDigest(summary([STALE]), WORDS, NINE_TWENTY_NZ)).not.toBeNull()
    expect(stuckDigest(summary([STALE]), WORDS, TEN_TWENTY_NZ)).toBeNull()
  })

  it('lists what is stuck and what to do, grouped by client; errors included, transient races left out', () => {
    const text = stuckDigest(summary([GRANTED, STALE, RACE, BROKEN]), WORDS, NINE_TWENTY_NZ) ?? ''
    expect(text).toContain('有 2 份方案系统放不了行')
    expect(text).toContain('Client One（1 份）')
    expect(text).toContain('方案（12-16）：审核后来改过')
    expect(text).toContain('重新点一次「发布准备」')
    expect(text).toContain('Client Two（1 份）')
    expect(text).toContain('整个客户：系统出错了：plans unreadable')
    expect(text).not.toContain('REVOKED_MEANWHILE')
  })

  it('🔴 a plan nobody has started reviewing is listed too, not passed over', () => {
    const unreviewed: AutoAuthorizePlanRecord = { client_id: 'c1', plan_id: 'p8', result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: ['2026-12-12', '2026-12-13'] }
    expect(stuckDigest(summary([unreviewed]), WORDS, NINE_TWENTY_NZ)).toContain('方案（12-12、12-13）：这份方案还没开始审')
  })

  it('🔴 an unknown reason still shows up (never silently dropped)', () => {
    const odd: AutoAuthorizePlanRecord = { client_id: 'c1', plan_id: 'p9', result: 'skipped', reason: 'SOMETHING_NEW', dates: ['2026-12-20'] }
    expect(stuckDigest(summary([odd]), WORDS, NINE_TWENTY_NZ)).toContain('SOMETHING_NEW')
  })

  it('nothing stuck → no message, even in the digest hour', () => {
    expect(stuckDigest(summary([GRANTED, RACE]), WORDS, NINE_TWENTY_NZ)).toBeNull()
    expect(hasNotice(summary([RACE]), NINE_TWENTY_NZ)).toBe(false)
    expect(hasNotice(summary([GRANTED]), TEN_TWENTY_NZ)).toBe(true)
  })
})

describe('notifyAutoAuthorize', () => {
  it('a quiet hour reads nothing and sends nothing', async () => {
    const deps = { clientNames: vi.fn(async () => new Map<string, string>()), send: vi.fn(async () => 'sent'), live: true }
    expect(await notifyAutoAuthorize(summary([STALE]), TEN_TWENTY_NZ, deps)).toEqual({ granted: null, digest: null })
    expect(deps.clientNames).not.toHaveBeenCalled()
    expect(deps.send).not.toHaveBeenCalled()
  })

  it('sends each message once and reports its delivery; unreadable names and a throwing sender never throw', async () => {
    const send = vi.fn(async (text: string) => (text.includes('每日检查') ? 'no_chat_ids' : 'sent'))
    const deps = { clientNames: vi.fn(async () => { throw new Error('db down') }), send, live: true }
    expect(await notifyAutoAuthorize(summary([GRANTED, STALE]), NINE_TWENTY_NZ, deps)).toEqual({ granted: 'sent', digest: 'no_chat_ids' })
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0][0]).toContain('一个客户')
    const throwing = { ...deps, clientNames: async () => new Map([['c1', 'Client One']]), send: async () => { throw new Error('boom') } }
    expect(await notifyAutoAuthorize(summary([GRANTED]), TEN_TWENTY_NZ, throwing)).toEqual({ granted: 'send_failed', digest: null })
  })
})
