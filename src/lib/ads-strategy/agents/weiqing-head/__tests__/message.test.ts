/**
 * 卫青 · 主脑：每天早上那一条长什么样。读不到写「没测成」，没事写「今天不用动」，AI 没排成要明说。
 */
import { describe, expect, it } from 'vitest'
import { buildCandidates } from '../candidates'
import { FOOTER, buildMessage, money } from '../message'
import { buildProgress, type ProgressInput } from '../progress'
import type { RankOutcome } from '../types'
import { APP_BASE } from '@/lib/pm-todo/binding-request-items'
import { TODAY, YESTERDAY, dailySpend, diag, goal, no, ok, qualifiedBlock } from './fixtures'

function progress(over: Partial<ProgressInput> = {}) {
  return buildProgress({
    today: TODAY, dataThrough: YESTERDAY, goal: ok(goal()), resultsActual: ok(30),
    spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }), currency: ok('NZD'),
    qualified: ok(qualifiedBlock()), patrolDate: YESTERDAY, patrolNote: null, targetCostPerQualified: null,
    history: { value: 142, currency: 'NZD', source: '10-05~11-03 那 30 天' },
    ...over,
  })
}

const p = progress()
const candidates = buildCandidates({ problems: [diag('D3', 'a')], opportunities: [], patrolCost: null, units: [], progress: p, zeroSpendDay: null, followup: null })
const modelRank: RankOutcome = { method: 'model', picks: [{ candidateId: 'D3:a', rank: 1, why: '一直在白花钱' }], model: 'm', usage: null, fallbackReason: null }
const none: RankOutcome = { method: 'none', picks: [], model: null, usage: null, fallbackReason: null }

describe('早报', () => {
  it('先进度、后建议；每条三段 + 为什么先做；末尾写明只提议', () => {
    const text = buildMessage({ label: '测试客户', progress: p, candidates, rank: modelRank, patrolUnusable: false })
    const lines = text.split('\n')
    expect(lines[0]).toBe('卫青早报 · 测试客户 · 12-15（广告数据截至 12-14）')
    expect(lines[1]).toBe('【目标】12 月拿 60 个留资')
    expect(text).toContain('· 花钱：已花 NZ$1,400 / 这笔钱 NZ$3,000（47%；时间过去 45%）')
    expect(text).toContain('· 合格客人（11-15~12-14，第一次跟进满 14 天才算得准）：广告带来 40 人，合格 5 人；还在观察期 12 人、没人跟进过 8 人')
    expect(text).toContain('· 每个合格客人花了：约 NZ$600（同一段日子广告花 NZ$3,000 ÷ 合格 5 人；观察期的人还没算进来，这个数偏高）；目标：还没定；历史参考 NZ$142（10-05~11-03 那 30 天）')
    expect(text).toContain('【今天建议做的 1 件事】（AI 排的先后）')
    expect(text).toContain('   看到的数：近 7 天花费 420')
    expect(text).toContain('   据此判断：D3 的结论')
    expect(text).toContain('   为什么先做：一直在白花钱')
    expect(lines[lines.length - 1]).toBe('只提议，没动任何广告。要纠正哪条，到 Claude 窗口说一句（这个机器人不收回复）。')
  })

  it('🔴 读不到的写「没测成（原因）」，不写 0', () => {
    const text = buildMessage({ label: 'X', progress: progress({ goal: ok(goal({ periodStart: TODAY })) }), candidates: [], rank: none, patrolUnusable: false })
    expect(text).toContain('· 留资：没测成（目标期今天才开始，还没有一天的广告数据）；目标 60（第 1/17 天）')
    expect(text).toContain('· 花钱：没测成（目标期里还没有广告数据）；这笔钱 NZ$3,000')
    const noGoal = buildMessage({ label: 'X', progress: progress({ goal: no('这个月没有按广告结果（留资或开聊）算的目标卡') }), candidates: [], rank: none, patrolUnusable: false })
    expect(noGoal).toContain('【目标】这个月没有按广告结果（留资或开聊）算的目标卡')
  })

  it('账户级的发现：标题写「广告账户 xxx」，不只丢一串号', () => {
    const acct = diag('D1', 'act_123', { units: [{ level: 'account', id: 'act_123', name: '123', adAccountId: 'act_123' }] })
    const cs = buildCandidates({ problems: [acct], opportunities: [], patrolCost: null, units: [], progress: p, zeroSpendDay: null, followup: null })
    const rank: RankOutcome = { method: 'model', picks: [{ candidateId: 'D1:act_123', rank: 1, why: '投不出去' }], model: 'm', usage: null, fallbackReason: null }
    expect(buildMessage({ label: 'X', progress: p, candidates: cs, rank, patrolUnusable: false })).toContain('1. 广告账户 123\n')
  })

  it('草稿目标卡要说是草稿', () => {
    const text = buildMessage({ label: 'X', progress: progress({ goal: ok(goal({ status: 'draft' })) }), candidates, rank: modelRank, patrolUnusable: false })
    expect(text).toContain('【目标】12 月拿 60 个留资（目标卡还是草稿，先按草稿数字算）')
  })

  it('没有值得做的事 → 「今天不用动」', () => {
    const text = buildMessage({ label: 'X', progress: p, candidates: [], rank: none, patrolUnusable: false })
    expect(text).toContain('【今天】今天不用动：巡察和主脑都没发现要紧的事。')
  })

  it('🔴 AI 没排成 → 写明按固定规则列、为什么；不出「为什么先做」', () => {
    const rank: RankOutcome = { method: 'fallback', picks: [{ candidateId: 'D3:a', rank: 1, why: '固定先后：花钱没结果' }], model: 'm', usage: null, fallbackReason: '调模型失败：timeout' }
    const text = buildMessage({ label: 'X', progress: p, candidates, rank, patrolUnusable: false })
    expect(text).toContain('（AI 今天没排成，按固定规则列：调模型失败：timeout）')
    expect(text).not.toContain('为什么先做')
  })

  it('🔴 巡察那一行太旧 / 读不到 → 今天不排建议，说清楚原因', () => {
    const text = buildMessage({ label: 'X', progress: progress({ patrolNote: '巡察最新一行是 12-10 的，太旧了' }), candidates: [], rank: none, patrolUnusable: true })
    expect(text).toContain('【今天】巡察最新一行是 12-10 的，太旧了，今天不排建议。')
  })

  it('巡察晚了一天但能用 → 照排，并注明用的是哪天的', () => {
    const text = buildMessage({ label: 'X', progress: progress({ patrolNote: '巡察今天还没出新的一行，用的是 12-13 的' }), candidates, rank: modelRank, patrolUnusable: false })
    expect(text).toContain('（巡察今天还没出新的一行，用的是 12-13 的）')
    expect(text).toContain('【今天建议做的 1 件事】')
  })

  it('定了目标成本才写目标；币种前缀', () => {
    const text = buildMessage({ label: 'X', progress: progress({ targetCostPerQualified: 300 }), candidates: [], rank: none, patrolUnusable: false })
    expect(text).toContain('目标：NZ$300')
    expect([money(1234.4, 'AUD'), money(5, 'JPY')]).toEqual(['A$1,234', 'JPY 5'])
    expect([money(7, ' nzd '), money(7, '')]).toEqual(['NZ$7', '7'])
  })

  it('🔴 合格 0 人 → 「算不出」，花了多少照写，不写 0 也不写无穷大', () => {
    const rows = qualifiedBlock().rows.map(r => ({ ...r, qualified: { ...r.qualified, total: 0 } }))
    const text = buildMessage({ label: 'X', progress: progress({ qualified: ok(qualifiedBlock({ rows })) }), candidates: [], rank: none, patrolUnusable: false })
    expect(text).toContain('· 每个合格客人花了：算不出——同一段日子广告花 NZ$3,000，合格客人还是 0（观察期的人还没算进来）')
  })

  it('直达链接：站内路径补上后台网址，PM 在手机上点得开', () => {
    const d = diag('D3', 'a', { manualTask: { what: 'x', how: 'y', href: '/dashboard/ads?client=1' } })
    const cs = buildCandidates({ problems: [d], opportunities: [], patrolCost: null, units: [], progress: p, zeroSpendDay: null, followup: null })
    const text = buildMessage({ label: 'X', progress: p, candidates: cs, rank: modelRank, patrolUnusable: false })
    expect(text).toContain(`   直达：${APP_BASE}/dashboard/ads?client=1`)
  })

  it('🔴 太长只截中间（Telegram 一条上限 4096 字），末尾「只提议」那一行永远在', () => {
    const long = buildCandidates({ problems: Array.from({ length: 3 }, (_, i) => diag('D3', `u${i}`, { title: '长'.repeat(1500) })), opportunities: [], patrolCost: null, units: [], progress: p, zeroSpendDay: null, followup: null })
    const rank: RankOutcome = { method: 'fallback', picks: long.map((c, i) => ({ candidateId: c.id, rank: i + 1, why: 'x' })), model: null, usage: null, fallbackReason: 'x' }
    const text = buildMessage({ label: 'X', progress: p, candidates: long, rank, patrolUnusable: false })
    expect(text.length).toBeLessThanOrEqual(3900)
    expect(text).toContain('\n…（太长，截断了）\n')
    expect(text.endsWith(FOOTER)).toBe(true)
  })

  it('🔴 截断不把 emoji 切成半个（半个字 Telegram 会拒收整条）', () => {
    for (const pad of ['', 'x']) {
      const long = buildCandidates({ problems: Array.from({ length: 3 }, (_, i) => diag('D3', `u${i}`, { title: (i === 0 ? pad : '') + '😀'.repeat(1500) })), opportunities: [], patrolCost: null, units: [], progress: p, zeroSpendDay: null, followup: null })
      const rank: RankOutcome = { method: 'fallback', picks: long.map((c, i) => ({ candidateId: c.id, rank: i + 1, why: 'x' })), model: null, usage: null, fallbackReason: 'x' }
      const text = buildMessage({ label: 'X', progress: p, candidates: long, rank, patrolUnusable: false })
      expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(text)).toBe(false)
      expect(text.endsWith(FOOTER)).toBe(true)
    }
  })
})
