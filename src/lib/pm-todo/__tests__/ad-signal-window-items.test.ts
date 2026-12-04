import { describe, it, expect } from 'vitest'
import {
  judgeSignalWindow,
  collectAdSignalWindowItems,
  AD_SIGNAL_WINDOW_JOBS,
  type RunReader,
  type RunRow,
} from '../ad-signal-window-items'
import { laneOf } from '../five-kinds'

// 2026-11-15 06:00 NZDT = 2026-11-14 17:00 UTC：真实事故里最后一次跑完的那轮
const LAST_OK = '2026-11-14T17:00:06Z'
const done = (started_at: string): RunRow => ({ status: 'completed', started_at })

const reader =
  (rows: RunRow[], error: { message: string } | null = null): RunReader =>
  async () => ({ data: error ? null : rows, error })

describe('judgeSignalWindow', () => {
  it('当天 6 点跑过、8 点生成待办 → 不报', () => {
    const now = new Date('2026-11-14T19:00:00Z') // 11-15 08:00 NZDT
    expect(judgeSignalWindow([done(LAST_OK)], now, 7)).toBeNull()
  })

  it('当天没开跑（距上次 26 小时）→ 当天早上就报，给出截止日', () => {
    const now = new Date('2026-11-15T19:00:00Z') // 11-16 08:00 NZDT
    const v = judgeSignalWindow([done(LAST_OK)], now, 7)
    expect(v).not.toBeNull()
    expect(v!.coveredUntil).toBe(new Date(LAST_OK).toISOString())
    // 7 天减 1 小时余量
    expect(v!.deadline).toBe('2026-11-21T16:00:06.000Z')
    expect(v!.lostThrough).toBeNull()
  })

  it('🔴 回放 11-24 早上（停了 9 天）→ 报「已经开始丢」，丢到 now - 窗口', () => {
    const now = new Date('2026-11-23T19:00:00Z') // 11-24 08:00 NZDT
    const v = judgeSignalWindow([done(LAST_OK)], now, 7)
    expect(v!.lostThrough).toBe('2026-11-16T20:00:00.000Z')
  })

  it('正在跑的这一轮也算开跑了，不误报', () => {
    const now = new Date('2026-11-15T19:00:00Z')
    expect(judgeSignalWindow([done(LAST_OK), { status: 'running', started_at: '2026-11-15T17:00:00Z' }], now, 7)).toBeNull()
  })

  it('最近只有失败的轮次 → 算停（失败的那轮没把事件报出去），截止日按最后一次跑完算', () => {
    const now = new Date('2026-11-15T19:00:00Z')
    const v = judgeSignalWindow([done(LAST_OK), { status: 'failed', started_at: '2026-11-15T17:00:00Z' }], now, 7)
    expect(v!.coveredUntil).toBe(new Date(LAST_OK).toISOString())
  })

  it('回看期内一次都没跑过 → 报，截止日未知', () => {
    const v = judgeSignalWindow([], new Date('2026-11-15T19:00:00Z'), 7)
    expect(v).toEqual({ coveredUntil: null, hoursSinceStart: null, deadline: null, lostThrough: null })
  })
})

describe('collectAdSignalWindowItems', () => {
  it('停了 → 一条进 PM「要你拍板」栏，写清截止日和先查 Inngest 额度', async () => {
    const items = await collectAdSignalWindowItems(reader([done(LAST_OK)]), new Date('2026-11-15T19:00:00Z'))
    expect(items).toHaveLength(1)
    const it0 = items[0]
    expect(it0.kind).toBe('ad_signal_window_at_risk')
    expect(laneOf(it0)).toBe('decide')
    expect(it0.what).toContain(AD_SIGNAL_WINDOW_JOBS[0].label)
    expect(it0.what).toContain('永远报不回去')
    expect(it0.what).toContain('11/22 05:00') // 截止日按新西兰时间写
    expect(it0.how).toContain('Billing')
    expect(it0.href).toMatch(/^https:\/\//)
  })

  it('已经开始丢 → 文案说「已经开始丢」而不是还有截止日', async () => {
    const items = await collectAdSignalWindowItems(reader([done(LAST_OK)]), new Date('2026-11-23T19:00:00Z'))
    expect(items[0].what).toContain('已经开始丢')
  })

  it('没停 → 什么都不报', async () => {
    const items = await collectAdSignalWindowItems(reader([done(LAST_OK)]), new Date('2026-11-14T19:00:00Z'))
    expect(items).toEqual([])
  })

  it('🔴 查询挂了 → 报「检查没跑成」进开发栏，不能当成没事', async () => {
    const items = await collectAdSignalWindowItems(reader([], { message: 'boom' }), new Date('2026-11-15T19:00:00Z'))
    expect(items.map((i) => i.kind)).toEqual(['ad_signal_window_check_failed'])
    expect(laneOf(items[0])).toBe('dev')
  })
})
