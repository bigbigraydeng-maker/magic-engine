/**
 * 卫青 · 主脑：目标进度那一段全由程序算。读不到的写原因，不拿 0 顶。
 */
import { describe, expect, it } from 'vitest'
import { buildProgress, type PageLikesFacts, type ProgressInput } from '../progress'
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
  it('🔴 谷歌这次没读：脸书照算，谷歌那两样单列成没读到；不写还剩多少（null），不拿 0 顶', () => {
    const p = buildProgress(input({ frame: ok(frame()) }))
    expect(p.month).toEqual({
      ok: true,
      value: {
        monthStart: '2026-12-01', through: YESTERDAY, pctTime: 45, cap: 8000, currency: 'NZD',
        readable: [{ channel: 'meta', spent: 1400 }], unreadable: ['google_search', 'youtube'], unreadableReason: '谷歌的花费这次没读',
        otherGoogle: 0, spentReadable: 1400, remaining: null,
      },
    })
    const failed = buildProgress(input({ frame: ok(frame()), googleSpend: no('谷歌广告接口没读成：403') }))
    expect(failed.month?.ok && [failed.month.value.unreadableReason, failed.month.value.remaining]).toEqual(['谷歌广告接口没读成：403', null])
  })

  it('谷歌读到了：搜索、视频各归各的，别的类型算「谷歌其他」也算进已花；剩多少 = 上限 − 三样合计', () => {
    const g = ok({ from: '2026-12-01', to: YESTERDAY, currency: 'NZD', byChannel: { SEARCH: 500.5, VIDEO: 2430, DISPLAY: 10 } })
    const p = buildProgress(input({ frame: ok(frame()), googleSpend: g }))
    expect(p.month).toEqual({
      ok: true,
      value: {
        monthStart: '2026-12-01', through: YESTERDAY, pctTime: 45, cap: 8000, currency: 'NZD',
        readable: [{ channel: 'meta', spent: 1400 }, { channel: 'google_search', spent: 500.5 }, { channel: 'youtube', spent: 2430 }],
        unreadable: [], unreadableReason: null, otherGoogle: 10, spentReadable: 4340.5, remaining: 3659.5,
      },
    })
  })

  it('谷歌这个月一分没花（一行都没有）→ 两样都记 0，不当没读到', () => {
    const p = buildProgress(input({ frame: ok(frame()), googleSpend: ok({ from: '2026-12-01', to: YESTERDAY, currency: null, byChannel: {} }) }))
    expect(p.month?.ok && [p.month.value.spentReadable, p.month.value.remaining, p.month.value.unreadable]).toEqual([1400, 6600, []])
  })

  it('🔴 谷歌的日子或币种跟框对不上 → 当没读到，不拿来比', () => {
    const wrongDays = buildProgress(input({ frame: ok(frame()), googleSpend: ok({ from: '2026-12-02', to: YESTERDAY, currency: 'NZD', byChannel: { SEARCH: 5 } }) }))
    expect(wrongDays.month?.ok && [wrongDays.month.value.remaining, wrongDays.month.value.unreadableReason]).toEqual([null, '谷歌读到的是 12-02~12-14，跟脸书的日子对不上'])
    const wrongCur = buildProgress(input({ frame: ok(frame()), googleSpend: ok({ from: '2026-12-01', to: YESTERDAY, currency: 'AUD', byChannel: { SEARCH: 5 } }) }))
    expect(wrongCur.month?.ok && [wrongCur.month.value.remaining, wrongCur.month.value.unreadableReason]).toEqual([null, '谷歌账户是 AUD，框写的是 NZD，不比'])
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

/** 涨粉组每天的花费和新增粉丝（数是假的）。likes 写 null = 那天读不到。 */
function likesFacts(perDay: { spend: number; likes: number | null }, from = '2026-11-05', to = YESTERDAY, skipLikes: string[] = []): PageLikesFacts {
  const days: Record<string, { spend: number; likes: number | null }> = {}
  for (const [day, spend] of Object.entries(dailySpend(from, to, perDay.spend))) {
    days[day] = { spend, likes: skipLikes.includes(day) ? null : perDay.likes }
  }
  return { from, to, byAdset: { pl: days } }
}

describe('涨粉组（按涨了几个粉判，不按留资判）', () => {
  it('没有涨粉组 → 不出这一行', () => {
    expect(buildProgress(input()).pageLikes).toBeUndefined()
    expect(buildProgress(input({ pageLikes: null })).pageLikes).toBeUndefined()
  })

  it('只看最近 7 天：花了多少、新增几个粉、每个多少钱', () => {
    const p = buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 5 })) }))
    expect(p.pageLikes).toEqual({ ok: true, value: {
      windowStart: '2026-12-08', windowEnd: YESTERDAY, groups: 1, spend: 210, likes: 35, costPerLike: 6, currency: 'NZD',
    } })
  })

  it('🔴 花了钱、一个粉都没涨 → 新增 0 个是量到的数，每个多少钱算不出（null），不写无穷大', () => {
    const p = buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 0 })) }))
    expect(p.pageLikes?.ok && [p.pageLikes.value.spend, p.pageLikes.value.likes, p.pageLikes.value.costPerLike]).toEqual([210, 0, null])
  })

  it('🔴 有花费的某一天粉丝数读不到 → 没测成，不拿 0 顶', () => {
    const p = buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 5 }, '2026-11-05', YESTERDAY, ['2026-12-10'])) }))
    expect(p.pageLikes).toEqual({ ok: false, reason: '12-10 那天涨粉组的粉丝数读不到' })
  })

  it('读不到的那天在 7 天以外 → 不影响', () => {
    const p = buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 5 }, '2026-11-05', YESTERDAY, ['2026-12-01'])) }))
    expect(p.pageLikes?.ok && p.pageLikes.value.likes).toBe(35)
  })

  it('涨粉组最近 7 天没花钱 → 不出这一行', () => {
    expect(buildProgress(input({ pageLikes: ok(likesFacts({ spend: 0, likes: 0 })) })).pageLikes).toBeUndefined()
  })

  it('🔴 读到的数没盖满最近 7 天 / 整块读不到 / 币种读不到 → 没测成，写原因', () => {
    expect(buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 5 }, '2026-12-10')) })).pageLikes)
      .toEqual({ ok: false, reason: '涨粉组最近 7 天的数没读全' })
    expect(buildProgress(input({ pageLikes: no('涨粉组的每日数据读不到（boom）') })).pageLikes)
      .toEqual({ ok: false, reason: '涨粉组的每日数据读不到（boom）' })
    expect(buildProgress(input({ pageLikes: ok(likesFacts({ spend: 30, likes: 5 })), currency: no('币种读不到') })).pageLikes)
      .toEqual({ ok: false, reason: '币种读不到' })
  })
})
