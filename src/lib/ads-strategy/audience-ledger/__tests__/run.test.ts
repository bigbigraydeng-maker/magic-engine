import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

import type { QualifiedBlock, QualifiedRow } from '@/lib/ads-strategy/portfolio/qualified-leads'
import { buildLedger } from '../build'
import { detectBreakpoints } from '../breakpoints'
import { failedClientReceipt, finishWeekly, modelSkipped, toWeeklyUnits, type PreparedWeeklyOk } from '../run'
import { buildModelFacts } from '../weekly-proposal'
import type { AdsetInput } from '../types'
import { examA } from './fixtures/exam-a'

const ASOF = '2026-03-15'

function adset(id: string, destinationType: string | null, optimizationGoal: string | null): AdsetInput {
  return {
    id, name: id, adAccountId: 'act_100', effectiveStatus: 'ACTIVE', optimizationGoal, destinationType,
    includedAudienceIds: [], excludedAudienceIds: [], advantageAudience: null, spend30d: 0, lastSpendDay: null,
  }
}

function row(id: string, leads: number, qualified: number): QualifiedRow {
  return {
    id, name: id, level: 'adset', stoppedLast7d: false, leads,
    qualified: { total: qualified, human: qualified, system: 0, ai: 0, unknown: 0 },
    followedNotQualified: 0, noFollowup: 0, observing: 0,
  }
}

function block(rows: QualifiedRow[], configured = true): QualifiedBlock {
  return { window: { start: '2026-02-13', end: '2026-03-14' }, observeDays: 14, configured, staleStageKeys: [], rows, unattributedQualified: 0 }
}

const units = [
  { id: 'u_form', name: '表单组', level: 'adset' as const, adsetIds: ['as_form'], spentLast7d: true },
  { id: 'u_zero', name: '花了钱没客人', level: 'adset' as const, adsetIds: ['as_zero'], spentLast7d: true },
  { id: 'u_view', name: '播放组', level: 'adset' as const, adsetIds: ['as_view'], spentLast7d: true },
]
const adsets = [adset('as_form', 'ON_AD', 'LEAD_GENERATION'), adset('as_zero', 'ON_AD', 'LEAD_GENERATION'), adset('as_view', null, 'THRUPLAY')]
const spendRows = [
  { adsetId: 'as_form', day: '2026-03-14', spend: 50 },
  { adsetId: 'as_form', day: '2026-03-07', spend: 20 },
  { adsetId: 'as_form', day: '2026-02-13', spend: 30 },
  { adsetId: 'as_form', day: '2026-02-12', spend: 999 },
  { adsetId: 'as_zero', day: '2026-03-10', spend: 400 },
  { adsetId: 'as_form', day: '2026-03-15', spend: 77 },
]

describe('toWeeklyUnits（上周成绩，魏征复审）', () => {
  it('合格块读到了、某组没有对应行 = 近 30 天 0 个客人，不是「读不到」', () => {
    const r = toWeeklyUnits({ units, block: block([row('u_form', 10, 6)]), adsets, spendRows, asOf: ASOF, clientPrimary: 'lead' })
    const zero = r.units.find(u => u.id === 'u_zero')
    expect(zero).toMatchObject({ leads30d: 0, qualified30d: 0, lastWeekSpend: 400, resultType: 'lead' })
    expect(r.qualifiedConfigured).toBe(true)
    expect(r.qualifiedReadFailed).toBe(false)
  })

  it('花费窗口：上周 = 昨天往前 7 天；近 30 天 = 昨天往前 30 天；今天不算', () => {
    const r = toWeeklyUnits({ units, block: block([row('u_form', 10, 6)]), adsets, spendRows, asOf: ASOF, clientPrimary: 'lead' })
    const form = r.units.find(u => u.id === 'u_form')
    // 03-08 ~ 03-14 只有 03-14 的 50；03-07 不在上周
    expect(form?.lastWeekSpend).toBe(50)
    // 02-13 ~ 03-14：50 + 20 + 30；02-12 和今天不算
    expect(form?.spend30d).toBe(100)
    expect(form).toMatchObject({ leads30d: 10, qualified30d: 6 })
  })

  it('播放组按组自己的结果种类判：不按合格客人判（resultType null）', () => {
    const r = toWeeklyUnits({ units, block: block([]), adsets, spendRows, asOf: ASOF, clientPrimary: 'lead' })
    expect(r.units.find(u => u.id === 'u_view')?.resultType).toBeNull()
  })

  it('合格块读库出错：标读不到，客人数为 null（不是 0）', () => {
    const r = toWeeklyUnits({ units, block: { error: '读库出错' }, adsets, spendRows, asOf: ASOF, clientPrimary: 'lead' })
    expect(r.qualifiedReadFailed).toBe(true)
    expect(r.qualifiedConfigured).toBe(false)
    expect(r.units.every(u => u.leads30d === null && u.qualified30d === null)).toBe(true)
  })

  it('客户没设合格口径：合格数为 null', () => {
    const r = toWeeklyUnits({ units, block: block([], false), adsets, spendRows, asOf: ASOF, clientPrimary: 'lead' })
    expect(r.qualifiedConfigured).toBe(false)
    expect(r.qualifiedReadFailed).toBe(false)
    expect(r.units.every(u => u.qualified30d === null)).toBe(true)
  })
})

function prepared(): PreparedWeeklyOk {
  const ledger = buildLedger(examA())
  const breakpoints = detectBreakpoints(ledger)
  return {
    ok: true, clientId: 'c1', ledger, breakpoints, facts: buildModelFacts(ledger, breakpoints),
    ctx: { clientLabel: '客户甲', weekLabel: '03-08 ~ 03-14', qualifiedConfigured: true, units: [] },
    budget: 10, ledgerUrl: 'https://example.test/ledger', weeklyError: null, prepareMs: 1234,
  }
}
const answer = { text: '{"proposals":[]}', costUsd: 0.01, error: null }

describe('finishWeekly（没推出去不能记成功，子牙复审）', () => {
  it.each(['no_chat_ids', 'telegram_unconfigured', 'send_failed'] as const)('真推却是 %s → 这个客户记失败', async (status) => {
    const sendTelegram = vi.fn(async () => status)
    const r = await finishWeekly(prepared(), answer, { dryRun: false, deps: { loadChatIds: async () => [], sendTelegram } })
    expect(r.receipt.ok).toBe(false)
    expect(r.receipt.error).toContain(status)
    expect(r.receipt.delivery).toBe(status)
  })

  it.each(['sent', 'partial_sent'] as const)('真推 %s → 成功', async (status) => {
    const r = await finishWeekly(prepared(), answer, {
      dryRun: false, deps: { loadChatIds: async () => ['1'], sendTelegram: vi.fn(async () => status) },
    })
    expect(r.receipt).toMatchObject({ ok: true, error: null, delivery: status, prepare_ms: 1234, weekly_error: null })
  })

  it('演练：不推、记成功，消息原文带回来', async () => {
    const sendTelegram = vi.fn(async () => 'sent' as const)
    const r = await finishWeekly(prepared(), answer, { dryRun: true, deps: { loadChatIds: async () => ['1'], sendTelegram } })
    expect(sendTelegram).not.toHaveBeenCalled()
    expect(r.receipt).toMatchObject({ ok: true, delivery: 'dry_run', dry_run: true })
    expect(r.message?.endsWith('以上是提议，开投要你点头。')).toBe(true)
  })
})

describe('回执：丢弃原因代号和模型原话（12-06 演练两条全被丢、回执查不出原因）', () => {
  const dropped = { text: JSON.stringify({ proposals: [{ audience: 'x', why: 'y', test: 'z', refs: ['aud_ghost'] }] }), costUsd: 0.01, error: null }

  it('演练：记丢弃原因代号，存模型原话', async () => {
    const r = await finishWeekly(prepared(), dropped, { dryRun: true, deps: { loadChatIds: async () => ['1'], sendTelegram: vi.fn(async () => 'sent' as const) } })
    expect(r.receipt).toMatchObject({ model_status: 'all_dropped', proposals_dropped: 1, proposals_drop_reasons: ['refs_unknown'], model_raw: dropped.text })
    expect(r.message).toContain('这周模型提了 1 条，都没过核对')
  })

  it('真推：照记丢弃原因代号，不存模型原话', async () => {
    const r = await finishWeekly(prepared(), dropped, { dryRun: false, deps: { loadChatIds: async () => ['1'], sendTelegram: vi.fn(async () => 'sent' as const) } })
    expect(r.receipt).toMatchObject({ proposals_drop_reasons: ['refs_unknown'], model_raw: null, delivery: 'sent' })
  })

  it('读台账失败的回执也带这两个字段', () => {
    expect(failedClientReceipt('c1', true, 'x')).toMatchObject({ proposals_drop_reasons: [], model_raw: null })
  })
})

describe('回执：重问了没有、每次的状态（12-06 第二次演练读不出来、没有重问）', () => {
  const attempts = [
    { status: 'unreadable' as const, kept: 0, dropped: 0, drop_reasons: [], error: null, ms: 1000 },
    { status: 'used' as const, kept: 0, dropped: 0, drop_reasons: [], error: null, ms: 900 },
  ]
  const retried = { text: '{"proposals":[]}', costUsd: 0.02, error: null, attempts, chosenAttempt: 2, rawAttempts: ['坏的', '{"proposals":[]}'] }
  const deps = { loadChatIds: async () => ['1'], sendTelegram: vi.fn(async () => 'sent' as const) }

  it('演练：记重问、每次状态、用了第几次，两次原话都存', async () => {
    const r = await finishWeekly(prepared(), retried, { dryRun: true, deps })
    expect(r.receipt).toMatchObject({
      model_retried: true, model_attempts: attempts, model_chosen_attempt: 2,
      model_raw_attempts: ['坏的', '{"proposals":[]}'], model_status: 'used', model_cost_usd: 0.02,
    })
  })

  it('真推：照记状态，原话一律不存', async () => {
    const r = await finishWeekly(prepared(), retried, { dryRun: false, deps })
    expect(r.receipt).toMatchObject({ model_retried: true, model_raw: null, model_raw_attempts: null })
  })

  it('没问过模型（台账不全 / 读台账失败）：没有重问、没有次数', async () => {
    expect(failedClientReceipt('c1', true, 'x')).toMatchObject({ model_retried: false, model_attempts: [], model_chosen_attempt: null, model_raw_attempts: null })
    const r = await finishWeekly(prepared(), answer, { dryRun: true, deps })
    expect(r.receipt).toMatchObject({ model_retried: false, model_attempts: [], model_chosen_attempt: null, model_raw_attempts: [] })
  })
})

describe('台账不全时不请模型（子牙、魏征第二轮）', () => {
  it('就算有模型回答也不用：状态记 skipped、一条不留，消息写不请模型', async () => {
    const p = prepared()
    p.ledger = { ...p.ledger, adsetScope: 'partial' }
    expect(modelSkipped(p)).toBe(true)
    const good = {
      text: JSON.stringify({ proposals: [{ audience: 'x', why: '单开试', test: '单开一个组', refs: [p.ledger.audiences[0].id] }] }),
      costUsd: 0.01, error: null,
    }
    const r = await finishWeekly(p, good, { dryRun: true, deps: { loadChatIds: async () => ['1'], sendTelegram: vi.fn(async () => 'sent' as const) } })
    expect(r.receipt).toMatchObject({ model_status: 'skipped', proposals_kept: 0, ok: true })
    expect(r.message).toContain('这周不请模型提议')
  })

  it('台账齐全时照常请模型', () => {
    expect(modelSkipped(prepared())).toBe(false)
  })
})
