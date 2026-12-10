/**
 * Tests for the payload assembly — P21.K.2
 *
 * evaluateClientAdHealth's DB glue is thin; the logic worth locking down is
 * buildNarrativePayload: worst-first ordering, overall verdict rollup, and the
 * "see it yourself" CTR strip.
 */

import { describe, it, expect } from 'vitest'
import { buildNarrativePayload } from '../evaluate'

interface Row {
  entity_id: string
  entity_name: string | null
  insight_date: string
  ctr: number | null
  cost_per_result: number | null
  results: number | null
  spend: number | null
  impressions: number | null
  frequency_7d: number | null
}

function series(id: string, name: string, ctrs: number[], startDay = 1): Row[] {
  return ctrs.map((ctr, i) => ({
    entity_id: id,
    entity_name: name,
    insight_date: `2026-07-${String(startDay + i).padStart(2, '0')}`,
    ctr,
    cost_per_result: null,
    results: 2,
    spend: 80,
    impressions: 5000,
    frequency_7d: i === ctrs.length - 1 ? 1.2 : null,
  }))
}

function grouped(...lists: Row[][]): Map<string, Row[]> {
  const m = new Map<string, Row[]>()
  for (const list of lists) m.set(list[0].entity_id, list)
  return m
}

const HEALTHY = Array.from({ length: 21 }, () => 0.03)
const COLLAPSED = [...Array.from({ length: 14 }, () => 0.04), ...Array.from({ length: 7 }, () => 0.02)]

describe('buildNarrativePayload', () => {
  it('rolls overall verdict up to the worst campaign', () => {
    const p = buildNarrativePayload(
      grouped(series('a', 'Healthy', HEALTHY), series('b', 'Fatigued', COLLAPSED)),
      '2026-07-21',
    )
    expect(p.overall_verdict).toBe('alert')
  })

  it('orders campaigns worst-first so the reader leads with what needs action', () => {
    const p = buildNarrativePayload(
      grouped(series('a', 'Healthy', HEALTHY), series('b', 'Fatigued', COLLAPSED)),
      '2026-07-21',
    )
    expect(p.campaigns[0].campaign_name).toBe('Fatigued')
    expect(p.campaigns[0].verdict).toBe('alert')
    expect(p.campaigns[1].verdict).toBe('healthy')
  })

  it('says all-healthy in plain language when nothing is wrong', () => {
    const p = buildNarrativePayload(
      grouped(series('a', 'A', HEALTHY), series('b', 'B', HEALTHY)),
      '2026-07-21',
    )
    expect(p.overall_verdict).toBe('healthy')
    expect(p.headline).toContain('全部健康')
  })

  it('carries the last 7 raw CTRs for the see-it-yourself strip', () => {
    const p = buildNarrativePayload(grouped(series('a', 'A', HEALTHY)), '2026-07-21')
    expect(p.campaigns[0].ctr_series).toHaveLength(7)
    expect(p.campaigns[0].ctr_series.at(-1)?.date).toBe('2026-07-21')
  })

  it('picks up the latest non-null frequency_7d from the sparse column', () => {
    const p = buildNarrativePayload(grouped(series('a', 'A', HEALTHY)), '2026-07-21')
    expect(p.campaigns[0].frequency_7d).toBe(1.2)
  })

  it('reports insufficient_history when every campaign is too new', () => {
    const short = series('a', 'A', Array.from({ length: 8 }, () => 0.03))
    const p = buildNarrativePayload(grouped(short), '2026-07-08')
    expect(p.overall_verdict).toBe('insufficient_history')
    expect(p.headline).toContain('历史还不够长')
  })

  it('sums 7-day spend and results for the header line', () => {
    const p = buildNarrativePayload(grouped(series('a', 'A', HEALTHY)), '2026-07-21')
    // 7 days × $80 spend, 7 days × 2 results.
    expect(p.campaigns[0].latest_spend_7d).toBe(560)
    expect(p.campaigns[0].latest_results_7d).toBe(14)
  })

  // ── Stopped campaigns (real incident: 5 stopped Oztop campaigns showed their
  //    pre-stop week as "近 7 天" spend. PM 2026-07-23) ────────────────────────

  it('marks a long-stopped campaign as paused with ZERO recent spend', () => {
    // Data ends 2026-07-08; evaluating as of 2026-07-21 (13 days later).
    const stopped = series('a', 'Stopped', Array.from({ length: 8 }, () => 0.03))
    const p = buildNarrativePayload(grouped(stopped), '2026-07-21')
    const c = p.campaigns[0]
    expect(c.verdict).toBe('paused')
    // The old bug: this showed $640 (its final 8 rows). Must be the REAL last
    // 7 calendar days — which contain nothing.
    expect(c.latest_spend_7d).toBe(0)
    expect(c.latest_results_7d).toBe(0)
    expect(c.headline).toContain('已停投')
  })

  it('does not let paused campaigns drag the account verdict or the count', () => {
    const stopped = series('a', 'Stopped', Array.from({ length: 8 }, () => 0.03))
    const live = series('b', 'Live', HEALTHY)
    const p = buildNarrativePayload(grouped(stopped, live), '2026-07-21')
    expect(p.overall_verdict).toBe('healthy')
    expect(p.headline).toContain('在投的 1 条广告全部健康')
    expect(p.headline).toContain('另 1 条已停投')
  })

  it('sorts paused campaigns to the bottom', () => {
    const stopped = series('a', 'Stopped', Array.from({ length: 8 }, () => 0.03))
    const live = series('b', 'Live', HEALTHY)
    const p = buildNarrativePayload(grouped(stopped, live), '2026-07-21')
    expect(p.campaigns[0].campaign_name).toBe('Live')
    expect(p.campaigns[1].verdict).toBe('paused')
  })

  it('flips to paused at exactly 3 full days without data (the boundary)', () => {
    // Data ends 2026-07-18, evaluated 2026-07-21 → 3 whole days missing → paused.
    // Locks the `<` comparison: a slip to `<=` or an off-by-one in the shift
    // would move this boundary and pass the other two (2-day / 13-day) tests.
    const atBoundary = series('a', 'Boundary', Array.from({ length: 18 }, () => 0.03))
    const p = buildNarrativePayload(grouped(atBoundary), '2026-07-21')
    expect(p.campaigns[0].verdict).toBe('paused')
  })

  it('says all-stopped, not "data accumulating", when every campaign is paused', () => {
    const stopped = series('a', 'Stopped', Array.from({ length: 8 }, () => 0.03))
    const p = buildNarrativePayload(grouped(stopped), '2026-07-21')
    expect(p.headline).toContain('都已停投')
    expect(p.headline).not.toContain('历史还不够长')
  })

  it('keeps a briefly-lagging campaign (2 days without data) judged, not paused', () => {
    // Data ends 2026-07-19, evaluating 2026-07-21 → within the 3-day grace.
    const lagging = series('a', 'Lagging', Array.from({ length: 19 }, () => 0.03))
    const p = buildNarrativePayload(grouped(lagging), '2026-07-21')
    expect(p.campaigns[0].verdict).not.toBe('paused')
  })

  it('windows 近7天 by calendar days, not by last-7-rows', () => {
    // 19 daily rows ending 2026-07-19, evaluated as of 2026-07-21: the real
    // last-7-calendar-day window (7/15–7/21) holds only 5 data days.
    const lagging = series('a', 'Lagging', Array.from({ length: 19 }, () => 0.03))
    const p = buildNarrativePayload(grouped(lagging), '2026-07-21')
    expect(p.campaigns[0].latest_spend_7d).toBe(400)  // 5 × $80, not 7 × $80
  })
})

/**
 * 没在花钱的广告不能判「健康」（2026-12-04）：广告组到期后每天仍有 0 花费的行，
 * 3 天停投规则永远不触发，体检连续说「全部健康」。
 */
describe('没在花钱的广告', () => {
  /** n 天，最后一天 endDay（7 月）；最后 zeroDays 天花费为 0（行还在）。 */
  function withZeroTail(id: string, name: string, endDay: number, n: number, zeroDays: number): Row[] {
    return series(id, name, Array.from({ length: n }, () => 0.03), endDay - n + 1)
      .map((r, i) => (i >= n - zeroDays ? { ...r, spend: 0, results: 0, impressions: 0, ctr: null } : r))
  }

  it('评估日没花钱、但还没到停投 → 留意，标题写最后花钱那天，不开处方', () => {
    const p = buildNarrativePayload(grouped(withZeroTail('a', 'Expired', 21, 21, 2)), '2026-07-21')
    const c = p.campaigns[0]
    expect(c.verdict).toBe('watch')
    expect(c.headline).toBe('2026-07-19 之后没再花钱（到期、付款问题或被停，先查原因）')
    expect(c.prescription).toBeNull()
  })

  it('真报警（冷启动花超）不被降成留意，标题后面补上没再花钱', () => {
    // 8 天历史（不够基线）；前 7 天每天花 80、0 个主结果，评估日花 0；目标单次 100 → 冷启动报警线 200。
    const rows = withZeroTail('a', 'ColdOver', 21, 8, 1).map(r => ({ ...r, primary_results: 0 }))
    const c = buildNarrativePayload(grouped(rows), '2026-07-21', undefined, null, 100).campaigns[0]
    expect(c.verdict).toBe('alert')
    expect(c.headline).toContain('冷启动按目标成本判')
    expect(c.headline).toContain('；2026-07-20 之后没再花钱（到期、付款问题或被停，先查原因）')
  })

  it('给客户看的标题里不出现「欠费」', () => {
    const p = buildNarrativePayload(grouped(withZeroTail('a', 'A', 21, 21, 2)), '2026-07-21')
    expect(JSON.stringify([p.headline, p.campaigns.map(c => c.headline)])).not.toContain('欠费')
  })

  it('所有没停投的都没在花钱 → 整体报警「广告全停了」', () => {
    const p = buildNarrativePayload(
      grouped(withZeroTail('a', 'A', 21, 21, 2), withZeroTail('b', 'B', 21, 21, 1)),
      '2026-07-21',
    )
    expect(p.overall_verdict).toBe('alert')
    expect(p.headline).toBe('广告全停了：最后花钱是 2026-07-20，先查是到期、付款问题还是被停；如果是你主动停的，可以忽略')
    expect(p.headline).not.toContain('健康')
  })

  it('还有一条在花钱 → 不报「全停了」，没花钱那条单独标留意', () => {
    const p = buildNarrativePayload(grouped(withZeroTail('a', 'A', 21, 21, 2), series('b', 'Live', HEALTHY)), '2026-07-21')
    expect(p.overall_verdict).toBe('watch')
    expect(p.headline).not.toContain('全停了')
    expect(p.campaigns.find(c => c.campaign_name === 'Live')?.verdict).toBe('healthy')
  })

  it('已停投（3 天没行）的不算进「全停了」，原样说都已停投', () => {
    const stopped = series('a', 'Stopped', Array.from({ length: 8 }, () => 0.03))
    const p = buildNarrativePayload(grouped(stopped), '2026-07-21')
    expect(p.overall_verdict).toBe('insufficient_history')
    expect(p.headline).toContain('都已停投')
  })

  it('一直 0 花费的也算没在花钱', () => {
    const p = buildNarrativePayload(grouped(withZeroTail('a', 'Never', 21, 5, 5)), '2026-07-21')
    expect(p.campaigns[0].headline).toContain('一直没花钱')
    expect(p.headline).toContain('广告全停了：最近一直没花钱')
  })
})

/**
 * 回放（2026-12-04）：唯一在投系列的广告组 11-19 到期、之后再没有替补。数据库是替身，
 * 形状照事故描述：11-19 前每天在花，11-20 起花费 0。两种可能都回放——0 花费的行还在 / 行没有了。
 */
describe('回放：11-18 ~ 11-24 的体检', () => {
  const novRows = (zeroRowsKept: boolean): Row[] => Array.from({ length: 24 }, (_, i) => i + 1)
    .filter(d => d <= 19 || zeroRowsKept)
    .map(d => ({
      entity_id: 'c1', entity_name: 'Live campaign', insight_date: `2026-11-${String(d).padStart(2, '0')}`,
      ctr: d <= 19 ? 0.03 : null, cost_per_result: null, results: d <= 19 ? 2 : 0,
      spend: d <= 19 ? 80 : 0, impressions: d <= 19 ? 5000 : 0, frequency_7d: null,
    }))
  const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`

  it('0 花费的行还在：11-20 起每天都说广告全停了，不再说健康', () => {
    for (let d = 20; d <= 24; d++) {
      const p = buildNarrativePayload(grouped(novRows(true).filter(r => r.insight_date <= day(d))), day(d))
      expect(p.overall_verdict).toBe('alert')
      expect(p.headline).toBe('广告全停了：最后花钱是 2026-11-19，先查是到期、付款问题还是被停；如果是你主动停的，可以忽略')
    }
  })

  it('行没有了：前两天说全停了，第 3 天起按原规则说都已停投', () => {
    const rows = novRows(false)
    expect(buildNarrativePayload(grouped(rows), day(20)).headline).toContain('广告全停了')
    expect(buildNarrativePayload(grouped(rows), day(21)).headline).toContain('广告全停了')
    for (let d = 22; d <= 24; d++) expect(buildNarrativePayload(grouped(rows), day(d)).headline).toContain('都已停投')
  })

  it('11-18、11-19 当天确实在花钱，仍按原来的体检判，不说停了', () => {
    for (const d of [18, 19]) {
      const p = buildNarrativePayload(grouped(novRows(true).filter(r => r.insight_date <= day(d))), day(d))
      expect(p.headline).not.toContain('停')
    }
  })
})

/**
 * 评估日从「UTC 的昨天」改成「广告账户时区的昨天」之后（2026-09-24），
 * PAUSED_AFTER_DAYS = 3 的行为必须原样不变。
 *
 * 为什么要单独钉：修之前取数窗口和评估日**都**按 UTC 算，两边同步偏移所以停投判定
 * 是对的（实测 2026-09-22 那天 7 条广告里 2 条判 paused，它俩最后花钱都是 09-16，
 * 确是真停投）。这次把评估日往后挪一天，如果数据侧没有同样挪，这个平衡就会被打破，
 * 在投广告会被误判成停投——那正是 PM 2026-09-24 授权的自动收放回路最贵的错误方向。
 */
describe('评估日改按账户时区之后的停投判定', () => {
  /** 连续 n 天、最后一天是 endDay 的日数据（9 月）。 */
  function daysEnding(id: string, name: string, endDay: number, n: number): Row[] {
    return Array.from({ length: n }, (_, i) => ({
      entity_id: id,
      entity_name: name,
      insight_date: `2026-09-${String(endDay - n + 1 + i).padStart(2, '0')}`,
      ctr: 0.03,
      cost_per_result: null,
      results: 2,
      spend: 80,
      impressions: 5000,
      frequency_7d: i === n - 1 ? 1.2 : null,
    }))
  }

  const NZ_DAY  = '2026-09-23'   // 奥克兰账户的「昨天」（cron 17:00 UTC 触发时）
  const UTC_DAY = '2026-09-22'   // 同一刻 UTC 的「昨天」——修复前用的那一天

  it('在投广告：数据和评估日一起前移一天，仍然判在投，而且看得到最新那一天', () => {
    const live = buildNarrativePayload(grouped(daysEnding('a', 'Live', 23, 21)), NZ_DAY)
    expect(live.campaigns[0].verdict).not.toBe('paused')
    expect(live.campaigns[0].ctr_series.at(-1)?.date).toBe('2026-09-23')

    // 修复前：同一批数据按 UTC 的昨天评估，09-23 那天存了也看不到。
    const stale = buildNarrativePayload(grouped(daysEnding('a', 'Live', 23, 21)), UTC_DAY)
    expect(stale.campaigns[0].ctr_series.at(-1)?.date).toBe('2026-09-22')
  })

  it('真停投的仍判停投：最后花钱 09-16，评估日 09-23（生产实测的那两条）', () => {
    const stopped = buildNarrativePayload(grouped(daysEnding('a', 'Stopped', 16, 10)), NZ_DAY)
    expect(stopped.campaigns[0].verdict).toBe('paused')
    expect(stopped.campaigns[0].headline).toContain('2026-09-16')
  })

  it('宽限期没被吃掉：数据比评估日晚 1 天 / 2 天都还不算停投，第 3 天才算', () => {
    const verdictFor = (lastDay: number) =>
      buildNarrativePayload(grouped(daysEnding('a', 'Lagging', lastDay, 20)), NZ_DAY).campaigns[0].verdict

    expect(verdictFor(22)).not.toBe('paused')   // 落后 1 天（某个账户当天还没写进来）
    expect(verdictFor(21)).not.toBe('paused')   // 落后 2 天
    expect(verdictFor(20)).toBe('paused')       // 落后 3 天 —— 边界仍在原处
  })
})
