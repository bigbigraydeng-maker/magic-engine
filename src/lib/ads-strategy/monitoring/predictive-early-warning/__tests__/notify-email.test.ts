import { describe, expect, it } from 'vitest'
import { buildEarlyWarningSubject, buildEarlyWarningText, type EarlyWarningEmailFacts } from '../notify-email'

const BASE = { clientName: 'Demo Client', clientId: '00000000-0000-0000-0000-000000000099', accountDay: '2026-11-15', currency: 'NZD' }
const SPIKE: EarlyWarningEmailFacts = {
  ...BASE, kind: 'cpl_spike', level: 'adset', entityId: '123', entityName: 'Group A', metric: 'leads',
  spendMajor: 98.17, resultCount: 4, todayCprMajor: 24.54, baselineCprMajor: 13.33, baselineDays: 3,
}

describe('early warning wording', () => {
  it('spike: name, cost, percent, small-sample note, and no write action promised', () => {
    const text = buildEarlyWarningText(SPIKE)
    expect(text).toContain('广告组「Group A」今天每条表单的成本 24.54 NZD，比前几天贵 84%')
    expect(text).toContain('前 3 天平均每个 13.33 NZD')
    expect(text).toContain('条数还少')
    expect(text).toContain('没有自动暂停或改预算')
    expect(text).not.toContain('123')
    expect(buildEarlyWarningSubject(SPIKE)).toContain('Demo Client')
  })

  it('spike with no result yet never prints a made-up cost', () => {
    const text = buildEarlyWarningText({ ...SPIKE, resultCount: 0, todayCprMajor: null })
    expect(text).toContain('今天花了 98.17 NZD，还没有表单')
    expect(text).not.toContain('null')
  })

  it('other kinds', () => {
    expect(buildEarlyWarningText({ ...BASE, kind: 'yesterday_over_target', metric: 'leads', spendMajor: 261.48, resultCount: 19, targetMajor: 9 }))
      .toContain('昨天每条表单的成本 13.76 NZD，高过合格线')
    expect(buildEarlyWarningText({ ...BASE, kind: 'yesterday_over_target', metric: 'leads', spendMajor: 60, resultCount: 0, targetMajor: 9 }))
      .toContain('一个表单都没有')
    expect(buildEarlyWarningText({ ...BASE, kind: 'under_delivery', spendMajor: 10, usualMajor: 60 })).toContain('平时这个时候大约 60.00 NZD')
    expect(buildEarlyWarningText({ ...BASE, kind: 'spend_over_cap_margin', capMajor: 200, spendMajor: 262, forecast: false })).toContain('昨天花超')
    expect(buildEarlyWarningText({ ...BASE, kind: 'spend_over_cap_margin', capMajor: 200, spendMajor: 262, forecast: true })).toContain('预计')
  })
})
