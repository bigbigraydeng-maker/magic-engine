/**
 * 卫青 · 主脑早报里「AI 在框里自己做了什么」那一段（纯函数）。
 * 钉住：做了的写改前改后 + 记录号；没做成的照实写原因；还在跑的不说成做了；
 * 本来就不是广告动作的不重复列；撤回只指健康页那条路，不承诺「回复机器人就能撤」。
 */
import { describe, expect, it } from 'vitest'
import { actFooter, actLines, healthHref } from '../act-message'
import { MONEY_UP_REASON, NOT_A_MOVE_REASON, type PlannedAction } from '../act-plan'
import type { ActOutcome, HeadActRecord } from '../act'
import { FOOTER, withActSection } from '../message'
import { buildProgress } from '../progress'
import { CLIENT, facts } from './fixtures'

const f = facts()
const progress = buildProgress({
  today: f.today, dataThrough: f.dataThrough, goal: f.goal, resultsActual: f.resultsActual, spend: f.spend,
  adsetSpend: f.adsetSpend, adsetTypes: f.adsetTypes, currency: f.currency, qualified: f.patrol.qualified,
  patrolDate: f.patrol.date, patrolNote: f.patrol.note, frame: f.frame,
})

const planned = (over: Partial<PlannedAction> = {}): PlannedAction => ({
  no: 1, candidateId: 'D3:a', code: 'D3', kind: 'pause', adsetId: 'a', adsetName: '组 a', adAccountId: 'act_test',
  beforeCents: 6000, afterCents: 0, why: '花钱没结果（近 7 天花费 420）', ...over,
})
const outcome = (status: ActOutcome['status'], over: Partial<ActOutcome> = {}): ActOutcome =>
  ({ ...planned(), status, runId: 'abcdef12-3456', reason: null, ...over })
const rec = (outcomes: ActOutcome[], over: Partial<HeadActRecord> = {}): HeadActRecord =>
  ({ mode: 'acted', blocked: null, outcomes, skipped: [], ...over })

describe('早报里「AI 自己做」那一段', () => {
  it('做了：写改前改后、为什么、记录号前 8 位；减预算写成 A → B', () => {
    const cut = outcome('done', { no: 2, kind: 'cut_budget', adsetName: '组 b', beforeCents: 6000, afterCents: 4800, why: '成本偏高' })
    expect(actLines(rec([outcome('done'), cut]), progress, true)).toEqual([
      '【AI 在框里自己做了】',
      '1. 停了「组 a」（原来每天 NZ$60）——花钱没结果（近 7 天花费 420）（记录 abcdef12）',
      '2. 「组 b」每天预算 NZ$60 → NZ$48——成本偏高（记录 abcdef12）',
    ])
  })

  it('早做过的写明「今天早些时候已经做过」', () => {
    expect(actLines(rec([outcome('already')]), progress, true)[1]).toContain('（今天早些时候已经做过）')
  })

  it('🔴 被拒 / 等批 / 还在跑 / 系统报失败 / 出错：各说各的，都不算「做了」；说不准的指去健康页', () => {
    const lines = actLines(rec([
      outcome('not_done', { reason: '距上次设置变动只过了 10 小时' }),
      outcome('waiting_pm', { no: 2, adsetName: '组 b', reason: '要你批' }),
      outcome('in_progress', { no: 3, adsetName: '组 c', kind: 'cut_budget' }),
      outcome('failed', { no: 4, adsetName: '组 e', reason: '平台回读对不上' }),
      outcome('error', { no: 5, adsetName: '组 d', reason: 'kernel down', runId: null }),
    ]), progress, true)
    expect(lines).toEqual([
      '【这几件 AI 没自己做】',
      '· 想停「组 a」，系统没让做：距上次设置变动只过了 10 小时',
      '· 想停「组 b」，系统要你批：要你批',
      '· 想减「组 c」，已交给系统、还没出结果（记录 abcdef12），以健康页「自动处理记录」为准',
      '· 想停「组 e」，系统报没做成（记录 abcdef12）：平台回读对不上（改没改到广告上以健康页记录为准）',
      '· 想停「组 d」，交的时候出错，结果没核实：kernel down（以健康页记录为准）',
    ])
  })

  it('没自己做的建议一件一句为什么；本来就不是广告动作的不重复列', () => {
    const lines = actLines(rec([], { skipped: [
      { candidateId: 'followup_backlog', target: '整个客户', reason: NOT_A_MOVE_REASON },
      { candidateId: 'D5:x', target: '组 x', reason: MONEY_UP_REASON },
    ] }), progress, true)
    expect(lines).toEqual(['【这几件 AI 没自己做】', `· 「组 x」：${MONEY_UP_REASON}`])
  })

  it('整份不动手：有建议才写一行原因；没接口子 / 没记录 → 不写', () => {
    expect(actLines(rec([], { blocked: '框还没开' }), progress, true)).toEqual(['（框还没开）'])
    expect(actLines(rec([], { blocked: '框还没开' }), progress, false)).toEqual([])
    expect(actLines(rec([], { mode: 'not_wired' }), progress, true)).toEqual([])
    expect(actLines(null, progress, true)).toEqual([])
  })
})

describe('最后一行', () => {
  it('真做了 → 说清怎么撤（健康页两步），不承诺回复机器人就能撤', () => {
    const footer = actFooter(rec([outcome('done')]), CLIENT)
    expect(footer).toContain(`打开 ${healthHref(CLIENT)}`)
    expect(footer).toContain('点「申请撤回」再点「批准撤回」')
    expect(footer).not.toContain('回复「撤')
  })

  it('内核明确没做（拒了 / 要你批）/ 演练 / 没记录 → 照旧「只提议」', () => {
    expect(actFooter(rec([outcome('not_done'), outcome('waiting_pm', { no: 2 })]), CLIENT)).toBe(FOOTER)
    expect(actFooter(rec([outcome('dry_run')], { mode: 'dry_run' }), CLIENT)).toBe(FOOTER)
    expect(actFooter(null, CLIENT)).toBe(FOOTER)
  })

  it('🔴 交了但说不准结果（还在跑 / 系统报失败 / 出错）→ 不说「没动任何广告」，指去健康页', () => {
    for (const status of ['in_progress', 'failed', 'error'] as const) {
      const footer = actFooter(rec([outcome(status)]), CLIENT)
      expect(footer).not.toContain('没动任何广告')
      expect(footer).toContain(`以 ${healthHref(CLIENT)} 「自动处理记录」为准`)
    }
  })

  it('有的被内核拒了：不说「没交给系统」（交了，只是没让做），说「其余没改到广告上」', () => {
    const footer = actFooter(rec([outcome('in_progress'), outcome('not_done', { no: 2 })]), CLIENT)
    expect(footer).not.toContain('没交给系统')
    expect(footer).toContain('其余没改到广告上')
  })

  it('撤回指引按健康页真有的东西找（组名和时间），不叫 PM 按记录号找', () => {
    const footer = actFooter(rec([outcome('done')]), CLIENT)
    expect(footer).toContain('找到组名和时间对得上的那条')
    expect(footer).not.toContain('按记录号')
  })

  it('做成一件、另一件说不准 → 撤回指引照给，并点明说不准的那几件以健康页为准', () => {
    const footer = actFooter(rec([outcome('done'), outcome('in_progress', { no: 2 })]), CLIENT)
    expect(footer).toContain('写着「还没出结果 / 没做成 / 出错」的几件以健康页记录为准')
    expect(footer).toContain('点「申请撤回」再点「批准撤回」')
  })
})

describe('正文太长时接上动手那段', () => {
  it('正文早就截过一次 → 只留一行「截断了」，动手那段和最后一行都在', () => {
    const long = `${'很长的正文。'.repeat(700)}`
    const once = withActSection(`${long}\n…（太长，截断了）\n${FOOTER}`, ['【AI 在框里自己做了】', '1. 停了「组 a」'], '最后一行')
    expect(once.split('…（太长，截断了）')).toHaveLength(2)
    expect(once.endsWith('【AI 在框里自己做了】\n1. 停了「组 a」\n最后一行')).toBe(true)
    expect(once.length).toBeLessThanOrEqual(3900)
  })

  it('正文本来就短 → 原样接上，不加「截断了」', () => {
    expect(withActSection(`短正文\n${FOOTER}`, ['动手那段'], '最后一行')).toBe('短正文\n动手那段\n最后一行')
  })
})
