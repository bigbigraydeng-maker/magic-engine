import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../loader', () => ({ loadLedgerInput: vi.fn() }))
vi.mock('@/lib/ads-strategy/portfolio/diagnostics/loader', () => ({ loadDiagnosisInput: vi.fn() }))
vi.mock('../scope', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../scope')>()),
  ledgerScopeFrom: vi.fn(),
}))

import { loadDiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/loader'
import type { DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import { loadLedgerInput, type LedgerLoad } from '../loader'
import { readAudienceLedger } from '../read'
import { ledgerScopeFrom } from '../scope'
import { ACCT_JIA, ACCT_YI, EXAM_NOW_MS, examA } from './fixtures/exam-a'

const load = vi.mocked(loadLedgerInput)
const diagnosis = vi.mocked(loadDiagnosisInput)
const scope = vi.mocked(ledgerScopeFrom)

const DIAG: DiagnosisInput = {
  clientId: 'c1', date: '2026-03-14', evaluatedAt: '2026-03-15T00:00:00Z',
  outcome: { leading: null, primary: null, targetCostPerPrimary: null, minPrimaryPerUnit: 5 },
  outcomeConfigured: false, messagingReferralAvailable: false, digestRecipients: [], clientPageId: null, accounts: [],
}

function okLoad(): LedgerLoad {
  return { input: examA(), clientLabel: '客户甲', timezone: 'Pacific/Auckland', spendRows: [] }
}

describe('readAudienceLedger（台账页、每周提议、主脑共用的读台账入口）', () => {
  beforeEach(() => {
    load.mockReset()
    diagnosis.mockReset()
    scope.mockReset()
    diagnosis.mockResolvedValue(DIAG)
    scope.mockReturnValue({
      [ACCT_JIA]: { kind: 'own', adsetIds: ['as_1', 'as_2', 'as_3'], droppedOther: 0 },
      [ACCT_YI]: { kind: 'own', adsetIds: ['as_old'], droppedOther: 0 },
    })
  })

  it('读得到：返回台账 + 按编号排好的断点 + 客户名 + 时区 + 成绩单同一份诊断输入', async () => {
    load.mockResolvedValue(okLoad())
    const r = await readAudienceLedger('c1', { nowMs: EXAM_NOW_MS })
    if ('error' in r) throw new Error(r.error)
    expect(r.ledger.adsets.map(a => a.id)).toEqual(['as_1', 'as_2', 'as_3'])
    expect(r.breakpoints.map(b => b.code)).toEqual(['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'])
    expect(r.clientLabel).toBe('客户甲')
    expect(r.timezone).toBe('Pacific/Auckland')
    expect(r.diagnosis).toBe(DIAG)
    // 诊断按昨天读（跟成绩单同一天）
    expect(diagnosis.mock.calls[0][1]).toBe('2026-03-14')
  })

  it('默认向 Facebook 只读补查名单细节；可以关掉', async () => {
    load.mockResolvedValue(okLoad())
    await readAudienceLedger('c1', { nowMs: EXAM_NOW_MS })
    await readAudienceLedger('c1', { nowMs: EXAM_NOW_MS, fetchDetails: false })
    expect(load.mock.calls.map(c => c[1].fetchDetails)).toEqual([true, false])
  })

  it('读成绩单数据出错：台账照出，但一个组都不算、标 partial（不把别家的组当成客户的）', async () => {
    load.mockResolvedValue(okLoad())
    diagnosis.mockRejectedValue(new Error('db down'))
    const r = await readAudienceLedger('c1', { nowMs: EXAM_NOW_MS })
    if ('error' in r) throw new Error(r.error)
    expect(r.diagnosis).toBeNull()
    expect(r.ledger.adsets).toEqual([])
    expect(r.ledger.adsetScope).toBe('partial')
    expect(r.breakpoints.map(b => b.code)).not.toContain('B1')
  })

  it('读库出错：原样带回大白话错误，不抛', async () => {
    load.mockResolvedValue({ error: '这个客户没有登记广告账户' })
    await expect(readAudienceLedger('c1', { nowMs: EXAM_NOW_MS })).resolves.toEqual({ error: '这个客户没有登记广告账户' })
  })

  it('拼台账时出意外：返回错误，不抛', async () => {
    const bad = okLoad()
    ;(bad.input as { adsets: unknown }).adsets = null
    load.mockResolvedValue(bad)
    await expect(readAudienceLedger('c1', { nowMs: EXAM_NOW_MS })).resolves.toEqual({ error: '台账拼不出来' })
  })
})
