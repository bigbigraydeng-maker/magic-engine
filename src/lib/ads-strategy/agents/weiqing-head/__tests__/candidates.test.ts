/**
 * 卫青 · 主脑：候选清单只收巡察判「成立」的发现 + 主脑两条确定性检查，按固定先后排。
 */
import { describe, expect, it } from 'vitest'
import { buildCandidates, MAX_CANDIDATES, type CandidateInput } from '../candidates'
import { buildProgress } from '../progress'
import type { PatrolCostVerdict } from '../../patrol-cost'
import { TODAY, YESTERDAY, adsetSpendFacts, adsetTypes, dailySpend, diag, goal, ok, qualifiedBlock, unit } from './fixtures'

function progress(actual = 30) {
  return buildProgress({
    today: TODAY, dataThrough: YESTERDAY, goal: ok(goal()), resultsActual: ok(actual),
    spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }), currency: ok('NZD'),
    qualified: ok(qualifiedBlock()), patrolDate: YESTERDAY, patrolNote: null,
    adsetSpend: ok(adsetSpendFacts()), adsetTypes: ok(adsetTypes()), frame: ok(null),
  })
}

function input(over: Partial<CandidateInput> = {}): CandidateInput {
  return { problems: [], opportunities: [], patrolCost: null, units: [], progress: progress(), zeroSpendDay: null, followup: null, ...over }
}

const cost = (flags: PatrolCostVerdict['flags'], status: PatrolCostVerdict['status'] = 'ok'): PatrolCostVerdict =>
  ({ status, staleReason: null, flags, summaryLines: [] })

describe('候选清单', () => {
  it('🔴 只收「成立」的发现：判不了的（not_comparable）不捡', () => {
    const out = buildCandidates(input({ problems: [diag('D3', 'a'), diag('D3', 'b', { status: 'not_comparable' })] }))
    expect(out.map(c => c.id)).toEqual(['D3:a'])
  })

  it('固定先后：没花钱 > 花钱没结果 > 单次成本偏高 > 素材累了 > 目标落后 > 可以加力', () => {
    const out = buildCandidates(input({
      progress: progress(5),
      zeroSpendDay: YESTERDAY,
      problems: [diag('D2', 'c'), diag('D3', 'a')],
      opportunities: [diag('O3', 'd')],
      patrolCost: cost([{ adsetId: 'b', adsetName: '组 b', adAccountId: 'act_test', currency: 'NZD', rollingCpl: 21.4, targetCpl: 12, windowEnd: YESTERDAY }]),
    }))
    expect(out.map(c => c.code)).toEqual(['zero_spend', 'D3', 'cost_high', 'D2', 'goal_behind', 'O3'])
    expect(out.map(c => c.duty)).toEqual(['guard', 'guard', 'money', 'creative', 'money', 'money'])
  })

  it('🔴 单次成本灯是按客户主结果算的：组的结果种类就是主结果 → 名词跟着它写', () => {
    const out = buildCandidates(input({
      units: [unit('b', { resultType: 'messaging_started', targetCost: 9 })],
      patrolCost: cost([{ adsetId: 'b', adsetName: '组 b', adAccountId: 'act_test', currency: 'NZD', rollingCpl: 21.4, targetCpl: 12, windowEnd: YESTERDAY }]),
    }))
    expect(out[0].seen).toBe(`近 3 天每条开聊约 NZD 21.4，目标 NZD 12（截至 ${YESTERDAY}）`)
    expect(out[0].spend).toBe(100)
  })

  it('🔴 组的结果种类跟主结果不一样 / 判不了 → 这盏成本灯不捡（数字是按主结果算的，套不上这个组）', () => {
    const flag = { adsetId: 'b', adsetName: '组 b', adAccountId: 'act_test', currency: 'NZD', rollingCpl: 300, targetCpl: 40, windowEnd: YESTERDAY }
    for (const u of [
      unit('b', { resultType: 'messaging_started', targetCost: null, separate: 'result_type_differs' }),
      unit('b', { resultType: null, targetCost: null, separate: 'result_type_unknown' }),
      unit('b', { resultType: 'lead', targetCost: 9, separate: 'mixed_result_types' }),
    ]) {
      expect(buildCandidates(input({ units: [u], patrolCost: cost([flag]) }))).toEqual([])
    }
  })

  it('成绩单里没有这个组（比如预算在系列层）→ 照收，名词写「按主要结果算」', () => {
    const out = buildCandidates(input({
      patrolCost: cost([{ adsetId: 'z', adsetName: '组 z', adAccountId: 'act_test', currency: 'NZD', rollingCpl: 20, targetCpl: 9, windowEnd: YESTERDAY }]),
    }))
    expect(out[0].seen).toBe(`近 3 天按主要结果算的单次成本约 NZD 20，目标 NZD 9（截至 ${YESTERDAY}）`)
  })

  it('🔴 线索跟进率不到 80% → 列一条「线索没人跟进」，加钱类建议改口「先补跟进」；减钱、换素材的不改', () => {
    const followup = { unreadable: false, groups: [{ label: '组 a', count: 4 }], inWindow: 4, outsideWindow: 2, rateWithin24h: 0.5 }
    const out = buildCandidates(input({ followup, problems: [diag('D3', 'a')], opportunities: [diag('O3', 'd'), diag('O1', 'e')] }))
    const byCode = new Map(out.map(c => [c.code, c]))
    expect(out.map(c => c.code)).toEqual(['D3', 'followup_backlog', 'O1', 'O3'])
    expect(byCode.get('followup_backlog')).toMatchObject({
      seen: '近 7 天的广告线索里，超过 24 小时还没有员工联系的 4 人：AI 有没有给他们发过目录信没读到，先全算成需要员工打电话的 4 人；24 小时内跟进率 50%',
      suggestion: '员工今天在 CRM「今天要联系」里把这 4 个人打一遍',
    })
    expect(JSON.stringify(byCode.get('followup_backlog'))).not.toContain('组 a')
    expect(byCode.get('O3')?.suggestion).toContain('先补跟进，暂不建议加预算')
    expect(byCode.get('O1')?.suggestion).toContain('先补跟进，暂不建议加预算')
    expect(byCode.get('D3')?.suggestion).not.toContain('先补跟进')
  })

  it('跟进率够 / 没有积压 / 读不到 → 不加闸、不列跟进那条（读不到跟广告健康页一样不拦）', () => {
    for (const followup of [
      { unreadable: false, groups: [], inWindow: 1, outsideWindow: 0, rateWithin24h: 0.9 },
      { unreadable: false, groups: [], inWindow: 0, outsideWindow: 0, rateWithin24h: 0.3 },
      { unreadable: true, groups: [], inWindow: 0, outsideWindow: 0, rateWithin24h: null },
    ]) {
      const out = buildCandidates(input({ followup, opportunities: [diag('O3', 'd')] }))
      expect(out.find(c => c.code === 'O3')?.suggestion).not.toContain('先补跟进')
    }
    const backlog = buildCandidates(input({ followup: { unreadable: false, groups: [], inWindow: 1, outsideWindow: 0, rateWithin24h: 0.9 } }))
    expect(backlog.map(c => c.code)).toEqual(['followup_backlog'])
  })

  it('线索跟进：AI 已发目录信的不算要打电话的；全被 AI 接了、或只剩老积压 → 不列这一条（闸照旧按跟进率）', () => {
    const base = { unreadable: false, groups: [{ label: '组 a', count: 5 }], outsideWindow: 323, rateWithin24h: 0.35 }
    const split = buildCandidates(input({ followup: { ...base, inWindow: 11, aiCatalogue: 5 } })).find(c => c.code === 'followup_backlog')
    expect(split).toMatchObject({
      seen: '近 7 天的广告线索里，超过 24 小时还没有员工联系的 11 人：AI 已经发过目录信、在等回信的 5 人；需要员工打电话的 6 人；24 小时内跟进率 35%',
      suggestion: '员工今天在 CRM「今天要联系」里把这 6 个人打一遍',
    })
    expect(split?.seen).not.toContain('323')
    const allAi = buildCandidates(input({ followup: { ...base, inWindow: 3, aiCatalogue: 3 }, opportunities: [diag('O3', 'd')] }))
    expect(allAi.map(c => c.code)).toEqual(['O3'])
    expect(allAi[0].suggestion).toContain('先补跟进，暂不建议加预算')
    const onlyOld = buildCandidates(input({ followup: { ...base, inWindow: 0, aiCatalogue: 0 } }))
    expect(onlyOld.map(c => c.code)).toEqual([])
  })

  it('单次成本那块不新鲜（stale）→ 不出候选', () => {
    const out = buildCandidates(input({ patrolCost: cost([{ adsetId: 'b', adsetName: null, adAccountId: 'act_test', currency: null, rollingCpl: 20, targetCpl: 9, windowEnd: YESTERDAY }], 'stale') }))
    expect(out).toEqual([])
  })

  it('诊断自带人工任务 → 建议和直达链接用它的；没有就用固定菜单', () => {
    const out = buildCandidates(input({ problems: [
      diag('D7', 'x', { manualTask: { what: '授权断了', how: '去设置页重新连接', href: 'https://example.test/settings' } }),
      diag('D3', 'a'),
    ] }))
    expect(out[0]).toMatchObject({ code: 'D7', suggestion: '去设置页重新连接', href: 'https://example.test/settings' })
    expect(out[1].suggestion).toContain('只提议，不会自动动')
  })

  it('加钱类建议写明「加钱只认 PM 本人」', () => {
    const out = buildCandidates(input({ opportunities: [diag('O3', 'd')] }))
    expect(out[0].suggestion).toContain('加钱只认 PM 本人')
  })

  it('目标按节奏走 → 不出「目标落后」；同一编号只留一条', () => {
    const out = buildCandidates(input({ problems: [diag('D3', 'a'), diag('D3', 'a')] }))
    expect(out.map(c => c.id)).toEqual(['D3:a'])
  })

  it('同级按花费大的在前；最多给模型看 12 条', () => {
    const problems = Array.from({ length: 15 }, (_, i) => diag('D3', `u${i}`))
    const units = problems.map((_, i) => unit(`u${i}`, { spend: i * 10 }))
    const out = buildCandidates(input({ problems, units }))
    expect(out).toHaveLength(MAX_CANDIDATES)
    expect(out[0].id).toBe('D3:u14')
  })
})
