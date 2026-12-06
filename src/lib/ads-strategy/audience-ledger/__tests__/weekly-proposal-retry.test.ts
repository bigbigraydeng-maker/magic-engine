import { describe, it, expect } from 'vitest'
import { buildLedger, ledgerRefs } from '../build'
import { detectBreakpoints } from '../breakpoints'
import { buildModelFacts, buildModelPrompt, knownRefsFromFacts, validateProposals } from '../weekly-proposal'
import { askWithRetry, pickBetter, retryFeedback, ATTEMPT_TIMEOUT_MS, type ChatCall, type ChatTurn } from '../weekly-proposal-model'
import { examA } from './fixtures/exam-a'

// 编的台账事实（不是任何客户的真数）：数值字段只有 4321、64、900、812、77、3
const FACTS = JSON.stringify({
  accounts: ['act_123456789', 'act_555666777'],
  spendingAccounts: ['act_123456789'],
  audiences: [
    { ref: '111222333444', name: '相似 (1%) - 填表的人 - 90d', kind: 'lookalike', account: 'act_123456789', size: 4321, deliverable: true, ageDays: 64, seeds: ['111222333555'], usedBy: [], excludedBy: [], registered: false },
    { ref: '111222333555', name: '填表的人 - 90d', kind: 'pool', account: 'act_123456789', size: 900, deliverable: true, ageDays: 64, seeds: [], usedBy: [], excludedBy: ['999888777666'], registered: false },
  ],
  adsets: [{ ref: '999888777666', name: '组一 · 表单', account: 'act_123456789', spend30d: 812, findGoal: '表单数量最多', includes: [], excludes: ['111222333555'] }],
  signalMode: 'live',
  signals: [{ ref: 'signal:Lead', count30d: 77, lastDay: '2026-03-14' }],
  missedDays30d: 3,
  breakpoints: [],
})
const REFS = knownRefsFromFacts(FACTS)

const one = (p: Record<string, unknown>) =>
  validateProposals(
    JSON.stringify({ proposals: [{ audience: '「填表的人 - 90d」', why: '没人用', test: '单开一个组，用同一条素材', refs: ['111222333555'], ...p }] }),
    REFS,
    FACTS,
  )

describe('编号只要整段等于台账里的编号，就当编号、不当数字', () => {
  it.each([
    '可以放进 act_123456789 下面单开',
    '把 111222333555 排除掉',
    '对照组 999888777666 近30天花费812',
    '账户 555666777 里没有组在用',
  ])('%s', (why) => {
    expect(one({ why }).kept).toHaveLength(1)
  })

  it.each(['编号 123456780 的名单', 'act_123456780 下面'])('对不上台账的编号照样当数字核：%s', (why) => {
    expect(one({ why }).dropReasons).toEqual(['numbers_why'])
  })
})

describe('测试跑多久由系统定，模型写了就丢', () => {
  it.each(['单开一个组，跑够7天', '单开一个组，跑一周看看', '用同一条素材跑两个星期'])('%s', (test) => {
    const r = one({ test })
    expect(r.dropReasons).toEqual(['test_duration'])
  })

  it.each(['单开一个组，对照组近30天花费812', '单开一个组，这份名单建好64天了', '对照组过去 30 天花费812'])('回看台账的天数不算：%s', (test) => {
    expect(one({ test }).kept).toHaveLength(1)
  })

  it.each(['跟现有组同一天开投', '第一天就开', '每天看一次', '这份名单已建64天', '这份名单建了64天', '这份名单有64天没人用'])(
    '说哪天、回看台账的天数不算跑多久：%s',
    (test) => {
      expect(one({ test }).kept).toHaveLength(1)
    },
  )

  it('「两个组」是数（2），照样核，不跟「一个组」一样放行', () => {
    expect(one({ test: '两个组同一天开投' }).dropReasons).toEqual(['numbers_test'])
  })

  it('同一处只报一次：跑够几天报「跑多久」，不再当数字报一遍', () => {
    expect(one({ test: '单开一个组，跑够5天' }).dropDetails?.map((d) => d.reason)).toEqual(['test_duration'])
  })

  it('一条里有几处问题就报几处（重问时一次指全）', () => {
    const r = one({ why: '相似度最高的1%窄口径', test: '单开一个组，跑够7天，放在 act_999999999 下' })
    expect(r.dropReasons).toEqual(['test_duration'])
    expect(r.dropDetails?.map((d) => d.reason)).toEqual(['test_duration', 'numbers_why', 'numbers_test'])
  })

  it.each(['单开1个新广告组，用1条素材，只变1个东西'])('阿拉伯数字的「1个组 / 1条素材」跟汉字「一个组」一样放行：%s', (test) => {
    expect(one({ test }).kept).toHaveLength(1)
  })

  it.each(['近30天只有1条回报', '已经有11个组在用', '放了1.5个组', '这份名单只有1个组在用'])('别的「1」、why 里的「1个组」照样核：%s', (why) => {
    expect(one({ why }).dropReasons).toEqual(['numbers_why'])
  })

  it('「一次只变一个东西」不算', () => {
    expect(one({ test: '单开一个组，用同一条素材，一次只变一个东西' }).kept).toHaveLength(1)
  })
})

describe('「从零开始 / 从零找」是说法，不是数（Sonnet 验收第 4 份踩到）', () => {
  it.each(['比从零找新人更可能变成合格客人', '不用从零开始搭'])('%s', (why) => {
    expect(one({ why }).kept).toHaveLength(1)
  })

  it.each(['转化从零涨到5', '这组零转化'])('说成数的「零」照样核：%s', (why) => {
    expect(one({ why }).dropReasons).toEqual(['numbers_why'])
  })
})

describe('丢掉的那条指出踩线的那一小段（只给重问用）', () => {
  it('百分号', () => {
    const r = one({ why: '这是相似度最高的1%窄口径人群' })
    expect(r.dropDetails).toEqual([{ index: 0, reason: 'numbers_why', detail: expect.stringContaining('1%窄口径') }])
  })

  it('中文数字对不上：指回原文里的中文写法', () => {
    expect(one({ why: '这份名单建好六十五天了' }).dropDetails?.[0]?.detail).toContain('建好六十五天')
  })

  it('refs 编不出来时列出是哪几个编号', () => {
    expect(one({ refs: ['111222333555', '404'] }).dropDetails?.[0]?.detail).toContain('404')
  })
})

describe('读不出来时说清 JSON 坏在哪', () => {
  it('字符串里用了没转义的英文双引号：指出出错位置附近', () => {
    const raw = '{"proposals":[{"audience":"「填表的人 - 90d」","why":"找人目标都是"表单数量最多"，正好对口","test":"单开一个组","refs":["111222333555"]}]}'
    const r = validateProposals(raw, REFS, FACTS)
    expect(r.status).toBe('unreadable')
    expect(r.parseError).toContain('出错位置附近')
    expect(r.parseError).toContain('找人目标都是')
  })

  it.each([
    ['没有花括号', '这周没有提议', '找不到 JSON'],
    ['外层不对', '{"ideas":[]}', '最外层不是'],
  ])('%s', (_label, raw, expected) => {
    expect(validateProposals(raw, REFS, FACTS).parseError).toContain(expected)
  })
})

describe('knownRefsFromFacts 跟 ledgerRefs 同一套', () => {
  it('同一本台账，两边一样', () => {
    const ledger = buildLedger(examA())
    const facts = buildModelFacts(ledger, detectBreakpoints(ledger))
    expect([...knownRefsFromFacts(facts)].sort()).toEqual([...ledgerRefs(ledger)].sort())
  })
})

describe('提示词写明编号、天数、引号', () => {
  const { system } = buildModelPrompt('{}')
  it.each(['编号（账户号、名单编号、组编号、ref）只放在 refs 里', 'test 里不写天数、周数和预算', '不要用英文双引号', '「一个组」「一条素材」这种说法照常写汉字「一」'])(
    '%s',
    (text) => {
      expect(system).toContain(text)
    },
  )
})

const GOOD = JSON.stringify({ proposals: [{ audience: '「填表的人 - 90d」', why: '这份名单有900人，近30天回报77条', test: '单开一个组，用同一条素材', refs: ['111222333555'] }] })
const UNREADABLE = '```json\n{"proposals":[{"audience":"「填表的人 - 90d」","why":"目标都是"表单数量最多"","test":"单开一个组","refs":["111222333555"]}]}\n```'
const WRONG_NUMBER = JSON.stringify({ proposals: [{ audience: '「填表的人 - 90d」', why: '这份名单有901人', test: '单开一个组', refs: ['111222333555'] }] })

function fake(replies: Array<string | Error>, advanceMs = 0) {
  let t = 0
  const calls: { messages: ChatTurn[]; timeoutMs: number }[] = []
  const call: ChatCall = async ({ messages, timeoutMs }) => {
    calls.push({ messages, timeoutMs })
    t += advanceMs
    const r = replies.shift()
    if (r === undefined) throw new Error('no reply left')
    if (r instanceof Error) throw r
    return { text: r, costUsd: 0.01 }
  }
  return { call, calls, now: () => t }
}

describe('askWithRetry：没过核对就带着原因重问一次，取好的那次', () => {
  it('第一次就过了：只问一次', async () => {
    const f = fake([GOOD])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls).toHaveLength(1)
    expect(f.calls[0].timeoutMs).toBe(ATTEMPT_TIMEOUT_MS)
    expect(a).toMatchObject({ text: GOOD, chosenAttempt: 1, error: null })
    expect(a.attempts).toEqual([{ status: 'used', kept: 1, dropped: 0, drop_reasons: [], error: null, ms: 0 }])
  })

  it('第一次读不出来、第二次过了：用第二次；重问时带上原回答和 JSON 坏在哪', async () => {
    const f = fake([UNREADABLE, GOOD])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls).toHaveLength(2)
    const turns = f.calls[1].messages
    expect(turns.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(turns[1].content).toBe(UNREADABLE)
    expect(turns[2].content).toContain('不是能解析的 JSON')
    expect(turns[2].content).toContain('不要用英文双引号')
    expect(a.text).toBe(GOOD)
    expect(a.chosenAttempt).toBe(2)
    expect(a.costUsd).toBeCloseTo(0.02)
    expect(a.attempts?.map((x) => x.status)).toEqual(['unreadable', 'used'])
    expect(a.rawAttempts).toEqual([UNREADABLE, GOOD])
  })

  it('数字对不上：重问时把踩线的那一小段指给模型', async () => {
    const f = fake([WRONG_NUMBER, GOOD])
    await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls[1].messages[2].content).toContain('第 1 条')
    expect(f.calls[1].messages[2].content).toContain('901')
  })

  it('两次都没过、一样差：用第一次，两次的状态都记下', async () => {
    const f = fake([WRONG_NUMBER, WRONG_NUMBER])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(a.chosenAttempt).toBe(1)
    expect(a.attempts?.map((x) => [x.status, x.drop_reasons])).toEqual([
      ['all_dropped', ['numbers_why']],
      ['all_dropped', ['numbers_why']],
    ])
  })

  it('留下一条、丢一条也重问；第二次两条都过就用第二次', async () => {
    const half = JSON.stringify({ proposals: [JSON.parse(GOOD).proposals[0], JSON.parse(WRONG_NUMBER).proposals[0]] })
    const both = JSON.stringify({ proposals: [JSON.parse(GOOD).proposals[0], { ...JSON.parse(GOOD).proposals[0], why: '这份名单建好64天了' }] })
    const f = fake([half, both])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(a.chosenAttempt).toBe(2)
    expect(a.attempts?.map((x) => x.kept)).toEqual([1, 2])
  })

  it('第一次就没拿到回答（超时 / 接口出错）：不重问', async () => {
    const f = fake([new Error('timeout')])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls).toHaveLength(1)
    expect(a).toMatchObject({ text: null, error: 'timeout', costUsd: 0, chosenAttempt: null })
    expect(a.attempts?.[0]).toMatchObject({ status: 'unreadable', error: 'timeout' })
  })

  it('第一次回答是空的：当没拿到，不带着空的上一轮重问', async () => {
    const f = fake(['  '])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls).toHaveLength(1)
    expect(a).toMatchObject({ text: null, error: '模型回答是空的', chosenAttempt: null })
  })

  it('重问那次回答是空的：保留第一次', async () => {
    const f = fake([WRONG_NUMBER, ''])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(a).toMatchObject({ text: WRONG_NUMBER, chosenAttempt: 1 })
    expect(a.attempts?.[1]).toMatchObject({ status: 'unreadable', error: '模型回答是空的' })
  })

  it.each([
    ['全被丢', WRONG_NUMBER, 'all_dropped'],
    ['读不出', UNREADABLE, 'unreadable'],
  ] as const)('第一次%s、重问时模型把提议删光（{"proposals":[]}）：用第一次，消息照旧说没过核对 / 没读出', async (_label, firstText, firstStatus) => {
    const f = fake([firstText, '{"proposals":[]}'])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(a.chosenAttempt).toBe(1)
    expect(a.text).toBe(firstText)
    expect(a.attempts?.map((x) => x.status)).toEqual([firstStatus, 'used'])
    expect(validateProposals(a.text, REFS, FACTS).status).toBe(firstStatus)
  })

  it('重问那次出错：保留第一次，第二次记下错误', async () => {
    const f = fake([WRONG_NUMBER, new Error('boom')])
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(a).toMatchObject({ text: WRONG_NUMBER, chosenAttempt: 1, error: null })
    expect(a.attempts?.[1]).toMatchObject({ status: 'unreadable', error: 'boom' })
  })

  it('第一次用掉的时间太多、剩下不到 15 秒：不重问', async () => {
    const f = fake([WRONG_NUMBER, GOOD], 95_000)
    const a = await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls).toHaveLength(1)
    expect(a.attempts).toHaveLength(1)
  })

  it('重问的超时按剩下的时间压短，两次合计不超过 105 秒', async () => {
    const f = fake([WRONG_NUMBER, GOOD], 70_000)
    await askWithRetry(FACTS, f.call, f.now)
    expect(f.calls[1].timeoutMs).toBe(35_000)
  })
})

describe('pickBetter / retryFeedback', () => {
  const v = (raw: string) => validateProposals(raw, REFS, FACTS)
  it('留下的多的赢；一样多看状态（第一次没过、第二次删光除外）；再一样用第一次', () => {
    expect(pickBetter(v(WRONG_NUMBER), v(GOOD))).toBe(2)
    expect(pickBetter(v(GOOD), v(WRONG_NUMBER))).toBe(1)
    expect(pickBetter(v(UNREADABLE), v(WRONG_NUMBER))).toBe(2)
    expect(pickBetter(v(WRONG_NUMBER), v('{"proposals":[]}'))).toBe(1)
    expect(pickBetter(v(UNREADABLE), v('{"proposals":[]}'))).toBe(1)
    expect(pickBetter(v(UNREADABLE), v('{"proposals":[{"audience":"x"}]}'))).toBe(2)
    expect(pickBetter(v(GOOD), v(GOOD))).toBe(1)
  })

  it('重问的话里写明不写编号、不写天数，改不好就删掉', () => {
    const text = retryFeedback(v(WRONG_NUMBER))
    expect(text).toContain('编号只放 refs')
    expect(text).toContain('不写测试跑几天')
    expect(text).toContain('改不好的那条就删掉')
  })
})
