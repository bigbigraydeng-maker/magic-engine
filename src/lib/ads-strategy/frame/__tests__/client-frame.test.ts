/**
 * 客户的广告「框」：读法和形状。没配 = null（「没定」）；读不到 / 形状不对 = ok:false + 原因，绝不当成「没定」。
 * 测试里的数全是假的，跟任何真客户无关。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeRecordingSupabase } from '@/lib/ads-line-selftest/__tests__/recording-supabase'
import { CLIENT_FRAME_ACTION_KEY, frameFromRows, loadClientAdsFrame, parseFrameMetadata, type FramePolicyRow } from '../client-frame'

const NOW = new Date('2026-12-14T20:00:00Z')
const CLIENT = 'test-client'

function metadata(over: Record<string, unknown> = {}) {
  return {
    currency: 'nzd',
    monthly_cap: { amount: 8000, channels: ['meta', 'google_search', 'youtube', 'meta'] },
    max_cost_per_qualified: { amount: 300, judged_channels: ['meta'] },
    no_touch: ['测试用：不许碰的一件事', '', 7],
    trial_budget: 0,
    decided_by: ' 测试 ',
    decided_on: '2026-12-01',
    ...over,
  }
}

function row(over: Partial<FramePolicyRow> = {}): FramePolicyRow {
  return { mode: 'require_approval', metadata: metadata(), effective_from: '2026-12-01T00:00:00Z', effective_to: null, ...over }
}

describe('拆框的设置', () => {
  it('形状对 → 拆成框；币种转大写、重复的几样去重、空的不许碰条目丢掉', () => {
    expect(parseFrameMetadata(metadata(), 'require_approval')).toEqual({
      ok: true,
      value: {
        currency: 'NZD',
        monthlyCap: { amount: 8000, channels: ['meta', 'google_search', 'youtube'] },
        maxCostPerQualified: { amount: 300, judgedChannels: ['meta'] },
        noTouch: ['测试用：不许碰的一件事'],
        trialBudget: 0,
        aiActsInside: false,
        decidedBy: '测试',
        decidedOn: '2026-12-01',
      },
    })
  })

  it('只定了一样 → 另一样是「没定」（null）；auto_approve = AI 可在框里自己做', () => {
    const r = parseFrameMetadata(metadata({ monthly_cap: undefined, trial_budget: undefined }), 'auto_approve')
    expect(r.ok && r.value && [r.value.monthlyCap, r.value.trialBudget, r.value.aiActsInside]).toEqual([null, null, true])
  })

  it('🔴 形状不对 → 读不成，说清哪里不对（不当成没定）', () => {
    const cases: Array<[unknown, string]> = [
      [null, 'metadata 不是一个对象'],
      [[1], 'metadata 不是一个对象'],
      [metadata({ currency: 'NZ' }), '币种要写三个字母，比如 NZD'],
      [metadata({ currency: undefined }), '币种要写三个字母，比如 NZD'],
      [metadata({ monthly_cap: { amount: 0, channels: ['meta'] } }), '每月上限要有大于 0 的金额和算在内的几样'],
      [metadata({ monthly_cap: { amount: '8000', channels: ['meta'] } }), '每月上限要有大于 0 的金额和算在内的几样'],
      [metadata({ monthly_cap: { amount: 8000, channels: [] } }), '每月上限要有大于 0 的金额和算在内的几样'],
      [metadata({ monthly_cap: { amount: 8000, channels: ['tiktok'] } }), '每月上限要有大于 0 的金额和算在内的几样'],
      [metadata({ max_cost_per_qualified: { amount: -1, judged_channels: ['meta'] } }), '每个合格客人上限要有大于 0 的金额和拿它判哪几样'],
      [metadata({ max_cost_per_qualified: { amount: 300 } }), '每个合格客人上限要有大于 0 的金额和拿它判哪几样'],
    ]
    for (const [m, why] of cases) expect(parseFrameMetadata(m, 'require_approval')).toEqual({ ok: false, reason: `框的设置格式不对：${why}` })
  })
})

describe('挑今天生效的那一行', () => {
  it('没有行 / 还没生效 / 已过期 → 没定（null）', () => {
    expect(frameFromRows([], NOW)).toEqual({ ok: true, value: null })
    expect(frameFromRows([row({ effective_from: '2026-12-20T00:00:00Z' })], NOW)).toEqual({ ok: true, value: null })
    expect(frameFromRows([row({ effective_to: '2026-12-10T00:00:00Z' })], NOW)).toEqual({ ok: true, value: null })
    expect(frameFromRows([row({ effective_from: 'not a date' })], NOW)).toEqual({ ok: true, value: null })
  })

  it('框收回（deny）→ 当没配', () => {
    expect(frameFromRows([row({ mode: 'deny' })], NOW)).toEqual({ ok: true, value: null })
  })

  it('一行生效、一行过期 → 用生效那行', () => {
    const r = frameFromRows([row({ effective_to: '2026-12-01T00:00:00Z', effective_from: '2026-11-01T00:00:00Z', metadata: metadata({ currency: 'AUD' }) }), row()], NOW)
    expect(r.ok && r.value?.currency).toBe('NZD')
  })

  it('🔴 两行同时生效 / mode 不认识 → 读不成，不瞎挑', () => {
    expect(frameFromRows([row(), row()], NOW)).toEqual({ ok: false, reason: '框有两行同时生效，不知道用哪一行' })
    expect(frameFromRows([row({ mode: 'maybe' })], NOW)).toEqual({ ok: false, reason: '框的设置格式不对：mode 不认识' })
  })
})

describe('从库里读（对着假库真跑查询）', () => {
  it('🔴 只读、只读这家客户的框那一行；别家客户、别的动作类型的行不碰', async () => {
    const fake = makeRecordingSupabase({
      client_automation_policies: [
        { client_id: CLIENT, action_key: CLIENT_FRAME_ACTION_KEY, ...row() },
        { client_id: CLIENT, action_key: 'ads.pause_adset', ...row({ metadata: { junk: true } }) },
        { client_id: 'other', action_key: CLIENT_FRAME_ACTION_KEY, ...row() },
      ],
    })
    const r = await loadClientAdsFrame(fake.client as never, CLIENT, NOW)
    expect(r.ok && r.value?.maxCostPerQualified?.amount).toBe(300)
    expect(fake.ops.every(o => o.op === 'select')).toBe(true)
    expect(fake.ops[0].filters).toEqual([
      { op: 'eq', col: 'client_id', val: CLIENT },
      { op: 'eq', col: 'action_key', val: CLIENT_FRAME_ACTION_KEY },
    ])
  })

  it('🔴 读库出错 → 读不成，写原因', async () => {
    const sb = { from: () => ({ select: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error: { message: 'boom' } }) }) }) }) }
    expect(await loadClientAdsFrame(sb as never, CLIENT, NOW)).toEqual({ ok: false, reason: '框读不到（boom）' })
  })
})

describe('共享代码不点名任何客户、不写任何钱数', () => {
  it('框的读法文件里没有客户编号、客户称呼和金额', () => {
    const text = readFileSync(path.resolve(__dirname, '../client-frame.ts'), 'utf8')
    expect(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(text)).toBe(false)
    expect(new RegExp(`\\b${['C', 'TS'].join('')}\\b`).test(text)).toBe(false)
    expect(text.match(/\b\d{3,}\b/g) ?? []).toEqual([])
  })
})
