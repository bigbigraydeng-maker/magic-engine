/**
 * 卫青 · 主脑在客户框里挑「AI 自己做哪几件」（纯函数）。
 * 钉住：框没开 / 没目标卡一件不做；只做停组和减两成；加钱挪钱、新素材新受众不做；
 * 一天最多两处、最多停一个、停完至少留一个在投；只动预算在组上的、设置够新的、在投的组。
 */
import { describe, expect, it } from 'vitest'
import { ASK_FIRST_REASON, MONEY_UP_REASON, NOT_A_MOVE_REASON, planFrameActions, type LiveAdset, type LiveView, type PlanInput, type RecentAct } from '../act-plan'
import { liveFromRows, recentActsFromRuns } from '../act-live'
import type { HeadCandidate, RankOutcome } from '../types'
import { frame, goal, no, ok } from './fixtures'

const NOW = new Date('2026-12-14T18:40:00Z')
/** NOW 在新西兰已经是 12-15 早上 */
const TODAY = '2026-12-15'
const FRESH = '2026-12-14T12:30:00.000Z'

function cand(code: string, adsetId: string, over: Partial<HeadCandidate> = {}): HeadCandidate {
  return {
    id: `${code}:${adsetId}`, duty: 'guard', source: 'patrol_problem', code, priority: 4,
    targets: [{ level: 'adset', id: adsetId, name: `组 ${adsetId}` }],
    seen: '近 7 天花费 420', judgment: `${code} 的结论`, suggestion: '看一眼', spend: 420, href: null, ...over,
  }
}

function adset(id: string, over: Partial<LiveAdset> = {}): LiveAdset {
  return { id, adAccountId: 'act_test', status: 'ACTIVE', budgetLevel: 'abo', dailyBudgetMinor: 6000, capturedAt: FRESH, ...over }
}

function live(adsets: LiveAdset[], recentActs: RecentAct[] = []): LiveView {
  return { ok: true, adsets, recentActs }
}

function acted(adsetId: string, over: Partial<RecentAct> = {}): RecentAct {
  return { adsetId, kind: 'pause', status: 'succeeded', cycleDate: TODAY, createdAt: '2026-12-14T18:00:00.000Z', ...over }
}

function rank(ids: string[]): RankOutcome {
  return { method: 'model', picks: ids.map((candidateId, i) => ({ candidateId, rank: i + 1, why: 'x' })), model: 'm', usage: null, fallbackReason: null }
}

function input(over: Partial<PlanInput> = {}): PlanInput {
  const candidates = over.candidates ?? [cand('D3', 'a'), cand('cost_high', 'b')]
  return {
    frame: ok(frame({ aiActsInside: true })),
    goal: ok(goal()),
    candidates,
    rank: rank(candidates.map(c => c.id)),
    live: live([adset('a'), adset('b'), adset('c')]),
    now: NOW,
    today: TODAY,
    ...over,
  }
}

describe('整份不动手', () => {
  it('框没开「AI 自己做」→ 一件不做，写清只是提议', () => {
    const p = planFrameActions(input({ frame: ok(frame({ aiActsInside: false })) }))
    expect(p.actions).toEqual([])
    expect(p.blocked).toBe('框还没开「框里的事 AI 自己做」，下面只是提议')
  })

  it('没配框 / 框读不到 → 一件不做', () => {
    expect(planFrameActions(input({ frame: ok(null) })).blocked).toBe('这家客户还没定框，AI 不自己动手')
    expect(planFrameActions(input({ frame: no('boom') })).blocked).toContain('框读不到（boom）')
  })

  it('没有生效的目标卡 / 目标卡是草稿 → 一件不做', () => {
    expect(planFrameActions(input({ goal: no('没有目标卡') })).actions).toEqual([])
    expect(planFrameActions(input({ goal: ok(goal({ status: 'draft' })) })).blocked).toBe('目标卡还是草稿，AI 不自己动手')
  })

  it('广告组现状读不到 → 一件不做，写清原因', () => {
    const p = planFrameActions(input({ live: { ok: false, reason: '快照读不到' } }))
    expect(p.actions).toEqual([])
    expect(p.blocked).toContain('快照读不到')
  })

  it('今天没排出要做的事 → 什么都不挑，也不算「不动手」', () => {
    const p = planFrameActions(input({ rank: { method: 'none', picks: [], model: null, usage: null, fallbackReason: null } }))
    expect(p).toEqual({ blocked: null, actions: [], skipped: [] })
  })
})

describe('挑哪几件', () => {
  it('花钱没结果 → 停组；成本连续偏高 → 预算减两成（向上取整，不超两成）', () => {
    const p = planFrameActions(input({ live: live([adset('a'), adset('b', { dailyBudgetMinor: 3501 }), adset('c')]) }))
    expect(p.blocked).toBeNull()
    expect(p.actions.map(a => [a.no, a.kind, a.adsetId, a.beforeCents, a.afterCents])).toEqual([
      [1, 'pause', 'a', 6000, 0],
      [2, 'cut_budget', 'b', 3501, 2801],
    ])
    expect(p.actions[0].why).toBe('D3 的结论（近 7 天花费 420）')
  })

  it('加钱、挪钱不自己做（照旧等 PM）；新素材、新受众先问；别的不是动作', () => {
    const candidates = [cand('O3', 'a'), cand('D5', 'b'), cand('D2', 'c'), cand('D9', 'a', { id: 'D9:a' })]
    const p = planFrameActions(input({ candidates, rank: rank(candidates.map(c => c.id)) }))
    expect(p.actions).toEqual([])
    expect(p.skipped.map(s => s.reason)).toEqual([MONEY_UP_REASON, MONEY_UP_REASON, ASK_FIRST_REASON, NOT_A_MOVE_REASON])
  })

  it('建议指的组已经不在投（所在系列停了）→ 先说「不用动」，不说「等你定」', () => {
    const candidates = [cand('D5', 'gone')]
    const p = planFrameActions(input({ candidates, rank: rank(['D5:gone']), live: live([adset('gone', { status: 'CAMPAIGN_PAUSED' }), adset('b')]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped).toEqual([{ candidateId: 'D5:gone', target: '组 gone', reason: '这个组现在已经不在投（组或所在系列停了），这条不用动' }])
  })

  it('「已经不在投」只认够新的快照：快照太旧时不说「不用动」，照常说原因', () => {
    const candidates = [cand('D5', 'gone')]
    const p = planFrameActions(input({ candidates, rank: rank(['D5:gone']), live: live([adset('gone', { status: 'CAMPAIGN_PAUSED', capturedAt: '2026-12-12T00:00:00.000Z' }), adset('b')]) }))
    expect(p.skipped[0].reason).toBe(MONEY_UP_REASON)
  })

  it('建议里写了「加预算」的也算加钱，不做', () => {
    const c = cand('cost_high', 'b', { code: 'X1', suggestion: '可以加预算' })
    expect(planFrameActions(input({ candidates: [c], rank: rank([c.id]) })).skipped[0].reason).toBe(MONEY_UP_REASON)
  })

  it('只按排好的先后挑；没排上的候选不碰', () => {
    const candidates = [cand('D3', 'a'), cand('cost_high', 'b')]
    const p = planFrameActions(input({ candidates, rank: rank(['cost_high:b']) }))
    expect(p.actions.map(a => a.adsetId)).toEqual(['b'])
  })
})

describe('🔴 护栏', () => {
  it('停完至少还要有一个组在投（框里不许把广告全部关掉）', () => {
    const p = planFrameActions(input({ candidates: [cand('D3', 'a')], rank: rank(['D3:a']), live: live([adset('a')]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('最后一个在投的组')
  })

  it('一天最多停一个组', () => {
    const candidates = [cand('D3', 'a'), cand('D3', 'b')]
    const p = planFrameActions(input({ candidates, rank: rank(candidates.map(c => c.id)) }))
    expect(p.actions.map(a => a.adsetId)).toEqual(['a'])
    expect(p.skipped[0].reason).toBe('今天已经停了一个组，一天最多停一个')
  })

  it('一天最多动两处', () => {
    const candidates = [cand('cost_high', 'a'), cand('cost_high', 'b'), cand('cost_high', 'c')]
    const p = planFrameActions(input({ candidates, rank: rank(candidates.map(c => c.id)) }))
    expect(p.actions).toHaveLength(2)
    expect(p.skipped[0].reason).toContain('一天最多这么多')
  })

  it('同一个组一天只动一次', () => {
    const candidates = [cand('D3', 'a'), cand('cost_high', 'a')]
    const p = planFrameActions(input({ candidates, rank: rank(candidates.map(c => c.id)) }))
    expect(p.actions.map(a => a.kind)).toEqual(['pause'])
    expect(p.skipped[0].reason).toBe('这个组 36 小时内 AI 已经自己动过，先看效果')
  })

  it('预算挂在系列上 / 不在投 / 设置太旧 / 读不到预算 / 读不到这个组 → 不动', () => {
    const cases: Array<[LiveAdset[], string]> = [
      [[adset('a', { budgetLevel: 'cbo', dailyBudgetMinor: null }), adset('b')], '预算挂在系列上'],
      [[adset('a', { status: 'PAUSED' }), adset('b')], '不在投'],
      [[adset('a', { capturedAt: '2026-12-12T00:00:00.000Z' }), adset('b')], '没更新'],
      [[adset('a', { dailyBudgetMinor: 0 }), adset('b')], '读不到这个组的日预算'],
      [[adset('b')], '读不到这个组现在的设置'],
    ]
    for (const [adsets, why] of cases) {
      const p = planFrameActions(input({ candidates: [cand('D3', 'a')], rank: rank(['D3:a']), live: live(adsets) }))
      expect(p.actions).toEqual([])
      expect(p.skipped[0].reason).toContain(why)
    }
  })

  it('预算已经很低、再减等于停 → 不减，交给 PM', () => {
    const p = planFrameActions(input({ candidates: [cand('cost_high', 'a')], rank: rank(['cost_high:a']), live: live([adset('a', { dailyBudgetMinor: 110 }), adset('b')]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('再减等于停')
  })

  it('涉及不止一个组（或不是组）→ 不做', () => {
    const c = cand('D3', 'a', { targets: [{ level: 'adset', id: 'a', name: null }, { level: 'adset', id: 'b', name: null }] })
    expect(planFrameActions(input({ candidates: [c], rank: rank([c.id]) })).skipped[0].reason).toContain('不是单独一个广告组')
    const camp = cand('D3', 'x', { targets: [{ level: 'campaign', id: 'x', name: null }] })
    expect(planFrameActions(input({ candidates: [camp], rank: rank([camp.id]) })).skipped[0].reason).toContain('不是单独一个广告组')
  })
})

describe('🔴 跨轮也算（同一天第二轮、昨天刚动过的）', () => {
  it('今天早些时候已经停过一个 → 这一轮不再停', () => {
    const p = planFrameActions(input({ candidates: [cand('D3', 'b')], rank: rank(['D3:b']), live: live([adset('a'), adset('b'), adset('c')], [acted('a')]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toBe('今天已经停了一个组，一天最多停一个')
  })

  it('今天已经交过两单 → 这一轮一处都不动', () => {
    const recent = [acted('x', { kind: 'cut_budget' }), acted('y', { kind: 'cut_budget' })]
    const p = planFrameActions(input({ candidates: [cand('cost_high', 'b')], rank: rank(['cost_high:b']), live: live([adset('a'), adset('b')], recent) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('一天最多这么多')
  })

  it('内核拒了、被顶掉的单不算动过', () => {
    const recent = [acted('a', { status: 'denied' }), acted('b', { status: 'superseded' })]
    const p = planFrameActions(input({ live: live([adset('a'), adset('b'), adset('c')], recent) }))
    expect(p.actions.map(a => a.adsetId)).toEqual(['a', 'b'])
  })

  it('等你批、出错的单也按动过算（宁可少做）', () => {
    const p = planFrameActions(input({ candidates: [cand('D3', 'b')], rank: rank(['D3:b']), live: live([adset('a'), adset('b'), adset('c')], [acted('a', { status: 'pending_approval' })]) }))
    expect(p.skipped[0].reason).toBe('今天已经停了一个组，一天最多停一个')
  })

  it('昨天那份早报刚动过的组（36 小时内）不再动', () => {
    const recent = [acted('b', { kind: 'cut_budget', cycleDate: '2026-12-14', createdAt: '2026-12-13T19:00:00.000Z' })]
    const p = planFrameActions(input({ candidates: [cand('cost_high', 'b')], rank: rank(['cost_high:b']), live: live([adset('a'), adset('b')], recent) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('36 小时内 AI 已经自己动过')
  })

  it('超过 36 小时的旧单不拦', () => {
    const recent = [acted('b', { kind: 'cut_budget', cycleDate: '2026-12-13', createdAt: '2026-12-12T19:00:00.000Z' })]
    const p = planFrameActions(input({ candidates: [cand('cost_high', 'b')], rank: rank(['cost_high:b']), live: live([adset('a'), adset('b')], recent) }))
    expect(p.actions.map(a => a.adsetId)).toEqual(['b'])
  })

  it('36 小时内停过的组，快照还没跟上显示在投，也按不在投算 → 不把最后一个停掉', () => {
    const recent = [acted('a', { cycleDate: '2026-12-14', createdAt: '2026-12-13T19:00:00.000Z' })]
    const p = planFrameActions(input({ candidates: [cand('D3', 'b')], rank: rank(['D3:b']), live: live([adset('a'), adset('b')], recent) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('最后一个在投的组')
  })

  it('设置超过 36 小时没更新的「在投」组不算还在投', () => {
    const p = planFrameActions(input({ candidates: [cand('D3', 'a')], rank: rank(['D3:a']), live: live([adset('a'), adset('b', { capturedAt: '2026-12-12T00:00:00.000Z' })]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('最后一个在投的组')
  })
})

describe('🔴 这条建议本身不让动', () => {
  it('巡察标了「只提醒、不自动停」的组不停', () => {
    const c = cand('D3', 'a', { autoPauseEligible: false })
    const p = planFrameActions(input({ candidates: [c], rank: rank([c.id]) }))
    expect(p.actions).toEqual([])
    expect(p.skipped[0].reason).toContain('只提醒、不自动停')
  })

  it('巡察没表态 / 表态能停 → 照常停', () => {
    for (const over of [{}, { autoPauseEligible: true }]) {
      const c = cand('D3', 'a', over)
      expect(planFrameActions(input({ candidates: [c], rank: rank([c.id]) })).actions.map(a => a.adsetId)).toEqual(['a'])
    }
  })

  it('框里「不许碰」写到这个组（按编号或名字）→ 不动', () => {
    for (const entry of ['品牌词组 b 不许碰', '「组 b」不许动']) {
      const p = planFrameActions(input({ frame: ok(frame({ aiActsInside: true, noTouch: [entry] })), candidates: [cand('cost_high', 'b')], rank: rank(['cost_high:b']) }))
      expect(p.actions).toEqual([])
      expect(p.skipped[0].reason).toBe('框里「不许碰」写到了这个组，AI 不动')
    }
  })
})

describe('读回来的东西', () => {
  const row = (id: string, status: string, captured: string, reason = 'daily') => ({
    entity_id: id, ad_account_id: 'act_test', effective_status: status, budget_level: 'abo', daily_budget_minor: 6000, capture_reason: reason, captured_at: captured,
  })

  it('每个组取最新一条；最新一条是「消失了」的组去掉', () => {
    const v = liveFromRows([
      row('a', 'ACTIVE', '2026-12-14T12:30:00.000Z'),
      row('a', 'PAUSED', '2026-12-13T12:30:00.000Z'),
      row('b', 'ACTIVE', '2026-12-13T09:00:00.000Z'),
      row('gone', 'ACTIVE', '2026-12-14T12:30:00.000Z', 'disappeared'),
      row('gone', 'ACTIVE', '2026-12-13T12:30:00.000Z'),
    ])
    expect(v.map(a => [a.id, a.status]).sort()).toEqual([['a', 'ACTIVE'], ['b', 'ACTIVE']])
  })

  it('同一轮没变的组不会再写快照：只要它自己最新那条够新就算在投', () => {
    const adsets = liveFromRows([row('a', 'ACTIVE', '2026-12-14T12:30:00.000Z', 'changed'), row('b', 'ACTIVE', '2026-12-14T02:00:00.000Z')])
    const p = planFrameActions(input({ candidates: [cand('D3', 'a')], rank: rank(['D3:a']), live: live(adsets) }))
    expect(p.actions.map(a => a.adsetId)).toEqual(['a'])
  })

  it('主脑交过的单：认出组、种类、哪天；认不出的丢掉', () => {
    const acts = recentActsFromRuns([
      { action_key: 'ads.pause_unit', input: { cycle_date: TODAY, adset_id: 'a' }, status: 'succeeded', created_at: 't1' },
      { action_key: 'ads.cut_unit_budget', input: { adset_id: 'b' }, status: 'running', created_at: 't2' },
      { action_key: 'ads.scale_unit_budget', input: { adset_id: 'c' }, status: 'succeeded', created_at: 't3' },
      { action_key: 'ads.pause_unit', input: null, status: 'succeeded', created_at: 't4' },
    ])
    expect(acts).toEqual([
      { adsetId: 'a', kind: 'pause', status: 'succeeded', cycleDate: TODAY, createdAt: 't1' },
      { adsetId: 'b', kind: 'cut_budget', status: 'running', cycleDate: null, createdAt: 't2' },
    ])
  })
})
