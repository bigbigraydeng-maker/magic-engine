/**
 * D3 · 涨粉组（优化目标 PAGE_LIKES）只按涨了几个粉判，不按留资判。
 * 起因：涨粉组按留资数永远是 0；挂了暖池受众时会被判成「再营销」，旧口径会报「花钱没结果」并进自动暂停。
 * 广告组设置用真实 `GraphAdsetSettings` 经 `normalizeAdset` + `buildAccountContext` 构造（同 d3-scope.test）。
 */
import { describe, expect, it } from 'vitest'
import type { GraphAdsetSettings } from '@/lib/meta/entity-settings'
import { normalizeAdset, settingsHash, type EntitySnapshotRow } from '../../snapshot'
import type { RoleVerdict } from '../../roles'
import { buildAccountContext } from '../context'
import { diagnoseSpendNoResult } from '../d3-spend-no-result'
import type { AccountInput, DailyRow, DiagnosisInput } from '../types'

const CTX = { clientId: 'c', adAccountId: 'act_1', currency: 'NZD', sharedAccount: false }
const DATE = '2026-12-12'

function snap(g: GraphAdsetSettings): EntitySnapshotRow {
  const draft = normalizeAdset(CTX, g)
  return { ...draft, settings_hash: settingsHash(draft), capture_reason: 'daily', captured_at: `${DATE}T10:00:00Z` }
}

function adset(goal: string): GraphAdsetSettings {
  return {
    id: 'as_1', name: 'Followers NZ', campaign_id: 'camp_1', optimization_goal: goal,
    status: 'ACTIVE', effective_status: 'ACTIVE', targeting: {},
  }
}

type Actions = DailyRow['actions']

function dayRow(spend: number, actions: Actions, date: string): DailyRow {
  return {
    level: 'adset', entity_id: 'as_1', parent_id: 'camp_1', insight_date: date,
    spend, impressions: 1000, reach: 800, clicks: 40, leads: 0, messaging_conversations: 0,
    video_thruplays: null, actions,
  }
}

/** 连着 4 天每天花 $30（共 $120），每天的动作由 `actionsFor` 给。目标单次留资成本 $40 → D3 门槛 $80。 */
function run(goal: string, actionsFor: (i: number) => Actions, role?: RoleVerdict['role']) {
  const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']
  const account: AccountInput = {
    adAccountId: 'act_1', shared: false, timezone: 'Pacific/Auckland', currency: 'NZD',
    snapshots: [snap(adset(goal))], daily: days.map((d, i) => dayRow(30, actionsFor(i), d)),
    hourly: {}, hourlyError: null, latestCaptures: [], lastInsightDate: DATE,
  }
  const ctx = buildAccountContext(account, DATE)
  if (role) {
    const prev = ctx.roles.get('as_1')
    ctx.roles.set('as_1', { ...prev, role, confidence: 'high', reasons: [], retargetingAudienceIds: [] } as RoleVerdict)
  }
  const input: DiagnosisInput = {
    clientId: 'c', date: DATE, evaluatedAt: `${DATE}T20:00:00Z`,
    outcome: { leading: null, primary: 'lead', targetCostPerPrimary: 40, minPrimaryPerUnit: 5 },
    outcomeConfigured: true, messagingReferralAvailable: false, digestRecipients: [], accounts: [account],
  }
  return diagnoseSpendNoResult(ctx, input)
}

const likeRow = (n: number): Actions => [{ action_type: 'like', value: String(n) }, { action_type: 'page_engagement', value: '40' }]

describe('D3 · 涨粉组按涨粉判', () => {
  it('挂了暖池被判成再营销、0 留资但每天都在涨粉 → 不报（旧口径会报花钱没结果并进自动暂停）', () => {
    expect(run('PAGE_LIKES', () => likeRow(5), 'retargeting')).toEqual([])
  })

  it('冷流量（角色说不清）照样纳入：涨了粉 → 不报', () => {
    expect(run('PAGE_LIKES', () => likeRow(3))).toEqual([])
  })

  it('花到门槛、一个粉都没涨 → 命中，但只提醒，不进自动暂停', () => {
    const [d] = run('PAGE_LIKES', () => [{ action_type: 'page_engagement', value: '12' }], 'retargeting')
    expect(d).toMatchObject({ code: 'D3', status: 'hit', autoPauseEligible: false })
    expect(d.title).toContain('花钱没涨粉')
    expect(d.title).toContain('只提醒')
    expect(d.title).toContain('主页新增粉丝 0 个')
    expect(d.title).not.toContain('留资')
  })

  it('有一天动作数据读不到 → 判不了，不拿 0 顶', () => {
    const [d] = run('PAGE_LIKES', (i) => (i === 2 ? null : []))
    expect(d).toMatchObject({ code: 'D3', status: 'not_comparable', notComparableReason: 'missing_data' })
    expect(d.autoPauseEligible).toBeUndefined()
  })

  it('同样设置的留资组行为不变：0 留资照常命中、可进自动暂停', () => {
    const [d] = run('LEAD_GENERATION', () => [], 'retargeting')
    expect(d.status).toBe('hit')
    expect(d.autoPauseEligible).toBeUndefined()
  })
})

interface SetSpec { id: string; goal: string; actions: Actions }

/** 同一个系列里几个组，4 天每组每天花 $30；留资组都标成「再营销」（在 D3 管的范围里）。 */
function runMany(sets: SetSpec[], target: number | null) {
  const days = ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12']
  const account: AccountInput = {
    adAccountId: 'act_1', shared: false, timezone: 'Pacific/Auckland', currency: 'NZD',
    snapshots: sets.map(x => snap({ ...adset(x.goal), id: x.id, name: x.id })),
    daily: sets.flatMap(x => days.map(d => ({ ...dayRow(30, x.actions, d), entity_id: x.id }))),
    hourly: {}, hourlyError: null, latestCaptures: [], lastInsightDate: DATE,
  }
  const ctx = buildAccountContext(account, DATE)
  for (const x of sets) {
    if (x.goal === 'PAGE_LIKES') continue
    const prev = ctx.roles.get(x.id)
    ctx.roles.set(x.id, { ...prev, role: 'retargeting', confidence: 'high', reasons: [], retargetingAudienceIds: [] } as RoleVerdict)
  }
  const input: DiagnosisInput = {
    clientId: 'c', date: DATE, evaluatedAt: `${DATE}T20:00:00Z`,
    outcome: { leading: null, primary: 'lead', targetCostPerPrimary: target, minPrimaryPerUnit: 5 },
    outcomeConfigured: true, messagingReferralAvailable: false, digestRecipients: [], accounts: [account],
  }
  return diagnoseSpendNoResult(ctx, input)
}

describe('D3 · 涨粉组不混进留资那几句（子牙、魏征复审 12-09）', () => {
  const lead = (id: string): SetSpec => ({ id, goal: 'LEAD_GENERATION', actions: [] })
  const likesGroup: SetSpec = { id: 'as_pl', goal: 'PAGE_LIKES', actions: likeRow(4) }

  it('同系列两个留资组 → 标题带系列合计（对照）；系列里有涨粉组 → 不写系列合计，不把它的钱算进分母', () => {
    expect(runMany([lead('as_a'), lead('as_b')], 40)[0].title).toContain('系列合计')
    const hits = runMany([lead('as_a'), likesGroup], 40)
    expect(hits.map(d => d.units[0].id)).toEqual(['as_a'])
    expect(hits[0].title).not.toContain('系列合计')
  })

  it('没设目标单次成本：只有涨粉组 → 不报；有留资组 → 那句「判不了」只算留资组', () => {
    expect(runMany([likesGroup], null)).toEqual([])
    const [d] = runMany([lead('as_a'), likesGroup], null)
    expect(d).toMatchObject({ status: 'not_comparable', notComparableReason: 'target_cost_not_configured' })
    expect(d.units.map(u => u.id)).toEqual(['as_a'])
    expect(d.sample[0].value).toBe(1)
    expect(d.evidence.acquisition_spend).toBe(120)
  })
})
