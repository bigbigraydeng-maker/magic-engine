/**
 * The client standing authorisation for image posts, one pass (daily-plan-auto-authorize.ts). Every dependency is a
 * fake: this checks the order of writes, what is written under whose name, and what is never touched.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  planFactsFromRow,
  runImagePostAutoAuthorize,
  type ImagePostAutoAuthorizeDeps,
  type PlanRowLike,
  type StandingClient,
} from '../daily-plan-auto-authorize'
import { IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL, IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID } from '../daily-plan-auto-authorize-rules'
import { DAILY_PLAN_AUTO_PUBLISH_AUTHORIZED_EVENT, type AutoPublishAuthorization } from '../daily-plan-auto-publish'
import type { NewAutoPublishAuthorization } from '../daily-plan-auto-publish-store'
import type { CampaignDailyPublishQueueCommand } from '../daily-plan'

const NOW = new Date('2026-10-11T18:00:00Z') // 07:00 NZ on 10-12
const TODAY = '2026-10-12'
const CLIENT = 'c1000000-0000-0000-0000-000000000001'
const PLAN = 'b1000000-0000-0000-0000-000000000001'
const CAMPAIGN = 'a1000000-0000-0000-0000-000000000001'
const PLAN_REV = '2026-10-01T00:00:00.000Z'
const REVIEW_REV = '10000000-0000-0000-0000-000000000001'
const ON = { image_post_auto_authorize: { enabled: true, basis: 'PM approved standing authorisation' } }

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: 1, event_name: 'daily_plan.publish_queue.ready', event_id: 'evt_1',
    request_id: '20000000-0000-0000-0000-000000000001', plan_revision: PLAN_REV, review_revision: REVIEW_REV,
    status: 'READY_NO_PUBLISH', no_publish: true, publishing_authorization: 'NOT_AUTHORIZED', provider_impact: 'NONE',
    cost_usd: 0, created_at: '2026-10-01T00:10:00.000Z', created_by_user_id: '30000000-0000-0000-0000-000000000001',
    posts: [{ date: TODAY, image_asset_id: 'e0000000-0000-0000-0000-000000000001', cta_url: 'https://example.test/a', review_verdict: 'PASS' }],
    ...overrides,
  }
}

function planRow(overrides: Record<string, unknown> = {}): PlanRowLike {
  return {
    id: PLAN,
    campaign_id: CAMPAIGN,
    plan_data: {
      plan_kind: 'campaign_daily_v1',
      bundles: [TODAY, '2026-10-13'].map(date => ({ date, post: { hook: 'h' }, story: null, reel: null })),
      command_meta: { received_at: PLAN_REV },
      review_meta: { revision: REVIEW_REV },
      ...overrides,
    },
  }
}

function grantRow(row: NewAutoPublishAuthorization, overrides: Partial<AutoPublishAuthorization> = {}): AutoPublishAuthorization {
  return { ...row, id: 'auth-new', activated_at: null, revoked_at: null, revoked_by_email: null, revoked_reason: null, ...overrides }
}

interface Setup {
  clients?: StandingClient[]
  plans?: PlanRowLike[]
  latest?: AutoPublishAuthorization | null
  /** Successive answers of the grant history (the last one repeats); overrides `latest`. */
  histories?: AutoPublishAuthorization[][]
  /** What revoking a superseded grant answers (default: the revoked row). */
  supersedeAnswer?: 'revoked' | 'already-changed'
  killed?: boolean
  queueOk?: boolean
  emitFails?: boolean
  tombstones?: string[]
}

function build(setup: Setup = {}) {
  const order: string[] = []
  let plans = setup.plans ?? [planRow()]
  const writeQueue = vi.fn(async (input: { clientId: string; command: CampaignDailyPublishQueueCommand; createdByUserId: string; replaceRequestId: string | null }) => {
    order.push('queue')
    if (setup.queueOk === false) return { ok: false as const, status: 422 as const, error: 'REVIEW_NOT_READY' }
    plans = plans.map(p => ({ ...p, plan_data: { ...(p.plan_data as Record<string, unknown>), publish_queue_meta: receipt() } }))
    return { ok: true as const, changed: true, receipt: receipt() as never, _input: input }
  })
  const inserted: NewAutoPublishAuthorization[] = []
  const insertGrant = vi.fn(async (row: NewAutoPublishAuthorization) => {
    order.push('insert')
    inserted.push(row)
    return { ok: true as const, authorization: grantRow(row) }
  })
  const emit = vi.fn(async (_event: { id: string; name: string; data: Record<string, unknown> }) => {
    order.push('emit')
    if (setup.emitFails) throw new Error('inngest down')
  })
  const activateGrant = vi.fn(async (input: { authId: string; clientId: string }) => {
    order.push('activate')
    return grantRow(inserted[0], { id: input.authId, activated_at: NOW.toISOString() })
  })
  const revokeGrant = vi.fn(async (input: { byEmail: string; authId?: string }) => {
    order.push(`revoke:${input.byEmail}`)
    if (input.byEmail === 'system:superseded' && setup.supersedeAnswer === 'already-changed') return null
    const target = setup.latest ?? grantRow(inserted[0] ?? ({} as NewAutoPublishAuthorization))
    return { ...target, id: input.authId ?? target.id, revoked_at: NOW.toISOString(), revoked_by_email: input.byEmail }
  })
  let historyCalls = 0
  const grantHistory = vi.fn(async () => {
    if (setup.histories) return setup.histories[Math.min(historyCalls++, setup.histories.length - 1)]
    return setup.latest ? [setup.latest] : []
  })
  const listNewestPlans = vi.fn(async () => plans)
  const deps: ImagePostAutoAuthorizeDeps = {
    now: NOW,
    killed: setup.killed ?? false,
    listClients: async () => setup.clients ?? [{ id: CLIENT, calendarConfig: ON, clientStatus: 'active', facebookPageId: 'page-1' }],
    listNewestPlans,
    grantHistory,
    tombstonedDates: async () => setup.tombstones ?? [],
    writeQueue,
    insertGrant,
    activateGrant,
    revokeGrant,
    emit,
  }
  return { deps, order, writeQueue, insertGrant, emit, activateGrant, revokeGrant, listNewestPlans, inserted }
}

describe('runImagePostAutoAuthorize — a reviewed plan with no receipt yet', () => {
  it('🔴 writes the ready receipt under the system id, then grants the dates to come under the system identity', async () => {
    const { deps, order, writeQueue, inserted, emit } = build()
    const summary = await runImagePostAutoAuthorize(deps)

    expect(order).toEqual(['queue', 'insert', 'emit', 'activate'])
    expect(writeQueue.mock.calls[0][0]).toMatchObject({
      clientId: CLIENT,
      createdByUserId: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID,
      command: { campaign_id: CAMPAIGN, plan_id: PLAN, expected_plan_revision: PLAN_REV, expected_review_revision: REVIEW_REV, no_publish: true },
    })
    expect(inserted[0]).toMatchObject({
      client_id: CLIENT, plan_id: PLAN, page_id: 'page-1', dates: [TODAY, '2026-10-13'], lifted_dates: [], max_per_day: 1,
      authorized_by_email: IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL, authorized_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID,
      expires_at: '2026-10-14T18:00:00.000Z',
    })
    expect(emit.mock.calls[0][0]).toMatchObject({
      name: DAILY_PLAN_AUTO_PUBLISH_AUTHORIZED_EVENT,
      data: { basis: 'PM approved standing authorisation', authorization: 'AUTHORIZED', provider_impact: 'NONE' },
    })
    expect(summary.records.map(r => r.result)).toEqual(['queued', 'authorized'])
  })

  it('a plan that cannot be queued yet (review not finished) is skipped with the reason; nothing granted', async () => {
    const { deps, insertGrant } = build({ queueOk: false })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.records).toEqual([{ client_id: CLIENT, plan_id: PLAN, result: 'skipped', reason: 'REVIEW_NOT_READY', dates: [TODAY, '2026-10-13'] }])
    expect(insertGrant).not.toHaveBeenCalled()
  })
})

describe('runImagePostAutoAuthorize — what it never touches', () => {
  it('🔴 the kill switch: reads nothing, writes nothing', async () => {
    const { deps, listNewestPlans, writeQueue } = build({ killed: true })
    expect(await runImagePostAutoAuthorize(deps)).toEqual({ killed: true, clients: 0, records: [], quiet: {} })
    expect(listNewestPlans).not.toHaveBeenCalled()
    expect(writeQueue).not.toHaveBeenCalled()
  })

  it('🔴 a client with the switch off, no basis, not active, or no Page is left alone', async () => {
    const { deps, listNewestPlans } = build({
      clients: [
        { id: 'off', calendarConfig: { image_post_auto_authorize: { enabled: false, basis: 'x' } }, clientStatus: 'active', facebookPageId: 'p' },
        { id: 'nobasis', calendarConfig: { image_post_auto_authorize: { enabled: true } }, clientStatus: 'active', facebookPageId: 'p' },
        { id: 'paused', calendarConfig: ON, clientStatus: 'paused', facebookPageId: 'p' },
        { id: 'nopage', calendarConfig: ON, clientStatus: 'active', facebookPageId: null },
      ],
    })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.clients).toBe(0)
    expect(listNewestPlans).not.toHaveBeenCalled()
  })

  it("🔴 a person's receipt that no longer matches the plan is never overwritten", async () => {
    const { deps, writeQueue, insertGrant } = build({ plans: [planRow({ publish_queue_meta: receipt({ review_revision: '10000000-0000-0000-0000-000000000009' }) })] })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.records).toEqual([{ client_id: CLIENT, plan_id: PLAN, result: 'skipped', reason: 'QUEUE_RECEIPT_STALE', dates: [TODAY, '2026-10-13'] }])
    expect(writeQueue).not.toHaveBeenCalled()
    expect(insertGrant).not.toHaveBeenCalled()
  })

  it("the system's own stale receipt (a review changed after it) is replaced by request id, then the plan is granted again", async () => {
    const stale = receipt({ review_revision: '10000000-0000-0000-0000-000000000009', created_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID })
    const { deps, writeQueue, order } = build({ plans: [planRow({ publish_queue_meta: stale })] })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(writeQueue.mock.calls[0][0].replaceRequestId).toBe(stale.request_id)
    expect(summary.records[0]).toMatchObject({ result: 'queued', reason: 'REPLACED_STALE_RECEIPT' })
    expect(order).toEqual(['queue', 'insert', 'emit', 'activate'])
  })

  it("🔴 the system's stale receipt is left alone once something of the plan went out", async () => {
    const stale = receipt({ review_revision: '10000000-0000-0000-0000-000000000009', created_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID })
    const published = {
      schema_version: 1, event_name: 'daily_plan.post.published', status: 'PUBLISHED',
      published: [{ date: TODAY }], failed: [], recalled: [],
    }
    const { deps, writeQueue } = build({ plans: [planRow({ publish_queue_meta: stale, publish_meta: published })] })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(writeQueue).not.toHaveBeenCalled()
    expect(summary.records.every(r => r.result !== 'authorized')).toBe(true)
  })

  it('🔴 a plan a person revoked is not granted again', async () => {
    const revoked = grantRow({} as NewAutoPublishAuthorization, {
      id: 'auth-old', plan_id: PLAN, plan_revision: PLAN_REV, review_revision: REVIEW_REV, dates: [TODAY],
      authorized_by_email: 'pm@example.test', authorized_at: '2026-10-10T00:00:00.000Z', expires_at: '2026-10-24T00:00:00.000Z',
      revoked_at: '2026-10-11T00:00:00.000Z', revoked_by_email: 'pm@example.test',
    })
    const { deps, insertGrant } = build({ plans: [planRow({ publish_queue_meta: receipt() })], latest: revoked })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.records).toEqual([])
    expect(summary.quiet).toEqual({ REVOKED: 1 })
    expect(insertGrant).not.toHaveBeenCalled()
  })

  it('🔴 a person revocation anywhere in the history is final, even under a newer grant that has since expired', async () => {
    const old = { revoked_at: '2026-10-05T00:00:00.000Z', revoked_by_email: 'pm@example.test' }
    const personRevoked = grantRow({} as NewAutoPublishAuthorization, { id: 'auth-1', plan_id: PLAN, authorized_at: '2026-10-01T00:00:00.000Z', ...old })
    const expiredNewer = grantRow({} as NewAutoPublishAuthorization, {
      id: 'auth-2', plan_id: PLAN, plan_revision: PLAN_REV, review_revision: REVIEW_REV, dates: [TODAY],
      authorized_by_email: 'pm@example.test', authorized_at: '2026-10-06T00:00:00.000Z', expires_at: '2026-10-08T00:00:00.000Z',
    })
    const { deps, insertGrant, revokeGrant } = build({ plans: [planRow({ publish_queue_meta: receipt() })], histories: [[expiredNewer, personRevoked]] })
    expect((await runImagePostAutoAuthorize(deps)).quiet).toEqual({ REVOKED: 1 })
    expect(insertGrant).not.toHaveBeenCalled()
    expect(revokeGrant).not.toHaveBeenCalled()
  })

  it('🔴 a person revoking while the grant is written wins: the new grant is rolled back, never armed', async () => {
    const personRevoked = grantRow({} as NewAutoPublishAuthorization, { id: 'auth-1', plan_id: PLAN, revoked_at: NOW.toISOString(), revoked_by_email: 'pm@example.test' })
    const { deps, order, activateGrant } = build({ plans: [planRow({ publish_queue_meta: receipt() })], histories: [[], [personRevoked]] })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(order).toEqual(['insert', 'revoke:system:authorize-failed'])
    expect(activateGrant).not.toHaveBeenCalled()
    expect(summary.records[0]).toMatchObject({ result: 'skipped', reason: 'REVOKED_MEANWHILE' })
  })

  it('🔴 a grant that changed between reading and superseding it is left for next hour; nothing new is written', async () => {
    const expired = grantRow({} as NewAutoPublishAuthorization, {
      id: 'auth-old', plan_id: PLAN, plan_revision: PLAN_REV, review_revision: REVIEW_REV, dates: [TODAY],
      authorized_by_email: 'pm@example.test', authorized_at: '2026-09-20T00:00:00.000Z', activated_at: '2026-09-20T00:00:05.000Z',
      expires_at: '2026-10-04T00:00:00.000Z',
    })
    const { deps, insertGrant } = build({ plans: [planRow({ publish_queue_meta: receipt() })], latest: expired, supersedeAnswer: 'already-changed' })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(insertGrant).not.toHaveBeenCalled()
    expect(summary.records[0]).toMatchObject({ result: 'skipped', reason: 'GRANT_CHANGED_MEANWHILE' })
  })

  it('a plan already granted is counted, not listed', async () => {
    const live = grantRow({} as NewAutoPublishAuthorization, {
      id: 'auth-live', plan_id: PLAN, plan_revision: PLAN_REV, review_revision: REVIEW_REV, dates: [TODAY],
      authorized_by_email: IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL, authorized_at: '2026-10-10T00:00:00.000Z', activated_at: '2026-10-10T00:00:05.000Z',
      expires_at: '2026-10-24T00:00:00.000Z',
    })
    const summary = await runImagePostAutoAuthorize(build({ plans: [planRow({ publish_queue_meta: receipt() })], latest: live }).deps)
    expect(summary.records).toEqual([])
    expect(summary.quiet).toEqual({ ALREADY_AUTHORIZED: 1 })
  })

  it('recalled dates (tombstones) are not granted', async () => {
    const { deps, inserted } = build({ plans: [planRow({ publish_queue_meta: receipt() })], tombstones: [TODAY] })
    await runImagePostAutoAuthorize(deps)
    expect(inserted[0].dates).toEqual(['2026-10-13'])
  })

  it('a plan whose dates have all passed is not news', async () => {
    const old = planRow({ bundles: [{ date: '2026-10-01', post: { hook: 'h' } }] })
    const { deps, writeQueue } = build({ plans: [old] })
    expect((await runImagePostAutoAuthorize(deps)).records).toEqual([])
    expect(writeQueue).not.toHaveBeenCalled()
  })
})

describe('runImagePostAutoAuthorize — failures', () => {
  it('🔴 an announcement that fails revokes exactly the grant just written; nothing is armed', async () => {
    const { deps, order, activateGrant } = build({ plans: [planRow({ publish_queue_meta: receipt() })], emitFails: true })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(order).toEqual(['insert', 'emit', 'revoke:system:authorize-failed'])
    expect(activateGrant).not.toHaveBeenCalled()
    expect(summary.records[0]).toMatchObject({ result: 'error' })
    expect(summary.records[0].reason).toContain('AUTHORIZATION_EVENT_NOT_SENT')
  })

  it('an expired grant is replaced: the old one is revoked as superseded first', async () => {
    const expired = grantRow({} as NewAutoPublishAuthorization, {
      id: 'auth-old', plan_id: PLAN, plan_revision: PLAN_REV, review_revision: REVIEW_REV, dates: [TODAY],
      authorized_by_email: 'pm@example.test', authorized_at: '2026-09-20T00:00:00.000Z', activated_at: '2026-09-20T00:00:05.000Z',
      expires_at: '2026-10-04T00:00:00.000Z',
    })
    const { deps, order, emit } = build({ plans: [planRow({ publish_queue_meta: receipt() })], latest: expired })
    await runImagePostAutoAuthorize(deps)
    expect(order).toEqual(['revoke:system:superseded', 'emit', 'insert', 'emit', 'activate'])
    expect(emit.mock.calls[0][0]).toMatchObject({ id: `${expired.request_id}:superseded`, name: 'daily_plan.auto_publish.revoked' })
  })

  it('one plan failing does not stop the next client', async () => {
    const { deps } = build({
      clients: [
        { id: 'broken', calendarConfig: ON, clientStatus: 'active', facebookPageId: 'p' },
        { id: CLIENT, calendarConfig: ON, clientStatus: 'active', facebookPageId: 'page-1' },
      ],
    })
    const original = deps.listNewestPlans
    deps.listNewestPlans = async clientId => {
      if (clientId === 'broken') throw new Error('plans unreadable')
      return original(clientId)
    }
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.records[0]).toEqual({ client_id: 'broken', plan_id: '*', result: 'error', reason: 'plans unreadable' })
    expect(summary.records.map(r => r.result)).toContain('authorized')
  })
})

describe('runImagePostAutoAuthorize — plans it cannot grant are named, not passed over', () => {
  it('a plan with Posts to come that nobody has reviewed is recorded for the daily digest; nothing is written', async () => {
    const unreviewed = { ...planRow(), plan_data: { ...(planRow().plan_data as Record<string, unknown>), review_meta: {} } }
    const { deps, writeQueue, insertGrant } = build({ plans: [unreviewed] })
    const summary = await runImagePostAutoAuthorize(deps)
    expect(summary.records).toEqual([{ client_id: CLIENT, plan_id: PLAN, result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: [TODAY, '2026-10-13'] }])
    expect(writeQueue).not.toHaveBeenCalled()
    expect(insertGrant).not.toHaveBeenCalled()
  })

  it('an unreviewed plan whose dates have all passed is not news', async () => {
    const old = { ...planRow(), plan_data: { plan_kind: 'campaign_daily_v1', bundles: [{ date: '2026-10-01', post: { hook: 'h' } }] } }
    expect((await runImagePostAutoAuthorize(build({ plans: [old] }).deps)).records).toEqual([])
  })
})

describe('planFactsFromRow', () => {
  it('reads revisions, Post dates and the receipt state', () => {
    expect(planFactsFromRow(planRow())).toMatchObject({ queueReceipt: 'none', postDates: [TODAY, '2026-10-13'], planRevision: PLAN_REV })
    expect(planFactsFromRow(planRow({ publish_queue_meta: receipt() }))).toMatchObject({ queueReceipt: 'current', systemReceiptRequestId: null })
    const mine = receipt({ created_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID })
    expect(planFactsFromRow(planRow({ publish_queue_meta: mine }))?.systemReceiptRequestId).toBe(mine.request_id)
    expect(planFactsFromRow(planRow({ publish_queue_meta: { broken: true } }))?.queueReceipt).toBe('invalid')
  })

  it('🔴 a publish receipt that cannot be read is not "nothing published"', () => {
    expect(planFactsFromRow(planRow({ publish_meta: { published: 'garbage' } }))).toBeNull()
  })

  it('a row without revisions or a campaign is not a reviewed plan', () => {
    expect(planFactsFromRow({ ...planRow(), campaign_id: null })).toBeNull()
    expect(planFactsFromRow(planRow({ review_meta: {} }))).toBeNull()
  })
})
