import { describe, expect, it } from 'vitest'
import type { AdDraft } from '../../ad-draft'
import type { ClientAdsFrame } from '../../frame/client-frame'
import { lineLimitBlock, monthBlock, type LineLaunch, type MonthFacts } from '../line-budget'
import type { FrameReviewProfile } from '../review-profile'

const NOW = Date.parse('2026-12-11T09:00:00Z') // NZ 2026-12-11, 21 days left incl. today
const HOUR = 3600_000
const profile = { maxLaunchesPerDay: 2, maxLineDailyTotal: 60, maxDailyBudget: 50, monthlyReserveOtherChannels: 2500, currency: 'NZD' } as FrameReviewProfile
const frame = { currency: 'NZD', monthlyCap: { amount: 5000, channels: ['meta', 'google_search', 'youtube'] } } as ClientAdsFrame
const draft = { dailyBudget: 20, durationDays: 7 } as AdDraft
const launch = (hoursAgo: number, dailyBudget: number | null = 20, running = true): LineLaunch => ({ draftActionId: `d${hoursAgo}`, at: NOW - hoursAgo * HOUR, dailyBudget, running })

function month(perDay: number, latest = '2026-12-10'): MonthFacts {
  const byDay: Record<string, number> = {}
  for (let d = 1; d <= 10; d += 1) byDay[`2026-12-${String(d).padStart(2, '0')}`] = perDay
  return { today: '2026-12-11', byDay, latestDay: latest }
}

describe('line limits (independent review P0)', () => {
  it('blocks the (N+1)th auto-launch inside 24 hours, however fresh the ad snapshot looks', () => {
    expect(lineLimitBlock([launch(2), launch(5)], draft, profile, NOW)).toMatch(/24 小时内已经自动开了 2 条/)
    expect(lineLimitBlock([launch(2), launch(30, 20, false)], draft, profile, NOW)).toBeNull()
  })

  it("blocks when the line's running daily budgets plus this one pass the line total", () => {
    expect(lineLimitBlock([launch(30, 45)], draft, profile, NOW)).toMatch(/65 NZD.*上限 60/)
    expect(lineLimitBlock([launch(30, 40)], draft, profile, NOW)).toBeNull()
    expect(lineLimitBlock([launch(30, 40, false)], { ...draft, dailyBudget: 50 }, profile, NOW)).toBeNull()
  })

  it('a running launch whose budget cannot be read blocks', () => {
    expect(lineLimitBlock([launch(30, null)], draft, profile, NOW)).toMatch(/读不到/)
  })
})

describe('monthly frame (independent review P1)', () => {
  it('projects spent + run-rate + recent launches + this draft + reserve against the monthly cap', () => {
    // 500 spent + 50×21 + 140 + 2500 = 4190 → fits
    expect(monthBlock(month(50), [], draft, frame, profile, NOW)).toBeNull()
    // 1000 spent + 100×21 + 140 + 2500 = 5740 → over
    expect(monthBlock(month(100), [], draft, frame, profile, NOW)).toMatch(/超过每月 5000/)
    // a launch from yesterday not yet in the run-rate still counts for the rest of the month
    expect(monthBlock(month(50), [launch(20, 50)], draft, frame, profile, NOW)).toMatch(/超过每月/)
  })

  it('stale spend report, no monthly cap, or currency mismatch blocks', () => {
    expect(monthBlock(month(50, '2026-12-08'), [], draft, frame, profile, NOW)).toMatch(/不够新/)
    expect(monthBlock(month(50), [], draft, { ...frame, monthlyCap: null }, profile, NOW)).toMatch(/没定每月上限/)
    expect(monthBlock(month(50), [], draft, { ...frame, currency: 'AUD' }, profile, NOW)).toMatch(/不比/)
  })
})
