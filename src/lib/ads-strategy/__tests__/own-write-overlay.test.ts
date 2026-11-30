import { describe, expect, it } from 'vitest'
import { applyOwnWrites } from '../own-write-overlay'
import { spendFromSnapshots } from '../paused-draft-spend'

const ACC = 'act_1'
const T = (hhmm: string) => `2026-11-30T${hhmm}:00.000Z`
const row = (level: 'adset' | 'campaign', entity_id: string, daily: number | null, captured_at: string, reason = 'kernel_pre') => ({
  ad_account_id: ACC, level, entity_id, campaign_id: 'c1', budget_level: 'abo', daily_budget_minor: daily,
  effective_status: 'ACTIVE', currency: 'NZD', capture_reason: reason, captured_at, objective: 'OUTCOME_LEADS',
})
const cap = (level: 'adset' | 'campaign', captured_at: string, over: Record<string, unknown> = {}) =>
  ({ level, complete: true, skipped_shared: false, error: null, captured_at, ...over })
const run = (action_key: string, input: Record<string, unknown>, finished_at: unknown = T('10:40')) =>
  ({ action_key, input: { ad_account_id: ACC, ...input }, finished_at })
const ROWS = [row('campaign', 'c1', null, T('10:39')), row('adset', 'as1', 20000, T('10:39')), row('adset', 'as1', 20000, T('01:30'), 'daily')]
const CAPS = [cap('campaign', T('10:39')), cap('adset', T('10:39'))]
const total = (rows: ReturnType<typeof applyOwnWrites>) =>
  rows && spendFromSnapshots(rows as never, CAPS as never, Date.parse(T('11:00'))).liveDeliveringCents

describe('applyOwnWrites', () => {
  it('2026-11-30: cut 200 -> 160 after the last capture counts as 160 at once', () => {
    expect(total(applyOwnWrites(ROWS, CAPS, [], ACC))).toBe(20000)
    expect(total(applyOwnWrites(ROWS, CAPS, [run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 16000 })], ACC))).toBe(16000)
  })

  it('a raise counts too, and the last write wins whatever order the runs arrive in', () => {
    const up = run('ads.scale_unit_budget', { adset_id: 'as1', after_cents: 24000 }, T('10:50'))
    const cut = run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 16000 }, T('10:45'))
    expect(total(applyOwnWrites(ROWS, CAPS, [up, cut], ACC))).toBe(24000)
  })

  it('a newer complete capture beats the run: a later change in Ads Manager is not hidden', () => {
    const caps = [cap('campaign', T('10:55')), cap('adset', T('10:55'))]
    expect(applyOwnWrites(ROWS, caps, [run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 16000 })], ACC)?.[1].daily_budget_minor).toBe(20000)
  })

  it.each([[{ complete: false }], [{ error: 'rate limited' }], [{ skipped_shared: true }]])('a capture that did not finish (%j) does not beat the run', (over) => {
    const caps = [...CAPS, cap('adset', T('10:55'), over)]
    expect(applyOwnWrites(ROWS, caps, [run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 16000 })], ACC)?.[1].daily_budget_minor).toBe(16000)
  })

  it('campaign budget actions hit the campaign row, not its ad sets', () => {
    const rows = applyOwnWrites(ROWS, CAPS, [run('ads.cut_campaign_budget', { campaign_id: 'c1', after_cents: 500 })], ACC)
    expect([rows?.[0].daily_budget_minor, rows?.[1].daily_budget_minor]).toEqual([500, 20000])
    const up = applyOwnWrites(ROWS, CAPS, [run('ads.scale_unit_budget', { campaign_id: 'c1', adset_id: 'as1', after_cents: 700 })], ACC)
    expect([up?.[0].daily_budget_minor, up?.[1].daily_budget_minor]).toEqual([700, 20000])
  })

  it('another account is left alone, with or without the act_ prefix', () => {
    const input = { adset_id: 'as1', after_cents: 16000 }
    expect(applyOwnWrites(ROWS, CAPS, [run('ads.cut_unit_budget', { ...input, ad_account_id: 'act_2' })], ACC)?.[1].daily_budget_minor).toBe(20000)
    expect(applyOwnWrites(ROWS, CAPS, [run('ads.cut_unit_budget', { ...input, ad_account_id: '1' })], ACC)?.[1].daily_budget_minor).toBe(16000)
  })

  it.each([
    ['no account', { action_key: 'ads.cut_unit_budget', input: { adset_id: 'as1', after_cents: 1 }, finished_at: T('10:40') }],
    ['no entity', run('ads.cut_unit_budget', { after_cents: 1 })],
    ['bad amount', run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 'x' })],
    ['zero', run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 0 })],
    ['no finish time', run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 1 }, null)],
    ['never seen entity', run('ads.cut_unit_budget', { adset_id: 'as-new', after_cents: 1 })],
  ])('not understood (%s): unread, never treated as unchanged', (_, r) => {
    expect(applyOwnWrites(ROWS, CAPS, [r], ACC)).toBeNull()
  })

  it('does not touch the rows it was given', () => {
    const before = JSON.stringify(ROWS)
    applyOwnWrites(ROWS, CAPS, [run('ads.cut_unit_budget', { adset_id: 'as1', after_cents: 16000 })], ACC)
    expect(JSON.stringify(ROWS)).toBe(before)
  })
})
