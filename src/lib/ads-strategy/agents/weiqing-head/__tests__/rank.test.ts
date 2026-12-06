/**
 * 卫青 · 主脑：模型只挑编号、写理由；输出不合格整份作废，走固定规则并写明原因。
 */
import { describe, expect, it, vi } from 'vitest'
import { buildCandidates } from '../candidates'
import { buildProgress } from '../progress'
import { HEAD_MODEL, buildUserPrompt, fallbackPicks, rankCandidates, validatePicks, type ModelCaller } from '../rank'
import { TODAY, YESTERDAY, adsetSpendFacts, adsetTypes, dailySpend, diag, frame, goal, ok, qualifiedBlock } from './fixtures'

const progress = buildProgress({
  today: TODAY, dataThrough: YESTERDAY, goal: ok(goal()), resultsActual: ok(30),
  spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }), currency: ok('NZD'),
  qualified: ok(qualifiedBlock()), patrolDate: YESTERDAY, patrolNote: null,
  adsetSpend: ok(adsetSpendFacts()), adsetTypes: ok(adsetTypes()), frame: ok(null),
})
const candidates = buildCandidates({
  problems: [diag('D3', 'a'), diag('D2', 'c')], opportunities: [diag('O3', 'd')], patrolCost: null, units: [], progress, zeroSpendDay: null, followup: null,
})

const reply = (text: string): ModelCaller => vi.fn(async () => ({ text, input_tokens: 2000, output_tokens: 200 }))

describe('校验模型输出', () => {
  it('合格：只认清单里的编号，按给出的顺序排', () => {
    expect(validatePicks('{"picks":[{"id":"O3:d","why":"能多拿客人"},{"id":"D3:a","why":"在白花钱"}]}', candidates))
      .toEqual({ picks: [{ candidateId: 'O3:d', rank: 1, why: '能多拿客人' }, { candidateId: 'D3:a', rank: 2, why: '在白花钱' }] })
  })

  it.each([
    ['不是 JSON', 'hello', '模型输出不是 JSON'],
    ['没有 picks', '{"x":1}', '模型输出里没有 picks 列表'],
    ['挑了 0 条', '{"picks":[]}', '模型挑了 0 条，要 1 到 3 条'],
    ['编了一个编号', '{"picks":[{"id":"D9:zz","why":"x"}]}', '模型挑了不在清单里的编号：D9:zz'],
    ['重复挑', '{"picks":[{"id":"D3:a","why":"x"},{"id":"D3:a","why":"y"}]}', '模型重复挑了 D3:a'],
    ['没写理由', '{"picks":[{"id":"D3:a","why":" "}]}', '模型没写 D3:a 为什么先做'],
    ['理由太长', `{"picks":[{"id":"D3:a","why":"${'长'.repeat(81)}"}]}`, '模型给 D3:a 的理由太长'],
    ['条目是 null', '{"picks":[null]}', '模型挑的条目里有空的或不是对象的'],
    ['条目是字符串', '{"picks":["D3:a"]}', '模型挑的条目里有空的或不是对象的'],
  ])('不合格：%s', (_name, text, error) => {
    const out = validatePicks(text, candidates)
    expect('error' in out && out.error).toContain(error)
  })

  it('挑的条数不能超过候选数', () => {
    const one = candidates.slice(0, 1)
    const out = validatePicks('{"picks":[{"id":"D3:a","why":"x"},{"id":"D2:c","why":"y"}]}', one)
    expect('error' in out && out.error).toBe('模型挑了 2 条，要 1 到 1 条')
  })
})

describe('排先后', () => {
  it('模型正常 → 用模型的先后；花费按 Haiku 5.5 的价算（每百万：入 0.10、出 0.50 美元）', async () => {
    const caller = reply('```json\n{"picks":[{"id":"D2:c","why":"素材看腻了"}]}\n```')
    const r = await rankCandidates(progress, candidates, caller)
    expect(r).toEqual({ method: 'model', picks: [{ candidateId: 'D2:c', rank: 1, why: '素材看腻了' }], model: HEAD_MODEL,
      usage: { input_tokens: 2000, output_tokens: 200, cost_usd: 0.0003 }, fallbackReason: null })
  })

  it('🔴 模型调失败 → 固定规则兜底，写明原因（不静默）', async () => {
    const caller: ModelCaller = vi.fn(async () => { throw new Error('529 overloaded') })
    const r = await rankCandidates(progress, candidates, caller)
    expect(r.method).toBe('fallback')
    expect(r.fallbackReason).toBe('调模型失败：529 overloaded')
    expect(r.picks).toEqual(fallbackPicks(candidates))
    expect(r.picks.map(p => p.candidateId)).toEqual(['D3:a', 'D2:c', 'O3:d'])
  })

  it('🔴 模型输出不合格 → 整份作废，固定规则兜底，原因写进记录；花费照记', async () => {
    const r = await rankCandidates(progress, candidates, reply('{"picks":[{"id":"新编的","why":"x"}]}'))
    expect([r.method, r.fallbackReason]).toEqual(['fallback', '模型挑了不在清单里的编号：新编的'])
    expect(r.usage?.cost_usd).toBe(0.0003)
  })

  it('🔴 模型被截断 / 拒答 → 整份作废走固定规则；钱花了照记', async () => {
    const caller: ModelCaller = vi.fn(async () => ({ text: '{"picks":[{"id":"D3:a","why":"x"}]}', input_tokens: 2000, output_tokens: 4000, stop_reason: 'max_tokens' }))
    const r = await rankCandidates(progress, candidates, caller)
    expect([r.method, r.fallbackReason]).toEqual(['fallback', '模型没正常说完（max_tokens）'])
    expect(r.usage).toEqual({ input_tokens: 2000, output_tokens: 4000, cost_usd: 0.0022 })
  })

  it('🔴 模型回 {"picks":[null]} → 走固定规则，不让整份早报丢掉', async () => {
    const r = await rankCandidates(progress, candidates, reply('{"picks":[null]}'))
    expect(r.method).toBe('fallback')
    expect(r.picks).toEqual(fallbackPicks(candidates))
  })

  it('没配模型（或考试）→ 不调，直接固定规则，原因照写', async () => {
    const r = await rankCandidates(progress, candidates, null, '服务器上没配模型密钥')
    expect([r.method, r.model, r.fallbackReason]).toEqual(['fallback', null, '服务器上没配模型密钥'])
    expect(r.picks[0].why).toBe('固定先后：花钱没结果')
  })

  it('没有候选 → 不调模型，method none（消息说「今天不用动」）', async () => {
    const caller = reply('{}')
    const r = await rankCandidates(progress, [], caller)
    expect(r.method).toBe('none')
    expect(caller).not.toHaveBeenCalled()
  })

  it('发给模型的只有进度和候选（编号、看到的数、建议），没有客户编号', () => {
    const user = buildUserPrompt(progress, candidates)
    expect(user).toContain('"编号": "D3:a"')
    expect(user).toContain('目标卡：12 月拿 60 个留资（生效中）')
    expect(user).not.toContain('test-client')
    expect(user).toContain('每个合格客人花了：约 600 NZD（只算收表单的广告）；上限还没定')
  })

  it('框定了：把每个合格客人的上限、本月还剩多少一起交给模型排先后', () => {
    const withFrame = buildProgress({
      today: TODAY, dataThrough: YESTERDAY, goal: ok(goal()), resultsActual: ok(30),
      spend: ok({ from: '2026-11-05', to: YESTERDAY, byDay: dailySpend('2026-11-05', YESTERDAY) }), currency: ok('NZD'),
      qualified: ok(qualifiedBlock()), patrolDate: YESTERDAY, patrolNote: null,
      adsetSpend: ok(adsetSpendFacts()), adsetTypes: ok(adsetTypes()), frame: ok(frame()),
    })
    const user = buildUserPrompt(withFrame, candidates)
    expect(user).toContain('每个合格客人花了：约 600 NZD（只算收表单的广告）；上限 300 NZD')
    expect(user).toContain('本月：读得到的花了 1400 NZD，每月上限 8000，还剩 6600，本月过去 45%；2 样读不到花费，实际剩得更少')
  })
})
