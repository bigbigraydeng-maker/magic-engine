import { describe, it, expect } from 'vitest'
import type { AudienceLedger } from '../types'
import {
  money,
  performanceLines,
  suggestedTestDailyBudget,
  buildModelFacts,
  validateProposals,
  formatWeeklyMessage,
  PROPOSAL_ENDING,
  type WeeklyContext,
  type WeeklyUnitInput,
  type ValidatedProposals,
} from '../weekly-proposal'

function ledger(): AudienceLedger {
  return {
    clientId: 'c',
    asOfDate: '2026-03-15',
    accounts: ['act_100'],
    spendingAccounts: ['act_100'],
    audiences: [
      {
        id: 'aud_l',
        name: '相似一号',
        adAccountId: 'act_100',
        kind: 'lookalike',
        subtype: 'LOOKALIKE',
        size: 20000,
        deliverable: true,
        deliveryNote: null,
        ageDays: 30,
        retentionDays: null,
        updatedAt: null,
        updatedDaysAgo: null,
        seedIds: ['aud_p'],
        includedBy: [],
        excludedBy: [],
        registered: false,
        registryStage: null,
        registryExclusion: false,
      },
      {
        id: 'aud_p',
        name: '填表池子',
        adAccountId: 'act_100',
        kind: 'pool',
        subtype: 'CUSTOM',
        size: null,
        deliverable: true,
        deliveryNote: null,
        ageDays: 60,
        retentionDays: null,
        updatedAt: null,
        updatedDaysAgo: null,
        seedIds: [],
        includedBy: [],
        excludedBy: [],
        registered: false,
        registryStage: null,
        registryExclusion: false,
      },
    ],
    adsets: [
      {
        id: 'as_1',
        name: '组一',
        adAccountId: 'act_100',
        spend30d: 900,
        lastSpendDay: '2026-03-14',
        active: true,
        optimizationGoal: 'LEAD_GENERATION',
        findGoal: '表单数量最多',
        destinationType: 'ON_AD',
        includedAudienceIds: [],
        excludedAudienceIds: [],
        advantageAudience: 1,
      },
    ],
    signals: {
      mode: 'live',
      tiers: [{ eventName: 'tier_one', count30d: 300, lastDay: '2026-03-14' }],
      jobMissedDays: [],
    },
    registryCount: 0,
    detailsStatus: 'ok',
    snapshotCapturedAt: null,
    caveats: [],
  }
}

function unit(over: Partial<WeeklyUnitInput> & { id: string }): WeeklyUnitInput {
  return {
    name: null,
    lastWeekSpend: 100,
    resultType: 'lead',
    leads30d: 10,
    qualified30d: 5,
    spend30d: 500,
    ...over,
  }
}

function ctx(units: WeeklyUnitInput[], qualifiedConfigured = true): WeeklyContext {
  return { clientLabel: '客户甲', weekLabel: '3/9–3/15', qualifiedConfigured, units }
}

describe('money', () => {
  it('rounds and formats with thousands separator', () => {
    expect(money(1234.6)).toBe('$1,235')
  })
})

describe('performanceLines', () => {
  it('says 样本不够 when qualified30d is 2', () => {
    const lines = performanceLines(ctx([unit({ id: 'u1', qualified30d: 2 })]))
    expect(lines[0]).toContain('样本不够')
    expect(lines[0]).not.toContain('每个合格客人花 $')
  })

  it('computes cost per qualified when qualified30d is 6', () => {
    const lines = performanceLines(ctx([unit({ id: 'u1', qualified30d: 6, spend30d: 600 })]))
    expect(lines[0]).toContain('每个合格客人花 $100')
  })

  it('skips qualified judgement for resultType null', () => {
    const lines = performanceLines(ctx([unit({ id: 'u1', resultType: null })]))
    expect(lines[0]).toContain('不按合格客人判')
    expect(lines[0]).not.toContain('每个合格客人花 $')
  })

  it('mentions unconfigured qualified when qualifiedConfigured is false', () => {
    const lines = performanceLines(ctx([unit({ id: 'u1' })], false))
    expect(lines[0]).toContain('客户还没定合格客人怎么算')
  })

  it('skips units with no spend last week and last 30 days', () => {
    const lines = performanceLines(
      ctx([
        unit({ id: 'u1', lastWeekSpend: 0, spend30d: 0 }),
        unit({ id: 'u2', lastWeekSpend: 50 }),
      ]),
    )
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('u2')
  })
})

describe('suggestedTestDailyBudget', () => {
  it('returns 10 for 350 last week spend', () => {
    expect(
      suggestedTestDailyBudget([
        unit({ id: 'u1', lastWeekSpend: 350 }),
        unit({ id: 'u2', lastWeekSpend: 0 }),
      ]),
    ).toBe(10)
  })

  it('returns null when all zero', () => {
    expect(suggestedTestDailyBudget([unit({ id: 'u1', lastWeekSpend: 0 })])).toBeNull()
  })
})

describe('validateProposals', () => {
  const refs = new Set(['aud_l', 'aud_p', 'as_1', 'signal:tier_one'])
  const facts = buildModelFacts(ledger(), [])

  it('keeps a valid proposal citing aud_l with 300 in why', () => {
    const raw = JSON.stringify({
      proposals: [{ audience: '相似一号', why: '回报有 300 条', test: '单开一个组', refs: ['aud_l'] }],
    })
    const r = validateProposals(raw, refs, facts)
    expect(r.kept).toHaveLength(1)
    expect(r.status).toBe('used')
  })

  it('drops a proposal citing a ghost ref', () => {
    const raw = JSON.stringify({
      proposals: [{ audience: 'x', why: 'y', test: 'z', refs: ['aud_ghost'] }],
    })
    const r = validateProposals(raw, refs, facts)
    expect(r.dropped).toBe(1)
    expect(r.status).toBe('all_dropped')
  })

  it('drops a proposal with a number not in facts', () => {
    const raw = JSON.stringify({
      proposals: [{ audience: 'x', why: '有 7777 个', test: 'z', refs: ['aud_l'] }],
    })
    const r = validateProposals(raw, refs, facts)
    expect(r.dropped).toBe(1)
  })

  it('returns unreadable for null', () => {
    expect(validateProposals(null, refs, facts).status).toBe('unreadable')
  })

  it('returns unreadable for non-JSON text', () => {
    expect(validateProposals('sorry', refs, facts).status).toBe('unreadable')
  })

  it('returns used with empty kept for empty proposals', () => {
    const r = validateProposals('{"proposals":[]}', refs, facts)
    expect(r.status).toBe('used')
    expect(r.kept).toHaveLength(0)
  })

  it('limits kept to WEEKLY_MAX_PROPOSALS', () => {
    const raw = JSON.stringify({
      proposals: [
        { audience: 'a', why: 'b', test: 'c', refs: ['aud_l'] },
        { audience: 'a', why: 'b', test: 'c', refs: ['aud_p'] },
        { audience: 'a', why: 'b', test: 'c', refs: ['as_1'] },
      ],
    })
    const r = validateProposals(raw, refs, facts)
    expect(r.kept).toHaveLength(2)
  })
})

describe('formatWeeklyMessage', () => {
  const baseCtx = ctx([unit({ id: 'u1', lastWeekSpend: 350, qualified30d: 6, spend30d: 600 })])

  it('ends with the proposal ending', () => {
    const proposals: ValidatedProposals = { kept: [], dropped: 0, status: 'skipped' }
    const text = formatWeeklyMessage({ ctx: baseCtx, ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text.endsWith(PROPOSAL_ENDING)).toBe(true)
  })

  it('mentions unreadable model', () => {
    const proposals: ValidatedProposals = { kept: [], dropped: 0, status: 'unreadable' }
    const text = formatWeeklyMessage({ ctx: baseCtx, ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text).toContain('这周模型读不到')
  })

  it('renders a kept proposal with ref label and budget', () => {
    const proposals: ValidatedProposals = {
      kept: [{ audience: '相似一号', why: '回报有 300 条', test: '单开一个组', refs: ['aud_l'] }],
      dropped: 0,
      status: 'used',
    }
    const text = formatWeeklyMessage({ ctx: baseCtx, ledger: ledger(), breakpoints: [], proposals, budget: 10 })
    expect(text).toContain('名单「相似一号」')
    expect(text).toContain('建议日预算：$10')
  })

  it('budget sits on its own line (model text ending in 。 never becomes 。，)', () => {
    const proposals: ValidatedProposals = {
      kept: [{ audience: '相似一号', why: '回报有 300 条。', test: '单开一个组。', refs: ['aud_l'] }],
      dropped: 0,
      status: 'used',
    }
    const text = formatWeeklyMessage({ ctx: baseCtx, ledger: ledger(), breakpoints: [], proposals, budget: 10 })
    expect(text).not.toContain('。，')
    expect(text).toContain('   怎么试：单开一个组。\n   建议日预算：$10')
  })

  it('a unit that spent nothing last week says so in words, not $0', () => {
    const stopped: WeeklyContext = { ...baseCtx, units: [unit({ id: 'u_stop', name: '停着的组', lastWeekSpend: 0, spend30d: 500 })] }
    const lines = performanceLines(stopped)
    expect(lines[0]).toContain('停着的组：上周没花钱。')
    expect(lines[0]).not.toContain('$0')
  })

  it('truncates long messages but keeps the ending last', () => {
    const many: WeeklyUnitInput[] = []
    for (let i = 0; i < 200; i += 1) {
      many.push(unit({ id: `u${i}`, name: `组${i}`, lastWeekSpend: 100 + i }))
    }
    const proposals: ValidatedProposals = { kept: [], dropped: 0, status: 'skipped' }
    const text = formatWeeklyMessage({ ctx: ctx(many), ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text.length).toBeLessThanOrEqual(3900)
    expect(text.endsWith(PROPOSAL_ENDING)).toBe(true)
  })
})
