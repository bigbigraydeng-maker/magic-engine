import { describe, expect, it } from 'vitest'
import {
  REEL_STANDING_AUTHORIZER, addDays, grantApprover, readReelAutoAuthorize, standingArmDecision, standingReelAllowed,
} from './standing-reel-grant'

const ON = { reel_auto_authorize: { enabled: true, basis: 'PM 2026-12-11 approved bot release for template posts' } }

describe('Reel 常设授权开关（客户设置）', () => {
  it('只有 enabled === true 且写了依据才算开', () => {
    expect(readReelAutoAuthorize(ON)).toEqual({ enabled: true, basis: ON.reel_auto_authorize.basis })
    for (const config of [null, 'x', {}, { reel_auto_authorize: { enabled: 'true', basis: 'b' } },
      { reel_auto_authorize: { enabled: true } }, { reel_auto_authorize: { enabled: true, basis: '   ' } },
      { reel_auto_authorize: { enabled: true, basis: 'b'.repeat(301) } }]) {
      expect(readReelAutoAuthorize(config)).toEqual({ enabled: false, basis: null })
    }
  })

  it('总闸：没设 / 空 / false 才放行，其它任何值都关', () => {
    expect(standingReelAllowed(ON, undefined)).toBe(true)
    expect(standingReelAllowed(ON, '')).toBe(true)
    expect(standingReelAllowed(ON, 'false')).toBe(true)
    for (const v of ['true', '1', 'yes', 'off']) expect(standingReelAllowed(ON, v)).toBe(false)
    expect(standingReelAllowed({}, undefined)).toBe(false)
  })

  it('到点核对时：人的授权看是不是管理员；系统授权只在开关还开着时算数', () => {
    const isAdmin = (e: string) => e === 'boss@example.com'
    expect(grantApprover(isAdmin, false)('boss@example.com')).toBe(true)
    expect(grantApprover(isAdmin, true)(REEL_STANDING_AUTHORIZER)).toBe(true)
    expect(grantApprover(isAdmin, false)(REEL_STANDING_AUTHORIZER)).toBe(false)
    expect(grantApprover(isAdmin, true)('someone@example.com')).toBe(false)
    expect(grantApprover(isAdmin, true)('system:story-auto-authorize')).toBe(false)
  })

  it('日期加减跨月、跨年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
  })

  it('日子格式不对 → 不授权', () => {
    const base = { prior: null, today: '2026-12-11', excluded: false, fingerprint: null }
    expect(standingArmDecision({ ...base, publishOn: 'invalid' })).toEqual({ arm: false, reason: 'no_publish_day' })
    expect(standingArmDecision({ ...base, publishOn: '2026-12-11' })).toEqual({ arm: true })
  })
})
