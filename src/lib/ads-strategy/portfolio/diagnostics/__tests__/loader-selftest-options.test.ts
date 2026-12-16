/**
 * 诊断加载器 · 给广告线自测加的三个开关（accountIds / allowMetaReads / outcome）。
 *
 * 1. 不传开关 → 跟原来完全一样：读客户登记的账户、查共用、D1 预筛命中就取 Meta 令牌拉小时数据、读结果设置。
 * 2. 传了开关 → 不读登记、不扫全表查共用、D1 预筛命中也不碰 Meta、结果目标用传进来的。
 * 预筛强制命中（d1NeedsHourly → true），这样「不碰 Meta」不是因为没走到那一步。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingSupabase, type RecordingSupabase } from '@/lib/ads-line-selftest/__tests__/recording-supabase'

const state = vi.hoisted(() => ({ fake: null as RecordingSupabase | null }))
const m = vi.hoisted(() => ({
  token: vi.fn(),
  hourly: vi.fn(),
  accountIds: vi.fn(),
  shared: vi.fn(),
  outcome: vi.fn(),
  strategy: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: (t: string) => state.fake!.client.from(t) } }))
vi.mock('@/lib/meta/token-manager', () => ({ getMetaTokenForClient: m.token }))
vi.mock('@/lib/meta/entity-settings', () => ({ fetchHourlyAdsetSpend: m.hourly }))
vi.mock('@/lib/meta/client-ad-accounts', () => ({ getClientAdAccountIds: m.accountIds, findSharedAdAccounts: m.shared }))
vi.mock('../../outcome-config', () => ({ loadOutcomeConfig: m.outcome }))
vi.mock('@/lib/ads-strategy/config', () => ({ loadAdStrategyConfigWithSource: m.strategy }))
vi.mock('../d1-delivery-stall', async (orig) => ({ ...(await orig<typeof import('../d1-delivery-stall')>()), d1NeedsHourly: () => true }))

import { loadDiagnosisInput } from '../loader'
import { emptyOutcomeConfig, type OutcomeConfig } from '../../outcome-ladder'

const GIVEN: OutcomeConfig = { leading: null, primary: 'lead', targetCostPerPrimary: 40, minPrimaryPerUnit: 5 }

beforeEach(() => {
  vi.clearAllMocks()
  state.fake = makeRecordingSupabase({ clients: [{ id: 'client-1', facebook_page_id: null }] })
  m.token.mockResolvedValue('tok')
  m.hourly.mockResolvedValue({ complete: true, rows: [] })
  m.accountIds.mockResolvedValue(['act_9'])
  m.shared.mockResolvedValue({ shared: new Set<string>() })
  m.outcome.mockResolvedValue({ config: emptyOutcomeConfig(), source: 'no_row' })
})

describe('loadDiagnosisInput — 自测开关', () => {
  it('不传开关 → 原样：读登记、查共用、预筛命中就取 Meta 令牌拉小时数据、读结果设置', async () => {
    const input = await loadDiagnosisInput('client-1', '2026-12-03', '2026-12-04T00:00:00Z', { digestRecipients: [] })
    expect(m.accountIds).toHaveBeenCalledWith('client-1')
    expect(m.shared).toHaveBeenCalled()
    expect(m.token).toHaveBeenCalledWith('client-1')
    expect(m.hourly).toHaveBeenCalled()
    expect(m.outcome).toHaveBeenCalledWith('client-1')
    expect(input.accounts.map(a => a.adAccountId)).toEqual(['act_9'])
    expect(input.outcomeConfigured).toBe(false)
  })

  it('🔴 传了开关 → 不读登记、不扫共用、预筛命中也不碰 Meta、结果目标用传进来的', async () => {
    const input = await loadDiagnosisInput('client-1', '2026-12-03', '2026-12-04T00:00:00Z', { digestRecipients: [] }, {
      unregisteredAccountIds: ['act_selftest'], allowMetaReads: false, outcome: GIVEN,
    })
    expect(m.accountIds).not.toHaveBeenCalled()
    expect(m.shared).not.toHaveBeenCalled()
    expect(m.token).not.toHaveBeenCalled()
    expect(m.hourly).not.toHaveBeenCalled()
    expect(m.outcome).not.toHaveBeenCalled()
    expect(input.accounts.map(a => [a.adAccountId, a.shared, a.hourlyError])).toEqual([['act_selftest', false, 'Meta reads disabled']])
    expect(input.outcome).toEqual(GIVEN)
    expect(input.outcomeConfigured).toBe(true)
  })
})
