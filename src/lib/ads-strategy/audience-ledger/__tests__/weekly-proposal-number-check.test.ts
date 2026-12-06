import { describe, it, expect } from 'vitest'
import type { AudienceLedger } from '../types'
import { buildModelFacts, buildModelPrompt, formatWeeklyMessage, parseChineseNumber, validateProposals, type ValidatedProposals, type WeeklyContext } from '../weekly-proposal'

function ledger(): AudienceLedger {
  return {
    clientId: 'c',
    asOfDate: '2026-03-15',
    accounts: ['act_100'],
    spendingAccounts: ['act_100'],
    audiences: [
      {
        id: 'aud_l',
        name: '相似 (3%) - 填表的人 - 扩散 20250310',
        adAccountId: 'act_100',
        kind: 'lookalike',
        subtype: 'LOOKALIKE',
        size: 2400,
        deliverable: true,
        deliveryNote: null,
        ageDays: 27,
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
        name: '填表的人 - 90d',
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
      tiers: [{ eventName: 'tier_one', count30d: 452, lastDay: '2026-03-14' }],
      jobMissedDays: [],
    },
    registryCount: 0,
    detailsStatus: 'ok',
    snapshotCapturedAt: null,
    caveats: [],
    adsetScope: 'complete',
  }
}

const refs = new Set(['aud_l', 'aud_p', 'as_1', 'signal:tier_one', 'ledger:accounts', 'ledger:registry'])

const one = (p: Record<string, unknown>) =>
  validateProposals(
    JSON.stringify({
      proposals: [
        { audience: '这份相似人群', why: '没人用', test: '单开一个组，用同一条素材', refs: ['aud_l'], ...p },
      ],
    }),
    refs,
    buildModelFacts(ledger(), []),
  )

describe('parseChineseNumber 能读出来的写法', () => {
  it.each([
    ['两千四百', 2400],
    ['四百五十二', 452],
    ['二十七', 27],
    ['三十', 30],
    ['十五', 15],
    ['十', 10],
    ['两千', 2000],
    ['一千零三', 1003],
    ['三万五千四百', 35400],
    ['一万零二', 10002],
    ['五十万', 500000],
    ['三', 3],
    ['零', 0],
    ['一亿二千万', 120000000],
  ])('%s → %i', (text, expected) => {
    expect(parseChineseNumber(text)).toBe(expected)
  })
})

describe('parseChineseNumber 读不出来就返回 null', () => {
  it.each(['两千四', '三百六', '一万二', '一二', '十百', '百', '万', '三三两两', 'abc', '', '一万一万', '一万一亿'])(
    '%s → null',
    (text) => {
      expect(parseChineseNumber(text)).toBeNull()
    },
  )
})

describe('中文数字和台账对得上就放行', () => {
  it('真实句子：人数、天数、回报条数都用中文写，照样放行', () => {
    const r = one({
      audience: '约两千四百人的那份相似人群',
      why: '这个相似人群建好二十七天了，过去三十天回报有四百五十二条',
    })
    expect(r.kept).toHaveLength(1)
    expect(r.status).toBe('used')
    expect(r.dropReasons).toEqual([])
  })
})

describe('中文数字能读出来、但台账里没有这个数，照样丢掉', () => {
  it.each([
    ['audience', '约两千五百人', 'numbers_audience'],
    ['why', '建好二十八天', 'numbers_why'],
    ['test', '跑二十天看看', 'numbers_test'],
  ])('%s 里写了台账没有的数：%s', (field, text, reason) => {
    const r = one({ [field]: text })
    expect(r.dropped).toBe(1)
    expect(r.dropReasons).toEqual([reason])
    expect(r.status).toBe('all_dropped')
  })
})

describe('口语、约数写法核对不了，整条丢掉', () => {
  // 「两千四百多人」：2400 是台账里的数，但「多」表示约数，照样拦
  it.each(['约两千四人', '二十多天没人用', '两万四的人', '十几条回报', '两千四百多人'])('%s', (why) => {
    expect(one({ why }).dropped).toBe(1)
  })
})

describe('百分号、倍、成照样拦，哪怕数字本身是台账里的数', () => {
  it.each(['合格率 27%', '百分之二十七', '多两倍', '27 倍', '能便宜三成', '多一倍', '便宜一成'])('%s', (why) => {
    expect(one({ why }).dropped).toBe(1)
  })
})

describe('引号里是名单名字完整的一段就放行', () => {
  it.each(['名字里带「扩散 20250310」的那份相似人群', '名字里带「填表的人 - 扩散 20250310」的那份'])('%s', (audience) => {
    expect(one({ audience }).kept).toHaveLength(1)
  })
})

describe('引号里不是名字的片段照样核对、照样丢', () => {
  it.each([
    '名字里带「扩散 20250311」的那份',
    '名字里带「20250310」的那份',
    '名字里带「3%」的那份',
    '「约 999 人」的那份',
    // 名字里一段的半截（复审：名字里带的数字不能随便截一段拿来当事实说）
    '名字里带「扩散 2025」的那份',
    '名字里带「散 20250310」的那份',
  ])('%s', (audience) => {
    expect(one({ audience }).dropped).toBe(1)
  })
})

describe('复审补漏：小数、分数、大写数字、「3w」、被当成固定词的真数，照样拦', () => {
  // 每条里拆开的数字（27、0、60、1）单看都在台账里，合起来是台账没有的数；改前有几条会被放过去
  it.each([
    '建好二十七点零天',
    '27点0天',
    '六十分之二十七的人',
    '十分之二十七',
    '贰仟肆佰人',
    '一千万人',
    '二十七万一',
    '千万人都会看到',
    '27w 人',
    '27 成的人没跟进',
  ])('%s', (why) => {
    expect(one({ why }).dropped).toBe(1)
  })
})

describe('平常说法不误杀', () => {
  it.each([
    '一次只变一个东西，只放这一群人',
    '这群人十分值得试',
    '第二档回报有 452 条',
    '近三十天回报没断',
    '过去 30 天没人用',
    '照看过视频一半以上的人找的',
    '千万别动排除名单',
    '万一效果不好就停',
    '先试一点点',
  ])('%s', (why) => {
    expect(one({ why }).kept).toHaveLength(1)
  })
})

describe('出处和形状的丢弃原因按顺序记下', () => {
  it('refs_unknown、refs_no_audience、shape 依次出现', () => {
    const raw = JSON.stringify({
      proposals: [
        { audience: 'x', why: 'y', test: 'z', refs: ['aud_ghost'] },
        { audience: 'x', why: 'y', test: 'z', refs: ['ledger:accounts'] },
        { audience: 'x', why: 'y', refs: ['aud_l'] },
        { audience: 'x', why: 'y', test: 'z', refs: ['aud_l'] },
      ],
    })
    const r = validateProposals(raw, refs, buildModelFacts(ledger(), []))
    expect(r.kept).toHaveLength(1)
    expect(r.dropped).toBe(3)
    expect(r.dropReasons).toEqual(['refs_unknown', 'refs_no_audience', 'shape'])
  })
})

describe('读不到、没提议时没有丢弃原因', () => {
  it('null 和空提议的 dropReasons 都是空数组', () => {
    expect(validateProposals(null, refs, buildModelFacts(ledger(), [])).dropReasons).toEqual([])
    expect(validateProposals('{"proposals":[]}', refs, buildModelFacts(ledger(), [])).dropReasons).toEqual([])
  })
})

describe('消息里说清楚模型那边怎么了', () => {
  const c: WeeklyContext = { clientLabel: '客户甲', weekLabel: '3/9–3/15', qualifiedConfigured: true, units: [] }

  it('读不到：写「这周模型没给出能读的回答」', () => {
    const proposals: ValidatedProposals = { kept: [], dropped: 0, dropReasons: [], status: 'unreadable' }
    const text = formatWeeklyMessage({ ctx: c, ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text).toContain('这周模型没给出能读的回答')
  })

  it('全被丢掉：写提了几条、都没过核对，不写读不到 / 对不上', () => {
    const proposals: ValidatedProposals = {
      kept: [],
      dropped: 2,
      dropReasons: ['numbers_why', 'refs_unknown'],
      status: 'all_dropped',
    }
    const text = formatWeeklyMessage({ ctx: c, ledger: ledger(), breakpoints: [], proposals, budget: null })
    expect(text).toContain('这周模型提了 2 条，都没过核对')
    expect(text).not.toContain('读不到 / 对不上')
  })
})

describe('提示词要求数字照抄', () => {
  it('system 里要求用阿拉伯数字照抄，不再要求别用中文写数字', () => {
    const prompt = buildModelPrompt('{}')
    expect(prompt.system).toContain('数字一律用阿拉伯数字照抄')
    expect(prompt.system).not.toContain('也不要用中文写数字')
  })

  it('例子用编的数，不用客户台账里的真数（模型照抄例子时核对拦不住）', () => {
    const prompt = buildModelPrompt('{}')
    expect(prompt.system).toContain('例如 1234、56')
    expect(prompt.system).toContain('一千二百三十四、五十六')
    expect(prompt.system).not.toMatch(/1300|一千三百|二十九/)
  })
})
