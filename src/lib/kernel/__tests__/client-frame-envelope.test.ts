/**
 * 客户框信封（PM 2026-12-08「开工」：框里的暂停 / 减钱 AI 自己做）。
 *
 * 钉住的事：
 *   · 只有 AI 提交、框明写放行、动作是暂停 / 减一个组的预算，三条同时成立才换信封；
 *   · 换了信封也只放宽「读不到学习期」这一条，72 小时、±20%、实验、日上限、撤回处理一条不放；
 *   · 请求夹带加钱，照严格信封判（不借框加钱）；
 *   · 停组时，停完同一个账户里必须还有别的组在投，读不到也拒（框里不许把广告全关掉）。
 */
import { describe, expect, it } from 'vitest'
import { selectEnvelopeVerdict, type EnvelopeFacts, type EnvelopeRequest } from '../autonomy-envelope'
import type { AutonomyEnvelope, TriggeredBy } from '../types'

const ENVELOPE: AutonomyEnvelope = {
  maxBudgetDeltaRatio: 0.2,
  respectDailyCapCents: true,
  minHoursSinceLastChange: 72,
  excludeLearningPhase: true,
  excludeAdStudies: true,
  requiresRollbackHandler: true,
}

/** 老版快照里广告组的常见形状：学习期读不到（NULL），其余都正常。 */
function facts(over: Partial<EnvelopeFacts> = {}): EnvelopeFacts {
  return {
    beforeCents: 6000,
    accountDailyTotalBeforeCents: 9500,
    clientDailyTotalBeforeCents: 9500,
    dailyCapCents: 20_000,
    clientDailyCapCents: 20_000,
    hoursSinceLastChange: 100,
    learningPhaseApplicable: true,
    learningStage: null,
    adStudyCount: 0,
    hasRollbackHandler: true,
    clientFrameAiActs: true,
    ...over,
  }
}

const CUT: EnvelopeRequest = { kind: 'budget_change', afterCents: 4800 }
const PAUSE: EnvelopeRequest = { kind: 'pause', afterCents: 0 }
/** 停组时内核读到的「停完还剩几个在投」 */
const OTHERS = { otherDeliveringAdsetsInAccount: 2 }

function verdict(args: { triggeredBy?: TriggeredBy; actionKey?: string; request?: EnvelopeRequest; facts?: EnvelopeFacts }) {
  return selectEnvelopeVerdict({
    triggeredBy: args.triggeredBy ?? 'agent',
    actionKey: args.actionKey ?? 'ads.cut_unit_budget',
    request: args.request ?? CUT,
    facts: args.facts ?? facts(),
    envelope: ENVELOPE,
  })
}

describe('客户框信封 · 什么时候换', () => {
  it('AI 提交 + 框放行 + 减组预算 → 走客户框信封并放行（学习期读不到不再挡）', () => {
    const v = verdict({})
    expect(v.envelopeUsed).toBe('client_frame')
    expect(v).toMatchObject({ within: true, reasons: [] })
  })

  it('AI 提交 + 框放行 + 停组（停完还有别的组在投）→ 同样放行', () => {
    const v = verdict({ actionKey: 'ads.pause_unit', request: PAUSE, facts: facts(OTHERS) })
    expect(v.envelopeUsed).toBe('client_frame')
    expect(v.within).toBe(true)
  })

  it('框没放行（false / 缺省）→ 照旧严格 AI 信封，读不到学习期就拒', () => {
    for (const f of [facts({ clientFrameAiActs: false }), facts({ clientFrameAiActs: undefined })]) {
      const v = verdict({ facts: f })
      expect(v.envelopeUsed).toBe('ads_autonomy')
      expect(v.within).toBe(false)
      expect(v.reasons.join()).toContain('读不到学习期状态')
    }
  })

  it('不是 AI 提交（信号 / 定时 / 跑批）→ 不走框，照旧严格信封', () => {
    for (const t of ['signal', 'schedule', 'run'] as const) {
      const v = verdict({ triggeredBy: t })
      expect(v.envelopeUsed).toBe('ads_autonomy')
      expect(v.within).toBe(false)
    }
  })

  it('人按的停组 → 仍走人工止损信封，不被框改道', () => {
    expect(verdict({ triggeredBy: 'human', actionKey: 'ads.pause_unit', request: PAUSE }).envelopeUsed).toBe('human_stop')
  })

  it('框只放广告组的两种：暂停系列、减系列预算、加组预算、换素材都不走框', () => {
    for (const actionKey of ['ads.pause_campaign', 'ads.cut_campaign_budget', 'ads.scale_unit_budget', 'ads.swap_creative']) {
      const v = verdict({ actionKey })
      expect(v.envelopeUsed).toBe('ads_autonomy')
      expect(v.within).toBe(false)
    }
  })
})

describe('客户框信封 · 换了也只放宽学习期那一条', () => {
  it('🔴 夹带加钱（改后比改前多）→ 按严格信封判，读不到学习期照拒', () => {
    const v = verdict({ request: { kind: 'budget_change', afterCents: 7000 } })
    expect(v.envelopeUsed).toBe('client_frame')
    expect(v.within).toBe(false)
    expect(v.reasons.join()).toContain('读不到学习期状态')
  })

  it('🔴 读不到原预算的「减预算」不算只减，照严格判', () => {
    const v = verdict({ facts: facts({ beforeCents: null }) })
    expect(v.within).toBe(false)
  })

  it('🔴 一次减超过两成 → 拒', () => {
    const v = verdict({ request: { kind: 'budget_change', afterCents: 3000 } })
    expect(v.within).toBe(false)
    expect(v.reasons.join()).toContain('超过信封允许的 20%')
  })

  it('🔴 距上次改动不到 72 小时 → 拒', () => {
    const v = verdict({ facts: facts({ hoursSinceLastChange: 10 }) })
    expect(v.within).toBe(false)
    expect(v.reasons.join()).toContain('72 小时')
  })

  it('🔴 读到了、明确还在学习期 → 照拒', () => {
    const v = verdict({ facts: facts({ learningStage: 'LEARNING' }) })
    expect(v.within).toBe(false)
    expect(v.reasons.join()).toContain('学习期')
  })

  it('🔴 在 Meta 对比测试里 → 拒', () => {
    expect(verdict({ facts: facts({ adStudyCount: 1 }) }).within).toBe(false)
  })

  it('🔴 没有撤回处理函数 → 拒（框里做的必须撤得回）', () => {
    expect(verdict({ facts: facts({ hasRollbackHandler: false }) }).within).toBe(false)
  })

  it('🔴 客户没设日上限 → 拒', () => {
    expect(verdict({ facts: facts({ dailyCapCents: null }) }).within).toBe(false)
  })

  it('🔴 暂停请求夹带非 0 的改后预算 → 不算只减，照严格判', () => {
    const v = verdict({ actionKey: 'ads.pause_unit', request: { kind: 'pause', afterCents: 100 } })
    expect(v.within).toBe(false)
  })
})

describe('🔴 客户框信封 · 停组不许把广告全关掉', () => {
  it('停完这个账户就没有别的组在投 → 拒', () => {
    const v = verdict({ actionKey: 'ads.pause_unit', request: PAUSE, facts: facts({ otherDeliveringAdsetsInAccount: 0 }) })
    expect(v.envelopeUsed).toBe('client_frame')
    expect(v.within).toBe(false)
    expect(v.reasons).toContain('停完这个账户就没有在投的广告组了，框里不许把广告全关掉')
  })

  it('读不到还有没有别的组在投（null / 缺省 / 不是整数）→ 拒', () => {
    for (const n of [null, undefined, 1.5, Number.NaN]) {
      const v = verdict({ actionKey: 'ads.pause_unit', request: PAUSE, facts: facts({ otherDeliveringAdsetsInAccount: n }) })
      expect(v.within).toBe(false)
      expect(v.reasons.join()).toContain('框里不许把广告全关掉')
    }
  })

  it('别的条件也不满足时，原因一起列出', () => {
    const v = verdict({ actionKey: 'ads.pause_unit', request: PAUSE, facts: facts({ otherDeliveringAdsetsInAccount: 0, hoursSinceLastChange: 10 }) })
    expect(v.reasons.join()).toContain('72 小时')
    expect(v.reasons.join()).toContain('框里不许把广告全关掉')
  })

  it('减预算不看这一条（减钱不会把广告关掉）', () => {
    expect(verdict({ facts: facts({ otherDeliveringAdsetsInAccount: 0 }) }).within).toBe(true)
  })

  it('人按的停组不受这一条影响（人工止损信封照旧）', () => {
    const v = verdict({ triggeredBy: 'human', actionKey: 'ads.pause_unit', request: PAUSE, facts: facts({ otherDeliveringAdsetsInAccount: 0 }) })
    expect(v.envelopeUsed).toBe('human_stop')
  })
})
