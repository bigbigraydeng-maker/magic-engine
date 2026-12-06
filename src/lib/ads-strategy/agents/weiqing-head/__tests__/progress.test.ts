/**
 * 卫青 · 主脑：目标进度那一段全由程序算。读不到的写原因，不拿 0 顶。
 */
import { describe, expect, it } from 'vitest'
import { buildProgress, type ProgressInput } from '../progress'
import { TODAY, YESTERDAY, adsetSpendFacts, adsetTypes, dailySpend, frame, goal, no, ok, qualifiedBlock } from './fixtures'

function input(over: Partial<ProgressInput> = {}): ProgressInput {
  return {
    today: TODAY,
    dataThrough: YESTERDAY,
    goal: ok(goal()),
    resultsActual: ok(20),
    spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }),
    adsetSpend: ok(adsetSpendFacts()),
    adsetTypes: ok(adsetTypes()),
    currency: ok('NZD'),
    qualified: ok(qualifiedBlock()),
    patrolDate: YESTERDAY,
    patrolNote: null,
    frame: ok(null),
    ...over,
  }
}

describe('目标进度', () => {
  it('月中：已到 / 按节奏该到 / 花了多少 / 时间过去多少，全由程序算', () => {
    const p = buildProgress(input())
    expect([p.dayIndex, p.totalDays]).toEqual([15, 31])
    expect(p.results.ok && p.results.value.actual).toBe(20)
    expect(p.results.ok && typeof p.results.value.expected).toBe('number')
    expect(p.results.ok && p.results.value.dataDays).toBe(14)
    expect(p.spend).toEqual({ ok: true, value: { toDate: 1400, currency: 'NZD', budget: 3000, pctSpent: 47, pctTime: 45, currencyNote: null } })
  })

  it('落后线性节奏 → behind（主脑会据此出「目标进度落后」那条候选）', () => {
    const p = buildProgress(input({ resultsActual: ok(5) }))
    expect(p.results.ok && p.results.value.verdict).toBe('behind')
  })

  it('🔴 目标期今天才开始 → 结果和花费都写「没测成」的原因，不写 0', () => {
    const p = buildProgress(input({ goal: ok(goal({ periodStart: TODAY })) }))
    expect(p.results).toEqual({ ok: false, reason: '目标期今天才开始，还没有一天的广告数据' })
    expect(p.dayIndex).toBe(1)
    expect(p.spend).toEqual({ ok: false, reason: '目标期里还没有广告数据' })
  })

  it('🔴 目标期昨天开始、广告数据只到前天 → 说数据还没跟上，不说「今天才开始」', () => {
    const p = buildProgress(input({ goal: ok(goal({ periodStart: YESTERDAY })), dataThrough: '2026-12-13' }))
    expect(p.results).toEqual({ ok: false, reason: '目标期 12-14 才开始，广告数据只到 12-13，还没有目标期里的数' })
  })

  it('有数据的日子不满 3 天 → 节奏判不了（unknown），不下「落后」结论', () => {
    const p = buildProgress(input({ goal: ok(goal({ periodStart: '2026-12-13' })), resultsActual: ok(0) }))
    expect(p.results.ok && p.results.value.verdict).toBe('unknown')
  })

  it('目标卡币种跟广告账户对不上 → 不算百分比，写一句为什么', () => {
    const p = buildProgress(input({ goal: ok(goal({ budgetCurrency: 'AUD' })) }))
    expect(p.spend.ok && p.spend.value.pctSpent).toBeNull()
    expect(p.spend.ok && p.spend.value.currencyNote).toBe('目标卡写的是 AUD，广告账户是 NZD，不比')
  })

  it('没有按广告结果算的目标卡 → 结果和花钱都写同一个原因，天数为空', () => {
    const p = buildProgress(input({ goal: no('这个月没有按广告结果（留资或开聊）算的目标卡') }))
    expect(p.results).toEqual({ ok: false, reason: '这个月没有按广告结果（留资或开聊）算的目标卡' })
    expect(p.spend.ok).toBe(false)
    expect([p.dayIndex, p.totalDays]).toEqual([null, null])
  })

  it('花费读不到 → 花钱写原因；结果照算', () => {
    const p = buildProgress(input({ spend: no('每日花费读不到（boom）') }))
    expect(p.spend).toEqual({ ok: false, reason: '每日花费读不到（boom）' })
    expect(p.results.ok).toBe(true)
  })
})

describe('合格客人和每个合格客人的成本', () => {
  it('合计各组：广告带来 / 合格 / 观察期 / 没人跟进；成本 = 收表单的组同一段日子的花费 ÷ 它们带来的合格人数', () => {
    const p = buildProgress(input())
    expect(p.qualified).toEqual({
      ok: true,
      value: { windowStart: '2026-11-15', windowEnd: YESTERDAY, observeDays: 14, adLeads: 40, qualified: 5, observing: 12, noFollowup: 8, unattributed: 3 },
    })
    expect(p.costPerQualified).toEqual({
      ok: true,
      value: { value: 600, spend: 3000, qualified: 5, currency: 'NZD', otherSpend: 0, unknownSpend: 0, skippedQualified: 0 },
    })
    expect(p.frame).toEqual({ ok: true, value: null })
    expect(p.month).toBeNull()
  })

  it('客户还没设哪些阶段算合格 → 两行都写原因', () => {
    const p = buildProgress(input({ qualified: ok(qualifiedBlock({ configured: false })) }))
    expect(p.qualified).toEqual({ ok: false, reason: '这家客户还没设哪些阶段算合格客人' })
    expect(p.costPerQualified.ok).toBe(false)
  })

  it('🔴 合格 0 人 → 每人成本「算不出」（null），但花费是量到的照记；不写 0 也不写无穷大', () => {
    const rows = qualifiedBlock().rows.map(r => ({ ...r, qualified: { ...r.qualified, total: 0 } }))
    const p = buildProgress(input({ qualified: ok(qualifiedBlock({ rows })) }))
    expect(p.costPerQualified.ok && p.costPerQualified.value).toMatchObject({ value: null, spend: 3000, qualified: 0, currency: 'NZD' })
  })

  it('目标卡币种大小写不同（nzd / NZD）→ 照样能比', () => {
    const p = buildProgress(input({ goal: ok(goal({ budgetCurrency: 'nzd' })) }))
    expect(p.spend.ok && [p.spend.value.currencyNote, p.spend.value.pctSpent]).toEqual([null, 47])
  })

  it('🔴 花费没盖住合格客人那段日子 → 不算（免得少算花费、把成本算低）', () => {
    const p = buildProgress(input({ adsetSpend: ok(adsetSpendFacts('2026-11-20')) }))
    expect(p.costPerQualified).toEqual({ ok: false, reason: '合格客人那段日子的花费没读全' })
  })

  it('巡察读不到合格客人那块 → 原样转述原因', () => {
    const p = buildProgress(input({ qualified: no('巡察这一行没带合格客人那块') }))
    expect(p.qualified).toEqual({ ok: false, reason: '巡察这一行没带合格客人那块' })
  })
})

describe('🔴 每个合格客人花了：分子只算收表单的组（分子分母同口径）', () => {
  it('开聊、攒播放量的组花的钱不进分子，单独记下来；分母照旧是收表单的组带来的合格客人', () => {
    const p = buildProgress(input({
      adsetSpend: ok(adsetSpendFacts('2026-11-05', YESTERDAY, { a: 50, b: 50, w: 20, v: 10 })),
      adsetTypes: ok(adsetTypes({ w: { campaignId: 'c-w', resultType: 'messaging_started' }, v: { campaignId: 'c-v', resultType: null } })),
    }))
    expect(p.costPerQualified).toEqual({
      ok: true,
      value: { value: 600, spend: 3000, qualified: 5, currency: 'NZD', otherSpend: 900, unknownSpend: 0, skippedQualified: 0 },
    })
  })

  it('认不出种类的组（没有设置快照）：钱和人都不算，各自记下来', () => {
    const rows = [...qualifiedBlock().rows, { ...qualifiedBlock().rows[1], id: 'x', qualified: { ...qualifiedBlock().rows[1].qualified, total: 2 } }]
    const p = buildProgress(input({
      qualified: ok(qualifiedBlock({ rows })),
      adsetSpend: ok(adsetSpendFacts('2026-11-05', YESTERDAY, { a: 50, b: 50, x: 5 })),
    }))
    expect(p.costPerQualified.ok && p.costPerQualified.value).toMatchObject({ value: 600, unknownSpend: 150, skippedQualified: 2 })
  })

  it('合格客人来自开聊的组 → 不进分母（不然分母多了、成本被算低）', () => {
    const p = buildProgress(input({ adsetTypes: ok(adsetTypes({ b: { campaignId: 'c-b', resultType: 'messaging_started' } })) }))
    // a 收表单：花 1500、合格 4；b 开聊：花 1500、合格 1 都不算
    expect(p.costPerQualified.ok && p.costPerQualified.value).toMatchObject({ value: 375, spend: 1500, qualified: 4, otherSpend: 1500, skippedQualified: 1 })
  })

  it('整个系列分钱的那一行：系列下花过钱的组都是收表单的才算；种类混着就不算', () => {
    const campaignRow = { ...qualifiedBlock().rows[0], id: 'c-mix', level: 'campaign' as const }
    const types = adsetTypes({ a: { campaignId: 'c-mix', resultType: 'lead' }, b: { campaignId: 'c-mix', resultType: 'lead' } })
    const same = buildProgress(input({ qualified: ok(qualifiedBlock({ rows: [campaignRow] })), adsetTypes: ok(types) }))
    expect(same.costPerQualified.ok && same.costPerQualified.value).toMatchObject({ qualified: 4, skippedQualified: 0 })
    const mixed = buildProgress(input({
      qualified: ok(qualifiedBlock({ rows: [campaignRow] })),
      adsetTypes: ok({ ...types, b: { campaignId: 'c-mix', resultType: 'messaging_started' } }),
    }))
    expect(mixed.costPerQualified.ok && mixed.costPerQualified.value).toMatchObject({ qualified: 0, skippedQualified: 4, value: null })
  })

  it('按组的花费或组的种类读不到 → 写原因，不拿全部花费顶', () => {
    expect(buildProgress(input({ adsetSpend: no('按组的每日花费读不到（boom）') })).costPerQualified).toEqual({ ok: false, reason: '按组的每日花费读不到（boom）' })
    expect(buildProgress(input({ adsetTypes: no('组的设置快照读不到（boom）') })).costPerQualified).toEqual({ ok: false, reason: '组的设置快照读不到（boom）' })
  })
})

describe('本月框里那几样花了多少', () => {
  it('框定了每月上限：读得到的（脸书）照算，读不到的（谷歌、YouTube）单列；剩多少 = 上限 − 读得到的', () => {
    const p = buildProgress(input({ frame: ok(frame()) }))
    expect(p.month).toEqual({
      ok: true,
      value: {
        monthStart: '2026-12-01', through: YESTERDAY, pctTime: 45, cap: 8000, currency: 'NZD',
        readable: [{ channel: 'meta', spent: 1400 }], unreadable: ['google_search', 'youtube'], spentReadable: 1400, remaining: 6600,
      },
    })
  })

  it('没配框、或框里没定每月上限 → 不写这一行（null）', () => {
    expect(buildProgress(input({ frame: ok(null) })).month).toBeNull()
    expect(buildProgress(input({ frame: ok(frame({ monthlyCap: null })) })).month).toBeNull()
  })

  it('🔴 框读不到 → 这一行写原因，不当成没定', () => {
    expect(buildProgress(input({ frame: no('框读不到（boom）') })).month).toEqual({ ok: false, reason: '框读不到（boom）' })
  })

  it('框的币种跟广告账户不一样 → 不比', () => {
    expect(buildProgress(input({ frame: ok(frame({ currency: 'AUD' })) })).month).toEqual({ ok: false, reason: '框写的是 AUD，广告账户是 NZD，不比' })
  })

  it('月初第一天：广告数据还停在上个月 → 说这个月还没有数据，不写 0', () => {
    const p = buildProgress(input({ today: '2026-12-01', dataThrough: '2026-11-30', frame: ok(frame()) }))
    expect(p.month).toEqual({ ok: false, reason: '这个月还没有广告数据' })
  })

  it('读得到的已经超过上限 → remaining 是负数', () => {
    const p = buildProgress(input({ frame: ok(frame({ monthlyCap: { amount: 1000, channels: ['meta'] } })) }))
    expect(p.month?.ok && [p.month.value.remaining, p.month.value.unreadable]).toEqual([-400, []])
  })
})
