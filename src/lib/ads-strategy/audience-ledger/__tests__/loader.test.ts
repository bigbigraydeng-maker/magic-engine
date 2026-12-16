import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))

import { accountIdForms, latestPresentRows, missedDays } from '../loader'

type SnapRow = Parameters<typeof latestPresentRows>[0][number]

function snap(p: Partial<SnapRow> & Pick<SnapRow, 'entity_id' | 'captured_at'>): SnapRow {
  return {
    id: `${p.entity_id}-${p.captured_at}`, entity_name: null, ad_account_id: 'act_100', level: 'adset',
    effective_status: 'ACTIVE', optimization_goal: null, destination_type: null, included_audience_ids: [],
    excluded_audience_ids: [], advantage_audience: null, audience_subtype: null, audience_count_lower: null,
    audience_retention_days: null, audience_created_at: null, capture_reason: 'daily', ...p,
  }
}

describe('accountIdForms（子牙复审：库里存登记表原样，可能带也可能不带 act_）', () => {
  it('两种写法都查，去重', () => {
    expect(accountIdForms(['act_100', '200', 'act_100']).sort()).toEqual(['100', '200', 'act_100', 'act_200'])
  })
})

describe('missedDays（每天回报任务漏跑的日子）', () => {
  it('从窗口起点和第一次写回报那天里晚的那天起，到今天之前，没跑的日子', () => {
    const ran = new Set(['2026-03-10', '2026-03-12'])
    expect(missedDays('2026-03-01', '2026-03-10', '2026-03-14', ran)).toEqual(['2026-03-11', '2026-03-13'])
    expect(missedDays('2026-03-12', '2026-03-10', '2026-03-14', ran)).toEqual(['2026-03-13'])
  })

  it('今天不算（今天的任务可能还没到点）', () => {
    expect(missedDays('2026-03-14', '2026-03-01', '2026-03-14', new Set())).toEqual([])
  })
})

describe('latestPresentRows（每个实体取最新一行）', () => {
  it('同一实体取最新；「消失」的不要', () => {
    const rows = [
      snap({ entity_id: 'a', captured_at: '2026-03-14T10:00:00Z', effective_status: 'PAUSED' }),
      snap({ entity_id: 'a', captured_at: '2026-03-15T10:00:00Z', effective_status: 'ACTIVE' }),
      snap({ entity_id: 'b', captured_at: '2026-03-15T10:00:00Z', capture_reason: 'disappeared' }),
    ]
    const out = latestPresentRows(rows)
    expect(out.map(r => [r.entity_id, r.effective_status])).toEqual([['a', 'ACTIVE']])
  })

  it('比同账户同层最新一轮旧 36 小时以上的不要（已经不在了）', () => {
    const rows = [
      snap({ entity_id: 'new', captured_at: '2026-03-15T10:00:00Z' }),
      snap({ entity_id: 'recent', captured_at: '2026-03-14T00:00:00Z' }),
      snap({ entity_id: 'gone', captured_at: '2026-03-13T00:00:00Z' }),
    ]
    expect(latestPresentRows(rows).map(r => r.entity_id).sort()).toEqual(['new', 'recent'])
  })
})
