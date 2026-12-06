/**
 * 考卷（图纸 §5）：断点规则对夹具的答案固定在这里。改规则前后跑同一套题。
 * 规则对事实跑——反面题证明答案没写死。
 */

import { describe, expect, it } from 'vitest'
import { buildLedger, ledgerRefs } from '../build'
import { detectBreakpoints } from '../breakpoints'
import type { Breakpoint, BreakpointCode, LedgerBuildInput } from '../types'
import { ACCT_JIA, ACCT_YI, daysAgoIso, examA } from './fixtures/exam-a'

function run(input: LedgerBuildInput) {
  const ledger = buildLedger(input)
  return { ledger, bps: detectBreakpoints(ledger) }
}

function codes(bps: Breakpoint[]): BreakpointCode[] {
  return bps.map(b => b.code)
}

function find(bps: Breakpoint[], code: BreakpointCode): Breakpoint {
  const hit = bps.find(b => b.code === code)
  if (!hit) throw new Error(`没命中 ${code}`)
  return hit
}

describe('题A：回报在发、广告没在用', () => {
  it('八条断点全部命中，按编号排', () => {
    const { bps } = run(examA())
    expect(codes(bps)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
  })

  it('B1 指回第一档和够格的那一档', () => {
    const b1 = find(run(examA()).bps, 'B1')
    expect(b1.refs).toEqual(expect.arrayContaining(['signal:tier_one', 'signal:tier_two']))
    expect(b1.detail).toContain('300')
    expect(b1.detail).toContain('60')
  })

  it('B3 = 甲 4 个 + 乙 1 个能投的相似人群', () => {
    const b3 = find(run(examA()).bps, 'B3')
    expect([...b3.refs].sort()).toEqual(['aud_lal_1', 'aud_lal_2', 'aud_lal_3', 'aud_lal_4', 'aud_lal_b'])
  })

  it('B5 = 甲的 3 个花钱的组（排除池子不算排除已付款客人）', () => {
    const b5 = find(run(examA()).bps, 'B5')
    expect([...b5.refs].sort()).toEqual(['as_1', 'as_2', 'as_3'])
  })

  it('B6 = 建了 45 天的排除名单', () => {
    expect(find(run(examA()).bps, 'B6').refs).toEqual(['aud_excl'])
  })

  it('B7 指回乙的两份上传名单', () => {
    const b7 = find(run(examA()).bps, 'B7')
    expect(b7.refs).toEqual(expect.arrayContaining(['aud_list', 'aud_excl']))
    // 账户尾号去掉 act_ 前缀再取，短编号也不会带出下划线
    expect(b7.detail).toContain('尾号 200 的账户')
    expect(b7.detail).toContain('尾号 100 的账户')
  })

  it('每条断点的出处都在台账里', () => {
    const { ledger, bps } = run(examA())
    const refs = ledgerRefs(ledger)
    for (const b of bps) {
      expect(b.refs.length).toBeGreaterThan(0)
      for (const r of b.refs) expect(refs.has(r)).toBe(true)
    }
  })
})

describe('题A 的台账本身', () => {
  it('种类按类型和用法定，不按名字猜', () => {
    const { ledger } = run(examA())
    const kind = (id: string) => ledger.audiences.find(a => a.id === id)?.kind
    expect(kind('aud_list')).toBe('customer_list') // 被当种子
    expect(kind('aud_excl')).toBe('exclusion') // 只被老组排除过
    expect(kind('aud_lal_b')).toBe('lookalike')
    expect(kind('aud_pool_form')).toBe('pool')
  })

  it('人数 ≤1000 或 -1 写「读不到」(null)，不写 0', () => {
    const { ledger } = run(examA())
    const size = (id: string) => ledger.audiences.find(a => a.id === id)?.size
    expect(size('aud_lal_1')).toBeNull() // -1
    expect(size('aud_lal_2')).toBeNull() // 1000
    expect(size('aud_pool_video')).toBe(50_000)
  })

  it('谁在用只算近 30 天花钱或开着的组；广告组表也只放这些', () => {
    const { ledger } = run(examA())
    const excl = ledger.audiences.find(a => a.id === 'aud_excl')
    expect(excl?.excludedBy).toEqual([])
    expect(ledger.adsets.map(a => a.id)).toEqual(['as_1', 'as_2', 'as_3'])
    expect(ledger.adsets[0].findGoal).toBe('表单数量最多')
    expect(ledger.spendingAccounts).toEqual([ACCT_JIA])
  })

  it('相似人群的种子按编号对上', () => {
    const { ledger } = run(examA())
    expect(ledger.audiences.find(a => a.id === 'aud_lal_b')?.seedIds).toEqual(['aud_list'])
    expect(ledger.audiences.find(a => a.id === 'aud_pool_form')?.seedIds).toEqual([])
  })

  it('页头承认名单列表会漏相似人群', () => {
    const { ledger } = run(examA())
    expect(ledger.caveats.join('\n')).toContain('相似人群')
  })
})

describe('反面题（防误报）', () => {
  it("A′：甲有一个组按「合格线索最多」找人 → 没有 B1", () => {
    const input = examA()
    input.adsets[1].optimizationGoal = 'QUALITY_LEAD'
    expect(codes(run(input).bps)).not.toContain('B1')
  })

  it('A″：第一档只有 150 条 → 不够格，没有 B1', () => {
    const input = examA()
    input.signals.tiers[0].count30d = 150
    expect(codes(run(input).bps)).not.toContain('B1')
  })

  it('A‴：近 7 天回报任务断过 1 天 → 没有 B1，B2 仍命中', () => {
    const input = examA()
    input.signals.jobMissedDays.push('2026-03-10')
    const c = codes(run(input).bps)
    expect(c).not.toContain('B1')
    expect(c).toContain('B2')
  })

  it('回报没开 → 没有 B1、B2', () => {
    const input = examA()
    input.signals.mode = 'off'
    const c = codes(run(input).bps)
    expect(c).not.toContain('B1')
    expect(c).not.toContain('B2')
  })

  it('回报任务一天没断 → 没有 B2', () => {
    const input = examA()
    input.signals.jobMissedDays = []
    expect(codes(run(input).bps)).not.toContain('B2')
  })

  it('不能投的相似人群不算进 B3', () => {
    const input = examA()
    const d = input.details?.find(x => x.id === 'aud_lal_1')
    if (!d) throw new Error('fixture')
    d.deliveryCode = 400
    expect(find(run(input).bps, 'B3').refs).not.toContain('aud_lal_1')
  })

  it('状态读不到的相似人群算进 B3，并注明「读不到」', () => {
    const input = examA()
    input.details = input.details?.filter(x => x.id !== 'aud_lal_2') ?? null
    const b3 = find(run(input).bps, 'B3')
    expect(b3.refs).toContain('aud_lal_2')
    expect(b3.detail).toContain('读不到')
  })

  it('相似人群被花钱的组包含了 → 不算进 B3', () => {
    const input = examA()
    input.adsets[0].includedAudienceIds = ['aud_lal_3']
    expect(find(run(input).bps, 'B3').refs).not.toContain('aud_lal_3')
  })

  it('排除名单 20 天前更新过 → 没有 B6', () => {
    const input = examA()
    const d = input.details?.find(x => x.id === 'aud_excl')
    if (!d) throw new Error('fixture')
    d.updatedAt = daysAgoIso(20)
    expect(codes(run(input).bps)).not.toContain('B6')
  })

  it('甲有一份上传名单 → 没有 B7', () => {
    const input = examA()
    input.audiences.push({
      id: 'aud_list_jia', name: '名单 aud_list_jia', adAccountId: ACCT_JIA, subtype: 'CUSTOM',
      countLower: 1000, retentionDays: 0, createdAt: daysAgoIso(10),
    })
    expect(codes(run(input).bps)).not.toContain('B7')
  })

  it('花钱的组都排除了上传名单 → 没有 B5', () => {
    const input = examA()
    input.audiences.push({
      id: 'aud_excl_jia', name: '名单 aud_excl_jia', adAccountId: ACCT_JIA, subtype: 'CUSTOM',
      countLower: 1000, retentionDays: 0, createdAt: daysAgoIso(10),
    })
    for (const a of input.adsets) a.excludedAudienceIds = [...a.excludedAudienceIds, 'aud_excl_jia']
    expect(codes(run(input).bps)).not.toContain('B5')
  })

  it('ME 登记表有一份「已成交」名单 → 没有 B4、B8', () => {
    const input = examA()
    input.registry = [{ audienceId: 'aud_list', ladderStage: 'converted', isExclusion: false, retired: false }]
    const c = codes(run(input).bps)
    expect(c).not.toContain('B4')
    expect(c).not.toContain('B8')
  })

  it('登记表只有排除名单 → B4 仍命中、B8 不命中', () => {
    const input = examA()
    input.registry = [{ audienceId: 'aud_excl', ladderStage: 'converted', isExclusion: true, retired: false }]
    const c = codes(run(input).bps)
    expect(c).toContain('B4')
    expect(c).not.toContain('B8')
  })

  it('这次没补查名单细节 → 状态、种子、更新时间都是「读不到」，台账说明这一点', () => {
    const input = examA()
    input.details = null
    const { ledger } = run(input)
    expect(ledger.detailsStatus).toBe('not_fetched')
    const lal = ledger.audiences.find(a => a.id === 'aud_lal_b')
    expect(lal?.deliverable).toBeNull()
    expect(lal?.seedIds).toBeNull()
    expect(lal?.updatedAt).toBeNull()
    expect(ledger.caveats.length).toBeGreaterThan(1)
  })

  it('列表里没有、但花钱的组在用的名单，从补查里补出来', () => {
    const input = examA()
    input.adsets[0].includedAudienceIds = ['aud_hidden']
    input.details?.push({
      id: 'aud_hidden', name: '名单 aud_hidden', subtype: 'LOOKALIKE', adAccountId: ACCT_JIA,
      createdAt: daysAgoIso(5), retentionDays: 0, deliveryCode: 200, deliveryDescription: 'ok',
      updatedAt: daysAgoIso(5), seedAudienceIds: ['aud_pool_video'], countLower: 20_000,
    })
    const { ledger } = run(input)
    const hidden = ledger.audiences.find(a => a.id === 'aud_hidden')
    expect(hidden?.kind).toBe('lookalike')
    expect(hidden?.includedBy.map(x => x.id)).toEqual(['as_1'])
  })

  it('换个账户顺序、换个名字，答案不变（不按名字猜）', () => {
    const input = examA()
    input.accounts = [ACCT_YI, ACCT_JIA]
    for (const a of input.audiences) a.name = '随便起的名字'
    expect(codes(run(input).bps)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
  })
})

describe('反面题 · B1 的边界（魏征复审：防错改）', () => {
  const tiers = (two: number, three: number, four: number) => {
    const input = examA()
    input.signals.tiers[1].count30d = two
    input.signals.tiers[2].count30d = three
    input.signals.tiers[3].count30d = four
    return input
  }

  it('后面几档都超出 1%–40%（150、200 条 / 2 条）→ 没有 B1', () => {
    expect(codes(run(tiers(150, 200, 2)).bps)).not.toContain('B1')
  })

  it('正好 40%（120 条）或正好 1%（3 条）都算够格 → B1', () => {
    expect(codes(run(tiers(120, 200, 200)).bps)).toContain('B1')
    expect(codes(run(tiers(200, 200, 3)).bps)).toContain('B1')
  })

  it('回报在试运行（dry_run）→ 没有 B1，B2 照样报', () => {
    const input = examA()
    input.signals.mode = 'dry_run'
    const c = codes(run(input).bps)
    expect(c).not.toContain('B1')
    expect(c).toContain('B2')
  })

  it('七天边界：正好 7 天前断过 → 没有 B1；8 天前断过 → B1 照报', () => {
    const at7 = examA()
    at7.signals.jobMissedDays.push('2026-03-08')
    expect(codes(run(at7).bps)).not.toContain('B1')
    const at8 = examA()
    at8.signals.jobMissedDays.push('2026-03-07')
    expect(codes(run(at8).bps)).toContain('B1')
  })

  it('一个在用的组都没有 → 没有 B1（不说「0 个组没有一个……」）', () => {
    const input = examA()
    input.adsets = []
    expect(codes(run(input).bps)).not.toContain('B1')
  })
})

describe('组清单不全时不说「没有一个组……」（子牙复审：按主页切掉别家的组之后）', () => {
  it('台账标 partial → B1、B3、B7 不判；B5 照样点名已知的组', () => {
    const input = examA()
    input.adsetScope = 'partial'
    const { ledger, bps } = run(input)
    const c = codes(bps)
    expect(ledger.adsetScope).toBe('partial')
    expect(c).not.toContain('B1')
    expect(c).not.toContain('B3')
    expect(c).not.toContain('B7')
    expect(c).toContain('B5')
  })

  it('缺省 = complete，八条照旧', () => {
    expect(run(examA()).ledger.adsetScope).toBe('complete')
  })
})

describe('别的账户共享过来的名单（魏征复审）', () => {
  it('在用的组都排除了别的账户的一份上传名单：名单进台账、不报 B5 和 B7、页头不说读不到', () => {
    const input = examA()
    for (const a of input.adsets) a.excludedAudienceIds = [...a.excludedAudienceIds, 'aud_ext']
    input.details?.push({
      id: 'aud_ext', name: '名单 aud_ext', subtype: 'CUSTOM', adAccountId: 'act_300',
      createdAt: daysAgoIso(10), retentionDays: 0, deliveryCode: 200, deliveryDescription: 'ok',
      updatedAt: daysAgoIso(3), seedAudienceIds: [], countLower: 5_000,
    })
    const { ledger, bps } = run(input)
    const ext = ledger.audiences.find(a => a.id === 'aud_ext')
    expect(ext?.adAccountId).toBe('act_300')
    expect(ext?.excludedBy.map(x => x.id).sort()).toEqual(['as_1', 'as_2', 'as_3'])
    const c = codes(bps)
    expect(c).not.toContain('B5')
    expect(c).not.toContain('B7')
    expect(ledger.caveats.join('\n')).not.toContain('读不到：')
  })

  it('别的账户的名单没被在用的组引用 → 不进台账', () => {
    const input = examA()
    input.details?.push({
      id: 'aud_far', name: '名单 aud_far', subtype: 'CUSTOM', adAccountId: 'act_300',
      createdAt: daysAgoIso(10), retentionDays: 0, deliveryCode: 200, deliveryDescription: 'ok',
      updatedAt: daysAgoIso(3), seedAudienceIds: [], countLower: 5_000,
    })
    expect(run(input).ledger.audiences.some(a => a.id === 'aud_far')).toBe(false)
  })
})

