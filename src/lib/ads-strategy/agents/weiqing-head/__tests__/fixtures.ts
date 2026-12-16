/**
 * 卫青 · 主脑测试共用的假数据。客户编号一律用测试编号，不点名任何真客户。
 */
import type { Diagnosis } from '../../../portfolio/diagnostics/types'
import type { QualifiedBlock } from '../../../portfolio/qualified-leads'
import type { ScorecardUnit } from '../../../portfolio/scorecard'
import type { ClientAdsFrame } from '../../../frame/client-frame'
import type { HeadFacts, PatrolView } from '../facts'
import type { AdsetSpendFacts, AdsetType } from '../progress'
import type { GoalCard, Measured } from '../types'

export const CLIENT = 'test-client-0001'
export const TODAY = '2026-12-15'
export const YESTERDAY = '2026-12-14'

export const ok = <T,>(value: T): Measured<T> => ({ ok: true, value })
export const no = <T,>(reason: string): Measured<T> => ({ ok: false, reason })

export function goal(over: Partial<GoalCard> = {}): GoalCard {
  return {
    id: 'g1',
    title: '12 月拿 60 个留资',
    status: 'active',
    metricKey: 'leads_count',
    metricLabel: '留资',
    baseline: 0,
    target: 60,
    periodStart: '2026-12-01',
    periodEnd: '2026-12-31',
    budget: 3000,
    budgetCurrency: 'NZD',
    ...over,
  }
}

export function diag(code: Diagnosis['code'], unitId: string, over: Partial<Diagnosis> = {}): Diagnosis {
  return {
    code,
    status: 'hit',
    title: `${code} 的结论`,
    units: [{ level: 'adset', id: unitId, name: `组 ${unitId}`, adAccountId: 'act_test' }],
    evidence: {},
    sample: [{ label: '近 7 天花费', value: 420 }],
    reasons: [],
    clientVisible: false,
    ...over,
  }
}

export function unit(id: string, over: Partial<ScorecardUnit> = {}): ScorecardUnit {
  return {
    adAccountId: 'act_test', level: 'adset', id, name: `组 ${id}`, role: 'acquisition' as ScorecardUnit['role'],
    spend: 100, resultType: 'lead', results: 5, costPerResult: 20, targetCost: 15, vsTarget: 'above', sampleGap: null, separate: null,
    ...over,
  }
}

export function qualifiedBlock(over: Partial<QualifiedBlock> = {}): QualifiedBlock {
  return {
    window: { start: '2026-11-15', end: YESTERDAY },
    observeDays: 14,
    configured: true,
    staleStageKeys: [],
    rows: [
      { id: 'a', name: '组 a', level: 'adset', stoppedLast7d: false, leads: 30, qualified: { total: 4 } as QualifiedBlock['rows'][number]['qualified'], followedNotQualified: 10, noFollowup: 6, observing: 10 },
      { id: 'b', name: '组 b', level: 'adset', stoppedLast7d: false, leads: 10, qualified: { total: 1 } as QualifiedBlock['rows'][number]['qualified'], followedNotQualified: 5, noFollowup: 2, observing: 2 },
    ],
    unattributedQualified: 3,
    ...over,
  }
}

/** 每天花 100，从 from 到 to（含） */
export function dailySpend(from: string, to: string, perDay = 100, skip: string[] = []): Record<string, number> {
  const out: Record<string, number> = {}
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10)
    if (!skip.includes(d)) out[d] = perDay
  }
  return out
}

/** 按组的每天花费：默认组 a、b 每天各 50（合计每天 100，跟全客户按系列的 dailySpend 对得上）。 */
export function adsetSpendFacts(from = '2026-11-05', to = YESTERDAY, perAdset: Record<string, number> = { a: 50, b: 50 }): AdsetSpendFacts {
  const byAdset: Record<string, Record<string, number>> = {}
  for (const [id, perDay] of Object.entries(perAdset)) byAdset[id] = dailySpend(from, to, perDay)
  return { from, to, byAdset }
}

/** 组的种类：默认 a、b 都是收表单的组，各在自己的系列下。 */
export function adsetTypes(over: Record<string, AdsetType> = {}): Record<string, AdsetType> {
  return { a: { campaignId: 'c-a', resultType: 'lead' }, b: { campaignId: 'c-b', resultType: 'lead' }, ...over }
}

/** 一个测试用的框（数是假的，跟任何真客户无关）。 */
export function frame(over: Partial<ClientAdsFrame> = {}): ClientAdsFrame {
  return {
    currency: 'NZD',
    monthlyCap: { amount: 8000, channels: ['meta', 'google_search', 'youtube'] },
    maxCostPerQualified: { amount: 300, judgedChannels: ['meta'] },
    noTouch: ['测试用：不许碰的一件事'],
    trialBudget: 0,
    aiActsInside: false,
    decidedBy: '测试',
    decidedOn: '2026-12-01',
    ...over,
  }
}

export function patrol(over: Partial<PatrolView> = {}): PatrolView {
  return {
    usable: true, date: YESTERDAY, note: null, completeness: 'complete',
    problems: [], opportunities: [], patrolCost: null, units: [], qualified: ok(qualifiedBlock()),
    ...over,
  }
}

export function facts(over: Partial<HeadFacts> = {}): HeadFacts {
  return {
    today: TODAY,
    dataThrough: YESTERDAY,
    goal: ok(goal()),
    resultsActual: ok(20),
    spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }),
    adsetSpend: ok(adsetSpendFacts()),
    adsetTypes: ok(adsetTypes()),
    frame: ok(null),
    currency: ok('NZD'),
    patrol: patrol(),
    zeroSpendDay: null,
    followup: null,
    ...over,
  }
}
