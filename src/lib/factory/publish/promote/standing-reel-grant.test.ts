import { describe, expect, it } from 'vitest'
import {
  REEL_STANDING_AUTHORIZER, addDays, grantApprover, readReelAutoAuthorize, standingArmDecision, standingFaceHold, standingReelAllowed,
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
    const base = { prior: null, today: '2026-12-11', excluded: false, faceHold: null, fingerprint: null }
    expect(standingArmDecision({ ...base, publishOn: 'invalid' })).toEqual({ arm: false, reason: 'no_publish_day' })
    expect(standingArmDecision({ ...base, publishOn: '2026-12-11' })).toEqual({ arm: true })
  })
})

describe('正脸规则：系统授权只放「没拍到能认出的人」或「登记了主页可用的出镜同意」的 Reel', () => {
  const checked = (counts: number[]) => ({
    maliang_check: { check_version: 'v2', status: 'pass', identifiable_faces: counts.map((count) => ({ count, t_start: 0, t_end: 5 })) },
  })
  const consent = (over: Record<string, unknown> = {}) => ({
    talent_consent: {
      status: 'granted', scope: ['facebook_organic'], subject: 'guest couple', confirmed_by: 'admin@example.com',
      confirmed_at: '2026-12-11T00:00:00.000Z', evidence: 'client email 2026-12-11', ...over,
    },
  })

  it('马良看过、没有能认出的人 → 放', () => {
    expect(standingFaceHold({ brief: {}, output: checked([]) })).toBeNull()
    expect(standingFaceHold({ brief: {}, output: checked([0]) })).toBeNull()
  })

  it('拍到能认出的人、没登记同意 → 拦（客人正脸片就是这种）', () => {
    expect(standingFaceHold({ brief: {}, output: checked([1]) })).toBe('faces_need_consent')
  })

  it('登记了同意且包括主页自然发布 → 放；只同意投广告 / 登记成「不需要」→ 仍拦', () => {
    expect(standingFaceHold({ brief: consent(), output: checked([2]) })).toBeNull()
    expect(standingFaceHold({ brief: consent({ scope: ['meta_ads'] }), output: checked([2]) })).toBe('faces_need_consent')
    expect(standingFaceHold({ brief: consent({ status: 'not_needed', scope: [] }), output: checked([1]) })).toBe('faces_need_consent')
  })

  it('马良没看过 / 看的是旧版 / 同意记录写坏了 → 一律拦', () => {
    expect(standingFaceHold({ brief: {}, output: {} })).toBe('faces_unchecked')
    expect(standingFaceHold({ brief: {}, output: { maliang_check: { check_version: 'v1', status: 'pass', identifiable_faces: [] } } })).toBe('faces_unchecked')
    expect(standingFaceHold({ brief: { talent_consent: { status: 'granted' } }, output: checked([]) })).toBe('consent_invalid')
  })

  it('被拦的 Reel 到了日子也不授权；日子还没到的照旧按日子跳过', () => {
    const base = { prior: null, today: '2026-12-11', excluded: false, fingerprint: null }
    expect(standingArmDecision({ ...base, publishOn: '2026-12-11', faceHold: 'faces_need_consent' })).toEqual({ arm: false, reason: 'faces_need_consent' })
    expect(standingArmDecision({ ...base, publishOn: '2026-12-20', faceHold: 'faces_need_consent' })).toEqual({ arm: false, reason: 'too_far_ahead' })
  })
})
