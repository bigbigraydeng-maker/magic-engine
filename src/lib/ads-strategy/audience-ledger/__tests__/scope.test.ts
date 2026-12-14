/**
 * 台账只算客户自己的广告组（scope.ts，子牙复审 P1-1）：跟成绩单同一套按主页切法。
 * 主页编号用中性的 111 / 222，不写任何客户的真实编号。
 */
import { describe, expect, it } from 'vitest'
import type { AccountInput, DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import type { EntitySnapshotRow } from '@/lib/ads-strategy/portfolio/snapshot'
import { buildLedger } from '../build'
import { detectBreakpoints } from '../breakpoints'
import { applyLedgerScope, ledgerScopeFrom, type LedgerScope } from '../scope'
import { ledgerRefs } from '../build'
import { buildModelFacts } from '../weekly-proposal'
import { ACCT_JIA, ACCT_YI, examA } from './fixtures/exam-a'

const DATE = '2026-03-14'
const OWN = '111'
const OTHER = '222'

function snap(p: Partial<EntitySnapshotRow> & Pick<EntitySnapshotRow, 'level' | 'entity_id'>): EntitySnapshotRow {
  return {
    client_id: 'c', platform: 'meta', ad_account_id: ACCT_JIA, entity_name: p.entity_id, campaign_id: null, adset_id: null,
    status: 'ACTIVE', effective_status: 'ACTIVE', objective: null, optimization_goal: null, destination_type: null,
    budget_level: null, daily_budget_minor: null, lifetime_budget_minor: null, currency: 'NZD', bid_strategy: null,
    special_ad_categories: [], smart_promotion_type: null, included_audience_ids: [], excluded_audience_ids: [],
    advantage_audience: null, targeting_relaxation: null, targeting_summary: null, learning_stage: null, ad_studies: [],
    creative_video_ids: [], creative_page_id: null, account_status: null, disable_reason: null, timezone_name: null,
    audience_subtype: null, audience_count_lower: null, audience_rule_object_ids: [], audience_rule_events: [],
    audience_retention_days: null, audience_created_at: null, shared_account: false, settings_hash: 'h',
    capture_reason: 'daily', source_updated_time: null, captured_at: `${DATE}T10:00:00Z`,
    ...p,
  }
}
const adset = (id: string) => snap({ level: 'adset', entity_id: id, campaign_id: 'c1', optimization_goal: 'LEAD_GENERATION' })
const ad = (id: string, adsetId: string, page: string) =>
  snap({ level: 'ad', entity_id: id, adset_id: adsetId, campaign_id: 'c1', creative_page_id: page })
const FRESH = [{ level: 'ad', complete: true, skipped_shared: false, error: null, captured_at: `${DATE}T12:00:00Z` }]

function account(id: string, snapshots: EntitySnapshotRow[], extra: Partial<AccountInput> = {}): AccountInput {
  return {
    adAccountId: id, shared: false, timezone: 'Pacific/Auckland', currency: 'NZD', snapshots, daily: [], hourly: {},
    hourlyError: null, latestCaptures: FRESH, lastInsightDate: DATE, ...extra,
  }
}
function diag(accounts: AccountInput[], clientPageId: string | null = OWN): DiagnosisInput {
  return {
    clientId: 'c', date: DATE, evaluatedAt: '2026-03-15T00:00:00Z',
    outcome: { leading: 'lead', primary: 'lead', targetCostPerPrimary: 10, minPrimaryPerUnit: 5 },
    outcomeConfigured: true, messagingReferralAvailable: false, digestRecipients: [], clientPageId, accounts,
  }
}

describe('ledgerScopeFrom（跟成绩单同一套按主页切法）', () => {
  it('广告挂客户主页的组留下，挂别家主页的组切掉并记个数', () => {
    const acc = account(ACCT_JIA, [adset('as_1'), ad('ad_1', 'as_1', OWN), adset('as_x'), ad('ad_x', 'as_x', OTHER)])
    expect(ledgerScopeFrom(diag([acc]))[ACCT_JIA]).toEqual({ kind: 'own', adsetIds: ['as_1'], droppedOther: 1 })
  })

  it('登记在不止一个客户名下的账户 → shared', () => {
    const acc = account(ACCT_JIA, [adset('as_1')], { shared: true })
    expect(ledgerScopeFrom(diag([acc]))[ACCT_JIA]).toEqual({ kind: 'shared' })
  })

  it('广告快照没有抓取记录、核实不了 → unknown（不当成客户的）', () => {
    const acc = account(ACCT_JIA, [adset('as_1'), ad('ad_1', 'as_1', OWN)], { latestCaptures: [] })
    expect(ledgerScopeFrom(diag([acc]))[ACCT_JIA].kind).toBe('unknown')
  })

  it('不带 act_ 的账户编号也归到带 act_ 的键下', () => {
    const acc = account(ACCT_JIA.replace(/^act_/, ''), [adset('as_1'), ad('ad_1', 'as_1', OWN)])
    expect(Object.keys(ledgerScopeFrom(diag([acc])))).toEqual([ACCT_JIA])
  })
})

describe('applyLedgerScope', () => {
  const run = (scope: LedgerScope | null) => {
    const ledger = buildLedger(applyLedgerScope(examA(), scope))
    return { ledger, codes: detectBreakpoints(ledger).map(b => b.code) }
  }

  it('只留归属核实得了的组；切掉别家组时页头提醒名单可能混着别家的', () => {
    const { ledger } = run({
      [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2'], droppedOther: 1 },
      [ACCT_YI]: { kind: 'own', adsetIds: [], droppedOther: 0 },
    })
    expect(ledger.adsets.map(a => a.id).sort()).toEqual(['as_1', 'as_2'])
    expect(ledger.adsetScope).toBe('complete')
    expect(ledger.caveats.join('\n')).toContain('分不清是谁的')
  })

  it('共用账户整个不读：它的名单和组都不进台账', () => {
    const { ledger } = run({
      [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 0 },
      [ACCT_YI]: { kind: 'shared' },
    })
    expect(ledger.accounts).toEqual([ACCT_JIA])
    expect(ledger.audiences.some(a => a.adAccountId === ACCT_YI)).toBe(false)
    expect(ledger.caveats.join('\n')).toContain('登记在不止一个客户名下')
  })

  it('花钱的账户分不清哪些组是客户的 → 它的组不算，台账标 partial，B1、B3、B7 不判', () => {
    const { ledger, codes } = run({
      [ACCT_JIA]: { kind: 'unknown', detail: '广告层快照最近一轮没抓全或太旧' },
      [ACCT_YI]: { kind: 'own', adsetIds: [], droppedOther: 0 },
    })
    expect(ledger.adsets).toEqual([])
    expect(ledger.adsetScope).toBe('partial')
    expect(codes).not.toContain('B1')
    expect(codes).not.toContain('B3')
    expect(codes).not.toContain('B7')
    expect(ledger.caveats.join('\n')).toContain('这次不判')
  })

  it('读成绩单数据出错（scope = null）→ 一个组都不算，标 partial，页头说明', () => {
    const { ledger } = run(null)
    expect(ledger.adsets).toEqual([])
    expect(ledger.adsetScope).toBe('partial')
    expect(ledger.caveats.join('\n')).toContain('核实不了哪些广告组是这个客户的')
  })

  it('有账户不在归属结果里 → 当核实不了处理', () => {
    const { ledger } = run({ [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 0 } })
    expect(ledger.adsetScope).toBe('partial')
  })

  it('归属全核实、一个都没切 → 跟没切一样，八条断点照旧', () => {
    const { codes } = run({
      [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 0 },
      [ACCT_YI]: { kind: 'own', adsetIds: ['as_old'], droppedOther: 0 },
    })
    expect(codes).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
  })
})

describe('混着别家组的账户：名单要有证据才算客户的（子牙第二轮）', () => {
  const MIXED_JIA: LedgerScope = {
    [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 2 },
    [ACCT_YI]: { kind: 'own', adsetIds: ['as_old'], droppedOther: 0 },
  }

  it('没证据的名单标「分不清是谁的」：不算进 B3、不给模型、模型也不许引用；有证据的照算', () => {
    const ledger = buildLedger(applyLedgerScope(examA(), MIXED_JIA))
    // 填表池子被客户自己的组排除过 → 有证据；种子是它的三个相似人群跟着有证据；
    // 另一个相似人群（种子是看视频池子）和其余池子没有证据。乙账户没混别家组，一律不标。
    expect(ledger.audiences.filter(a => a.ownerUnverified).map(a => a.id).sort())
      .toEqual(['aud_lal_4', 'aud_pool_open', 'aud_pool_page', 'aud_pool_video'])
    const b3 = detectBreakpoints(ledger).find(b => b.code === 'B3')
    expect([...(b3?.refs ?? [])].sort()).toEqual(['aud_lal_1', 'aud_lal_2', 'aud_lal_3', 'aud_lal_b'])
    expect(ledgerRefs(ledger).has('aud_lal_4')).toBe(false)
    const facts: { audiences: { ref: string }[] } = JSON.parse(buildModelFacts(ledger, detectBreakpoints(ledger)))
    expect(facts.audiences.map(a => a.ref)).not.toContain('aud_lal_4')
    expect(facts.audiences.map(a => a.ref)).toContain('aud_lal_1')
  })

  it('ME 登记过的名单，在混着别家组的账户里也算客户的', () => {
    const input = examA()
    input.registry = [{ audienceId: 'aud_lal_4', ladderStage: 'converted', isExclusion: false, retired: false }]
    const ledger = buildLedger(applyLedgerScope(input, MIXED_JIA))
    expect(ledger.audiences.find(a => a.id === 'aud_lal_4')?.ownerUnverified).toBe(false)
  })

  it('账户里没切掉别家的组：名单一律不标', () => {
    const ledger = buildLedger(applyLedgerScope(examA(), {
      [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 0 },
      [ACCT_YI]: { kind: 'own', adsetIds: ['as_old'], droppedOther: 0 },
    }))
    expect(ledger.audiences.some(a => a.ownerUnverified)).toBe(false)
  })
})
