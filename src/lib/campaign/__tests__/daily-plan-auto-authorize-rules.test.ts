import { describe, expect, it } from 'vitest'

import {
  IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL,
  STALE_UNARMED_GRANT_MS,
  decideAutoGrant,
  grantLifetimeDays,
  grantableDates,
  isImagePostAutoAuthorizeKilled,
  isSystemGrant,
  readImagePostAutoAuthorize,
  readImagePostLivePublish,
  type PlanFacts,
} from '../daily-plan-auto-authorize-rules'
import type { AutoPublishAuthorization } from '../daily-plan-auto-publish'

const NOW = new Date('2026-10-11T18:00:00Z') // 07:00 NZ on 10-12
const TODAY = '2026-10-12'
const PLAN_REV = '2026-10-01T00:00:00.000Z'
const REVIEW_REV = '10000000-0000-0000-0000-000000000001'

function facts(overrides: Partial<PlanFacts> = {}): PlanFacts {
  return {
    planId: 'plan-1', campaignId: 'camp-1', planRevision: PLAN_REV, reviewRevision: REVIEW_REV,
    postDates: ['2026-10-11', TODAY, '2026-10-13', '2026-10-14'],
    queueReceipt: 'current', systemReceiptRequestId: null, publishedDates: [], recalledDates: [], ...overrides,
  }
}

function grant(overrides: Partial<AutoPublishAuthorization> = {}): AutoPublishAuthorization {
  return {
    id: 'auth-1', request_id: 'req-1', client_id: 'client-1', campaign_id: 'camp-1', plan_id: 'plan-1',
    plan_revision: PLAN_REV, review_revision: REVIEW_REV, page_id: 'page-1', dates: [TODAY], lifted_dates: [], max_per_day: 1,
    authorized_by_email: 'pm@example.test', authorized_by_user_id: 'u1',
    authorized_at: '2026-10-10T00:00:00.000Z', activated_at: '2026-10-10T00:00:05.000Z', expires_at: '2026-10-24T00:00:00.000Z',
    revoked_at: null, revoked_by_email: null, revoked_reason: null, ...overrides,
  }
}

const decide = (f: PlanFacts, grants: AutoPublishAuthorization | AutoPublishAuthorization[] | null = null) =>
  decideAutoGrant({ facts: f, grants: grants === null ? [] : Array.isArray(grants) ? grants : [grants], today: TODAY, now: NOW })

describe('the client switch', () => {
  it('🔴 on only with enabled === true and a basis', () => {
    expect(readImagePostAutoAuthorize({ image_post_auto_authorize: { enabled: true, basis: ' PM said so ' } })).toEqual({ enabled: true, basis: 'PM said so' })
    for (const off of [
      null, {}, { image_post_auto_authorize: true }, { image_post_auto_authorize: { enabled: 'true', basis: 'x' } },
      { image_post_auto_authorize: { enabled: true } }, { image_post_auto_authorize: { enabled: true, basis: '   ' } },
      { image_post_auto_authorize: { enabled: true, basis: 'x'.repeat(301) } },
    ]) {
      expect(readImagePostAutoAuthorize(off)).toEqual({ enabled: false, basis: null })
    }
  })

  it('🔴 the client live switch reads its own section by the same rules, never the standing one', () => {
    expect(readImagePostLivePublish({ image_post_live_publish: { enabled: true, basis: ' PM said so ' } })).toEqual({ enabled: true, basis: 'PM said so' })
    expect(readImagePostLivePublish({ image_post_auto_authorize: { enabled: true, basis: 'x' } })).toEqual({ enabled: false, basis: null })
    expect(readImagePostAutoAuthorize({ image_post_live_publish: { enabled: true, basis: 'x' } })).toEqual({ enabled: false, basis: null })
    for (const off of [
      null, { image_post_live_publish: true }, { image_post_live_publish: { enabled: 'true', basis: 'x' } },
      { image_post_live_publish: { enabled: true } }, { image_post_live_publish: { enabled: true, basis: 'x'.repeat(301) } },
    ]) {
      expect(readImagePostLivePublish(off)).toEqual({ enabled: false, basis: null })
    }
  })

  it('the kill switch: unset, empty or "false" lets it run; anything else stops it', () => {
    expect([undefined, '', 'false', ' FALSE '].map(isImagePostAutoAuthorizeKilled)).toEqual([false, false, false, false])
    expect(['1', 'true', 'off', 'yes'].map(isImagePostAutoAuthorizeKilled)).toEqual([true, true, true, true])
  })

  it('a grant is the system\'s only when it carries the system identity', () => {
    expect(isSystemGrant({ authorized_by_email: IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL })).toBe(true)
    expect(isSystemGrant({ authorized_by_email: 'system:something-else' })).toBe(false)
    expect(isSystemGrant({ authorized_by_email: 'pm@example.test' })).toBe(false)
  })
})

describe('which dates a system grant covers', () => {
  it('from today on, not published, not recalled, sorted', () => {
    expect(grantableDates(facts({ publishedDates: ['2026-10-13'], recalledDates: ['2026-10-14'] }), TODAY)).toEqual([TODAY])
    expect(grantableDates(facts({ postDates: ['2026-10-14', TODAY, TODAY] }), TODAY)).toEqual([TODAY, '2026-10-14'])
  })

  it('lives until two days after its last date, within 1..30 days', () => {
    expect(grantLifetimeDays(TODAY, '2026-10-14')).toBe(4)
    expect(grantLifetimeDays(TODAY, '2026-10-10')).toBe(1)
    expect(grantLifetimeDays(TODAY, '2027-03-01')).toBe(30)
  })
})

describe('decideAutoGrant', () => {
  it('nothing left to send is a quiet skip', () => {
    expect(decide(facts({ postDates: ['2026-10-11'] }))).toEqual({ action: 'skip', reason: 'NOTHING_TO_SEND' })
  })

  it('no ready receipt yet: write it first', () => {
    expect(decide(facts({ queueReceipt: 'none' }))).toEqual({ action: 'queue', replaceRequestId: null })
  })

  it("🔴 a person's receipt that no longer matches the plan is never overwritten", () => {
    expect(decide(facts({ queueReceipt: 'stale' }))).toEqual({ action: 'skip', reason: 'QUEUE_RECEIPT_STALE' })
    expect(decide(facts({ queueReceipt: 'invalid' }))).toEqual({ action: 'skip', reason: 'QUEUE_RECEIPT_INVALID' })
  })

  it("the system's own stale receipt is replaced, but only while nothing of the plan went out or was recalled", () => {
    const mine = { queueReceipt: 'stale' as const, systemReceiptRequestId: 'req-old' }
    expect(decide(facts(mine))).toEqual({ action: 'queue', replaceRequestId: 'req-old' })
    expect(decide(facts({ ...mine, publishedDates: ['2026-10-11'] }))).toEqual({ action: 'skip', reason: 'QUEUE_RECEIPT_STALE' })
    expect(decide(facts({ ...mine, recalledDates: ['2026-10-14'] }))).toEqual({ action: 'skip', reason: 'QUEUE_RECEIPT_STALE' })
    expect(decide(facts({ queueReceipt: 'invalid', systemReceiptRequestId: 'req-old' }))).toEqual({ action: 'skip', reason: 'QUEUE_RECEIPT_INVALID' })
  })

  it('🔴 a person revocation anywhere in the history is final; bookkeeping revocations are not', () => {
    const personRevoked = grant({ id: 'auth-0', revoked_at: '2026-10-05T00:00:00.000Z', revoked_by_email: 'pm@example.test' })
    const expired = grant({ id: 'auth-1', expires_at: '2026-10-08T00:00:00.000Z' })
    expect(decide(facts(), [expired, personRevoked])).toEqual({ action: 'skip', reason: 'REVOKED' })
    expect(decide(facts({ queueReceipt: 'none' }), [personRevoked])).toEqual({ action: 'skip', reason: 'REVOKED' })
    const superseded = grant({ id: 'auth-0', revoked_at: '2026-10-05T00:00:00.000Z', revoked_by_email: 'system:superseded' })
    expect(decide(facts(), [expired, superseded])).toMatchObject({ action: 'grant', supersedeAuthId: 'auth-1' })
  })

  it('no grant yet: grant the dates still to come', () => {
    expect(decide(facts())).toEqual({ action: 'grant', dates: [TODAY, '2026-10-13', '2026-10-14'], expiresInDays: 4, supersedeAuthId: null })
  })

  it('a live grant is left alone', () => {
    expect(decide(facts(), grant())).toEqual({ action: 'skip', reason: 'ALREADY_AUTHORIZED' })
  })

  it('🔴 a person\'s revocation is final', () => {
    expect(decide(facts(), grant({ revoked_at: '2026-10-11T00:00:00Z', revoked_by_email: 'pm@example.test' }))).toEqual({ action: 'skip', reason: 'REVOKED' })
  })

  it('🔴 a recall of every date (revoked as system:recall) is also final', () => {
    expect(decide(facts(), grant({ revoked_at: '2026-10-11T00:00:00Z', revoked_by_email: 'system:recall' }))).toEqual({ action: 'skip', reason: 'REVOKED' })
  })

  it('a bookkeeping revocation (superseded, arming failed) does not stop a new grant', () => {
    for (const by of ['system:superseded', 'system:authorize-failed']) {
      expect(decide(facts(), grant({ revoked_at: '2026-10-11T00:00:00Z', revoked_by_email: by }))).toMatchObject({ action: 'grant', supersedeAuthId: null })
    }
  })

  it('an expired or out-of-date grant is replaced', () => {
    expect(decide(facts(), grant({ expires_at: '2026-10-11T00:00:00Z' }))).toMatchObject({ action: 'grant', supersedeAuthId: 'auth-1' })
    expect(decide(facts(), grant({ plan_revision: '2026-09-01T00:00:00.000Z' }))).toMatchObject({ action: 'grant', supersedeAuthId: 'auth-1' })
  })

  it('a grant being armed right now is not raced; one abandoned unarmed is replaced', () => {
    const fresh = grant({ activated_at: null, authorized_at: new Date(NOW.getTime() - 60_000).toISOString() })
    expect(decide(facts(), fresh)).toEqual({ action: 'skip', reason: 'GRANT_BEING_ARMED' })
    const abandoned = grant({ activated_at: null, authorized_at: new Date(NOW.getTime() - STALE_UNARMED_GRANT_MS - 1).toISOString() })
    expect(decide(facts(), abandoned)).toMatchObject({ action: 'grant', supersedeAuthId: 'auth-1' })
  })
})
