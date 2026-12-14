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
        ownerUnverified: false,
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
        ownerUnverified: false,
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
    adsetScope: 'complete',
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
    expect(text).toContain('这周模型没给出能读的回答')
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

describe('validateProposals 核对数字和出处（魏征复审）', () => {
  const refs = new Set(['aud_l', 'aud_p', 'as_1', 'signal:tier_one', 'ledger:accounts', 'ledger:registry'])
  const one = (p: Record<string, unknown>, l: AudienceLedger = ledger()) =>
    validateProposals(JSON.stringify({ proposals: [{ audience: 'x', test: '单开一个组', refs: ['aud_l'], ...p }] }), refs, buildModelFacts(l, []))

  it('千分位、「万」写法的真实人数照样放行（20,000 / 2万）', () => {
    expect(one({ why: '有 20,000 人' }).kept).toHaveLength(1)
    expect(one({ why: '约 2万 人' }).kept).toHaveLength(1)
  })

  it('编出来的效果数字丢掉（台账里没有 20、3 倍）', () => {
    expect(one({ why: '预计带来 20 个合格客人' }).dropped).toBe(1)
    expect(one({ why: '成本能降 3 倍' }).dropped).toBe(1)
  })

  it('名字、编号、日期里的数字不算放行依据：花费 900 可以，组名里没有的 1% 不行', () => {
    expect(one({ why: '那个组近 30 天花了 $900' }).kept).toHaveLength(1)
    expect(one({ audience: '做 1% 相似人群' }).dropped).toBe(1)
  })

  it('照抄名单名字时，名字里的数字不算模型写的数字', () => {
    const l = ledger()
    l.audiences[0].name = '相似 (1%) - 表单 90d'
    expect(one({ why: '照「相似 (1%) - 表单 90d」试' }, l).kept).toHaveLength(1)
  })

  it('中文数字、全角数字核对不了，整条丢掉', () => {
    expect(one({ why: '能带来两百个客人' }).dropped).toBe(1)
    expect(one({ why: '合格率百分之三十五' }).dropped).toBe(1)
    expect(one({ why: '约一万人' }).dropped).toBe(1)
    expect(one({ why: '有 ３００ 条' }).dropped).toBe(1)
  })

  it('平常说法里的「一个 / 一次 / 一群」不算中文数字', () => {
    expect(one({ why: '一次只变一个东西，只放这一群人', test: '单开一个组，用同一条素材' }).kept).toHaveLength(1)
  })

  it('日期要在台账里：回报最后一天放行，别的日子丢掉', () => {
    expect(one({ why: '回报最后一天是 2026-03-14' }).kept).toHaveLength(1)
    expect(one({ why: '从 2026-01-01 起' }).dropped).toBe(1)
  })

  it('只指回「广告账户 / 登记表」这种通用出处，等于凭空出一群人，丢掉', () => {
    expect(one({ audience: '喜欢出国旅游的兴趣人群', why: '看着像', refs: ['ledger:accounts'] }).dropped).toBe(1)
    expect(one({ why: '回报有 300 条', refs: ['signal:tier_one', 'ledger:registry'] }).kept).toHaveLength(1)
  })
})

describe('读不到 ≠ 没有（子牙、魏征复审）', () => {
  it('各组成绩整段读不到：消息写读不到，不写「没有花钱的组」', () => {
    const c: WeeklyContext = { ...ctx([]), unitsReadFailed: true }
    const proposals: ValidatedProposals = { kept: [], dropped: 0, status: 'skipped' }
    const text = formatWeeklyMessage({ ctx: c, ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text).toContain('这周各组成绩读不到')
    expect(text).not.toContain('都没有花钱的组')
  })

  it('合格客人那块读库出错：每组写读不到，不写「客户还没定」', () => {
    const lines = performanceLines({ ...ctx([unit({ id: 'u1', leads30d: null, qualified30d: null })], false), qualifiedReadFailed: true })
    expect(lines[0]).toContain('读不到')
    expect(lines[0]).not.toContain('客户还没定')
  })

  it('客户没定合格口径、客人数也没有：不写「带来 读不到 个客人」', () => {
    const lines = performanceLines(ctx([unit({ id: 'u1', leads30d: null, qualified30d: null })], false))
    expect(lines[0]).toContain('客户还没定合格客人怎么算')
    expect(lines[0]).not.toContain('读不到 个')
  })
})

describe('消息太长时保住提议、链接和结尾（魏征复审）', () => {
  it('先砍前两段；第三段、台账链接、结尾那句都在', () => {
    const many: WeeklyUnitInput[] = []
    for (let i = 0; i < 200; i += 1) many.push(unit({ id: `u${i}`, name: `组${i}`, lastWeekSpend: 100 + i }))
    const proposals: ValidatedProposals = {
      kept: [{ audience: '相似一号', why: '回报有 300 条', test: '单开一个组', refs: ['aud_l'] }],
      dropped: 0,
      status: 'used',
    }
    const url = 'https://example.test/ledger'
    const text = formatWeeklyMessage({ ctx: ctx(many), ledger: ledger(), breakpoints: [], proposals, budget: 10, ledgerUrl: url })
    expect(text.length).toBeLessThanOrEqual(3900)
    expect(text).toContain('三、本周想试')
    expect(text).toContain('1. 试：相似一号')
    expect(text).toContain(`完整台账：${url}`)
    expect(text).toContain('前面太长截断了')
    expect(text.endsWith(PROPOSAL_ENDING)).toBe(true)
  })
})

describe('第二轮：百分号、中文写的量，和台账自己的说法（魏征）', () => {
  const refs = new Set(['aud_l', 'aud_p', 'as_1', 'signal:tier_one'])
  const one = (why: string) =>
    validateProposals(JSON.stringify({ proposals: [{ audience: 'x', why, test: '单开一个组', refs: ['aud_l'] }] }), refs, buildModelFacts(ledger(), []))

  it.each(['合格率 60%', '预计多带来三位合格客人', '三组里都赢了', '比另外两份名单便宜', '上周多了十多个合格客人', '试过三次', '多一倍', '便宜一成'])(
    '核对不了的写法整条丢掉：%s', (why) => {
      // 60 恰好等于台账里某份名单建了的天数：百分号本身就该拦
      expect(one(why).dropped).toBe(1)
    },
  )

  it.each(['断点 B3 说它没人用', '过去 30 天没人用', '最近 7 天回报没断', '近 7 日回报没断', '第二档回报有 300 条', '这群人十分值得试', '照看过视频一半以上的人找的相似人群'])(
    '台账自己的说法不误杀：%s', (why) => {
      expect(one(why).kept).toHaveLength(1)
    },
  )
})

describe('台账看不全时消息里要说（子牙、魏征第二轮）', () => {
  const skipped: ValidatedProposals = { kept: [], dropped: 0, status: 'skipped' }

  it('台账不全：标题下面就写 B1、B3、B7 没判；提议段写不请模型；不说「没发现断点」', () => {
    const l: AudienceLedger = { ...ledger(), adsetScope: 'partial' }
    const text = formatWeeklyMessage({ ctx: ctx([]), ledger: l, breakpoints: [], proposals: skipped, budget: null })
    expect(text.split('\n')[1]).toContain('B1、B3、B7 这次没判')
    expect(text).toContain('这周不请模型提议')
    expect(text).toContain('判得了的几条里没发现断点')
    expect(text).not.toContain('\n没发现断点')
    expect(text).not.toContain('都没有花钱的组')
  })

  it('分不清是谁的名单：标题下面写几份；给模型的事实里没有它', () => {
    const l = ledger()
    l.audiences[0].ownerUnverified = true
    const used: ValidatedProposals = { kept: [], dropped: 0, status: 'used' }
    const text = formatWeeklyMessage({ ctx: ctx([]), ledger: l, breakpoints: [], proposals: used, budget: null })
    expect(text.split('\n')[1]).toContain('有 1 份名单')
    const facts: { audiences: { ref: string }[] } = JSON.parse(buildModelFacts(l, []))
    expect(facts.audiences.map(a => a.ref)).toEqual(['aud_p'])
  })

  it('消息太长被截时，这几句也还在', () => {
    const l: AudienceLedger = { ...ledger(), adsetScope: 'partial' }
    const many = Array.from({ length: 400 }, (_, i) => unit({ id: `u${i}`, name: `很长很长的广告组名字第${i}个` }))
    const text = formatWeeklyMessage({ ctx: ctx(many), ledger: l, breakpoints: [], proposals: skipped, budget: null })
    expect(text).toContain('B1、B3、B7 这次没判')
    expect(text.endsWith(PROPOSAL_ENDING)).toBe(true)
  })
})
