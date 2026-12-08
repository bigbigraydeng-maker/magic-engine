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
    expect(d).toMatchObject({ code: 'D3', status: 'not_comparable', notComparableReason: 'primary_result_unknown' })
    expect(d.autoPauseEligible).toBeUndefined()
  })

  it('同样设置的留资组行为不变：0 留资照常命中、可进自动暂停', () => {
    const [d] = run('LEAD_GENERATION', () => [], 'retargeting')
    expect(d.status).toBe('hit')
    expect(d.autoPauseEligible).toBeUndefined()
  })
})
