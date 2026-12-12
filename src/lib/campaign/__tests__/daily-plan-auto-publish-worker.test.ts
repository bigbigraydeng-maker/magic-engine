import { describe, expect, it, vi } from 'vitest'

import { runAutoPublishSweep, type AutoPublishWorkerDeps, type PlanState, type RunPublishInput } from '../daily-plan-auto-publish-worker'
import { lookupWeekPackApproval, weekStartOfScheduledDate } from '@/lib/social/weekly-plan/publish-gate'
import { targetWeek } from '@/lib/social/week-pack/cadence'
import type { AutoPublishAuthorization } from '../daily-plan-auto-publish'
import type { AttemptRecord } from '../daily-plan-auto-publish-worker-store'

// 2026-10-12 07:00 in Auckland (NZDT, UTC+13): today's 08:00 slot is an hour away, tomorrow's is a day away.
const NOW = new Date('2026-10-11T18:00:00Z')
const TODAY = '2026-10-12'
const TOMORROW = '2026-10-13'
const LATER = '2026-10-16'
const CLIENT = 'c0000000-0000-0000-0000-000000000000'
const PLAN = 'b0000000-0000-0000-0000-000000000001'
const CAMPAIGN = 'a0000000-0000-0000-0000-000000000001'
const PLAN_REV = '2026-10-01T00:00:00.000Z'
const REVIEW_REV = '10000000-0000-0000-0000-000000000001'
const PM = 'f0000000-0000-0000-0000-000000000001'

function grant(overrides: Partial<AutoPublishAuthorization> = {}): AutoPublishAuthorization {
  return {
    id: 'auth-1',
    request_id: 'req-auth-1',
    client_id: CLIENT,
    campaign_id: CAMPAIGN,
    plan_id: PLAN,
    plan_revision: PLAN_REV,
    review_revision: REVIEW_REV,
    page_id: '227633594573276',
    dates: [TODAY, TOMORROW],
    lifted_dates: [],
    max_per_day: 1,
    authorized_by_email: 'pm@example.test',
    authorized_by_user_id: PM,
    authorized_at: '2026-10-10T00:00:00.000Z',
    activated_at: '2026-10-10T00:00:05.000Z',
    expires_at: '2026-10-24T00:00:00.000Z',
    revoked_at: null,
    revoked_by_email: null,
    revoked_reason: null,
    ...overrides,
  }
}

function attempt(overrides: Partial<AttemptRecord> & { date: string }): AttemptRecord {
  return {
    id: 'att-1',
    auth_id: 'auth-1',
    client_id: CLIENT,
    plan_id: PLAN,
    status: 'claimed',
    reason_code: null,
    attempt_no: 1,
    next_retry_at: null,
    updated_at: NOW.toISOString(),
    request_id: 'req-old',
    provider_impact: 'NONE',
    post_id: null,
    scheduled_publish_time: null,
    ...overrides,
  }
}

interface Setup {
  grants?: AutoPublishAuthorization[]
  plan?: Partial<PlanState> | null
  scope?: { clientStatus: string | null; campaignStatus: string | null }
  attempts?: AttemptRecord[]
  live?: boolean
  now?: Date
  runPublish?: (input: RunPublishInput) => Promise<{ status: number; body: Record<string, unknown> }>
  claim?: boolean
  finish?: boolean
  active?: AutoPublishAuthorization | null | 'same'
  clientIds?: string[]
  weekPack?: AutoPublishWorkerDeps['readWeekPackApproval']
  standing?: AutoPublishWorkerDeps['readStandingAuthorization']
  clientLive?: AutoPublishWorkerDeps['readClientLivePublish']
}

function publishedBody(date: string) {
  return {
    status: 200,
    body: {
      success: true,
      receipt: { published: [{ date, post_id: `post-${date}`, scheduled_publish_time: '2026-10-13T19:00:00.000Z' }], failed: [] },
    },
  }
}

function build(setup: Setup = {}) {
  const grants = setup.grants ?? [grant()]
  const runPublish = vi.fn(
    setup.runPublish ??
      (async (input: RunPublishInput) =>
        input.command.no_publish ? { status: 200, body: { success: true, mode: 'DRY_RUN' } } : publishedBody(input.command.dates?.[0] ?? '')),
  )
  const claimedNow = new Map<string, string>()
  const claimAttempt = vi.fn(async (input: Parameters<AutoPublishWorkerDeps['claimAttempt']>[0]) => {
    const ok = setup.claim ?? true
    if (ok) claimedNow.set(input.date, input.requestId)
    return ok
  })
  const finishAttempt = vi.fn(async (_input: Parameters<AutoPublishWorkerDeps['finishAttempt']>[0]) => setup.finish ?? true)
  const emit = vi.fn(async (_event: Parameters<AutoPublishWorkerDeps['emit']>[0]) => undefined)
  const deps: AutoPublishWorkerDeps = {
    now: setup.now ?? NOW,
    clock: () => setup.now ?? NOW,
    switches: { live: setup.live ?? true, clientIds: setup.clientIds ?? [CLIENT] },
    listLiveAuthorizations: async () => grants,
    isGlobalAdmin: () => true,
    getActiveAuthorization: async planId =>
      setup.active === undefined || setup.active === 'same' ? (grants.find(g => g.plan_id === planId) ?? null) : setup.active,
    loadPlanState: async () =>
      setup.plan === null
        ? null
        : { planRevision: PLAN_REV, reviewRevision: REVIEW_REV, publishedDates: [], receiptRecalledDates: [], ...setup.plan },
    loadScope: async () => setup.scope ?? { clientStatus: 'active', campaignStatus: 'active' },
    // earlier rows plus whatever this sweep has claimed so far (so the post-claim re-check sees its own claim)
    listAttempts: async (_plan, _client, dates) => [
      ...(setup.attempts ?? []),
      ...Array.from(claimedNow.entries())
        .filter(([date]) => dates.includes(date))
        .map(([date, requestId]) => attempt({ date, status: 'claimed', request_id: requestId })),
    ],
    claimAttempt,
    finishAttempt,
    runPublish,
    readWeekPackApproval: setup.weekPack ?? (async () => 'approved'),
    readStandingAuthorization: setup.standing ?? (async () => false),
    ...(setup.clientLive ? { readClientLivePublish: setup.clientLive } : {}),
    emit,
  }
  return { deps, runPublish, claimAttempt, finishAttempt, emit }
}

const resultsOf = (summary: Awaited<ReturnType<typeof runAutoPublishSweep>>) => summary.records.map(r => `${r.date}:${r.result}${r.reason ? `(${r.reason})` : ''}`)

describe('runAutoPublishSweep — practice mode never sends or writes', () => {
  it('🔴 live switch off: proves the gates, claims nothing, calls the runner only as a dry run', async () => {
    const { deps, runPublish, claimAttempt, finishAttempt } = build({ live: false })
    const summary = await runAutoPublishSweep(deps)

    expect(resultsOf(summary)).toEqual([`${TODAY}:would_publish`, `${TOMORROW}:would_publish`])
    expect(claimAttempt).not.toHaveBeenCalled()
    expect(finishAttempt).not.toHaveBeenCalled()
    // one dry run per due date, nothing else
    expect(runPublish).toHaveBeenCalledTimes(2)
    expect(runPublish.mock.calls.map(c => [c[0].command.no_publish, c[0].command.dates])).toEqual([
      [true, [TODAY]],
      [true, [TOMORROW]],
    ])
  })

  it('🔴 a client that is not on the allow-list stays in practice mode even when the live switch is on', async () => {
    const { deps, claimAttempt } = build()
    deps.switches = { live: true, clientIds: ['someone-else'] }
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.mode === 'practice')).toBe(true)
    expect(claimAttempt).not.toHaveBeenCalled()
  })
})

describe('runAutoPublishSweep — live publishing', () => {
  it('claims, publishes each due date serially as the authorising PM, and records the result', async () => {
    const { deps, runPublish, claimAttempt, finishAttempt, emit } = build()
    const summary = await runAutoPublishSweep(deps)

    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    // one dry run per date + one live call per date
    expect(runPublish).toHaveBeenCalledTimes(4)
    const live = runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0])
    expect(live.map(i => i.command.dates)).toEqual([[TODAY], [TOMORROW]])
    for (const input of live) {
      expect(input.approvedByUserId).toBe(PM)
      expect(input.allowImmediate).toBe(false)
      expect(input.now).toBe(NOW)
      expect(input.command.date_offset_days).toBe(0)
    }
    expect(claimAttempt).toHaveBeenCalledTimes(2)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'published', post_id: `post-${TODAY}`, provider_impact: 'FB_SCHEDULED' })
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('🔴 only today and tomorrow are touched; later dates of the grant wait', async () => {
    const { deps, runPublish } = build({ grants: [grant({ dates: [TOMORROW, LATER] })] })
    await runAutoPublishSweep(deps)
    const live = runPublish.mock.calls.filter(c => c[0].command.no_publish === false)
    expect(live.map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('a date already on the receipt is never sent again', async () => {
    const { deps, runPublish } = build({ plan: { publishedDates: [TODAY] } })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:skipped(ALREADY_PUBLISHED)`)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('🔴 revoked during the sweep: stops before the next send', async () => {
    const { deps, runPublish } = build()
    let calls = 0
    // call 1: the per-date check; call 2: the re-check after the claim; call 3 (next date): revoked
    deps.getActiveAuthorization = async () => (++calls <= 2 ? grant() : null)
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false)).toHaveLength(1)
    expect(resultsOf(summary)).toContain(`${TOMORROW}:skipped(REVOKED_DURING_SWEEP)`)
  })

  it('lost claim: nothing is sent for that date', async () => {
    const { deps, runPublish } = build({ claim: false })
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false)).toHaveLength(0)
    expect(resultsOf(summary)).toContain(`${TODAY}:skipped(CLAIM_LOST)`)
  })

  it('a finish that no longer owns the claim is reported, not hidden', async () => {
    const { deps } = build({ finish: false })
    const summary = await runAutoPublishSweep(deps)
    // it counts as an error and carries the post id, so a Post that may be live cannot pass unnoticed
    expect(summary.records.some(r => r.result === 'error' && r.reason?.includes('FINISH_LOST_CLAIM_CHANGED') && r.reason.includes('post_id=post-'))).toBe(true)
  })
})

describe('runAutoPublishSweep — when it must do nothing', () => {
  it.each([
    ['revoked', { revoked_at: '2026-10-11T00:00:00.000Z' }, 'REVOKED'],
    ['never armed', { activated_at: null }, 'NOT_ACTIVATED'],
    ['expired', { expires_at: '2026-10-11T00:00:00.000Z' }, 'EXPIRED'],
    ['plan changed (other review revision)', { review_revision: '20000000-0000-0000-0000-000000000002' }, 'PLAN_CHANGED'],
  ])('🔴 %s authorisation -> nothing is read further or sent', async (_name, patch, reason) => {
    const { deps, runPublish, claimAttempt } = build({ grants: [grant(patch as Partial<AutoPublishAuthorization>)] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`*:skipped(${reason})`])
    expect(runPublish).not.toHaveBeenCalled()
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it.each([
    ['archived client', { clientStatus: 'archived', campaignStatus: 'active' }],
    ['archived campaign', { clientStatus: 'active', campaignStatus: 'archived' }],
    ['unknown campaign', { clientStatus: 'active', campaignStatus: null }],
    ['client that is only a prospect', { clientStatus: 'prospect', campaignStatus: 'active' }],
    ['client status unreadable', { clientStatus: null, campaignStatus: 'active' }],
  ])('🔴 %s -> skipped', async (_name, scope) => {
    const { deps, runPublish } = build({ scope })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual(['*:skipped(CLIENT_OR_CAMPAIGN_INACTIVE)'])
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('🔴 the authoriser is no longer a global administrator -> nothing is sent, even though the grant is otherwise valid', async () => {
    const { deps, runPublish, claimAttempt } = build()
    deps.isGlobalAdmin = () => false
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual(['*:skipped(AUTHORIZER_NOT_ADMIN)'])
    expect(runPublish).not.toHaveBeenCalled()
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('the plan row is gone -> skipped', async () => {
    const { deps, runPublish } = build({ plan: null })
    expect(resultsOf(await runAutoPublishSweep(deps))).toEqual(['*:skipped(PLAN_NOT_FOUND)'])
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('one plan throwing does not stop the next plan', async () => {
    const second = grant({ id: 'auth-2', plan_id: 'b0000000-0000-0000-0000-000000000002' })
    const { deps } = build({ grants: [grant(), second] })
    const base = deps.loadPlanState
    deps.loadPlanState = async (planId, clientId) => {
      if (planId === PLAN) throw new Error('db down')
      return base(planId, clientId)
    }
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records[0]).toMatchObject({ plan_id: PLAN, result: 'error' })
    expect(summary.records.some(r => r.plan_id === second.plan_id && r.result === 'published')).toBe(true)
  })
})

describe('runAutoPublishSweep — bookkeeping that must not drift', () => {
  it('🔴 a refusal that is the same as last sweep is not re-claimed, re-written or re-announced', async () => {
    const { deps, claimAttempt, finishAttempt, emit } = build({
      runPublish: async () => ({ status: 409, body: { success: false, error: 'PRICE_FACT_UNVERIFIED' } }),
      attempts: [
        attempt({ date: TODAY, status: 'blocked', reason_code: 'PRICE_FACT_UNVERIFIED' }),
        attempt({ date: TOMORROW, status: 'blocked', reason_code: 'PRICE_FACT_UNVERIFIED' }),
      ],
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:blocked(PRICE_FACT_UNVERIFIED)`, `${TOMORROW}:blocked(PRICE_FACT_UNVERIFIED)`])
    expect(claimAttempt).not.toHaveBeenCalled()
    expect(finishAttempt).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
  })

  it('a refusal for a different reason IS recorded', async () => {
    const { deps, finishAttempt } = build({
      runPublish: async () => ({ status: 409, body: { success: false, error: 'PRICE_CLAIM_UNBACKED' } }),
      attempts: [attempt({ date: TODAY, status: 'blocked', reason_code: 'PRICE_FACT_UNVERIFIED' })],
    })
    await runAutoPublishSweep(deps)
    expect(finishAttempt.mock.calls.some(c => c[0].date === TODAY && c[0].patch.reason_code === 'PRICE_CLAIM_UNBACKED')).toBe(true)
  })

  it('🔴 the receipt says it is out but our row was left in `claimed`: the row is closed as published with the receipt post id', async () => {
    const { deps, finishAttempt, runPublish } = build({
      plan: { publishedDates: [TODAY], publishedPostIds: { [TODAY]: 'post-from-receipt' } },
      attempts: [attempt({ date: TODAY, status: 'claimed', request_id: 'req-left' })],
    })
    await runAutoPublishSweep(deps)
    const closed = finishAttempt.mock.calls.map(c => c[0]).find(c => c.date === TODAY)
    expect(closed).toMatchObject({ requestId: 'req-left', patch: { status: 'published', post_id: 'post-from-receipt', reason_code: 'RECONCILED_FROM_RECEIPT' } })
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates?.[0])).not.toContain(TODAY)
  })
})

describe('runAutoPublishSweep — a manual publish that may have reached Facebook', () => {
  it('🔴 a date whose manual publish failed with an uncertain result is parked as UNKNOWN_OUTCOME, never sent', async () => {
    const { deps, runPublish, finishAttempt } = build({ plan: { receiptUnknownFailedDates: [TOMORROW] } })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TOMORROW}:unknown_outcome(RECEIPT_FAILED_UNKNOWN)`)
    expect(finishAttempt.mock.calls.map(c => c[0]).find(c => c.date === TOMORROW)?.patch).toMatchObject({ status: 'unknown_outcome' })
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TODAY]])
  })

  it('🔴 a date further out (not due yet) is parked too, so the fact is durable before the receipt can be overwritten', async () => {
    const { deps, claimAttempt, finishAttempt } = build({
      grants: [grant({ dates: [TODAY, LATER] })],
      plan: { receiptUnknownFailedDates: [LATER] },
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${LATER}:unknown_outcome(RECEIPT_FAILED_UNKNOWN)`)
    expect(claimAttempt.mock.calls.map(c => c[0].date)).toContain(LATER)
    expect(finishAttempt.mock.calls.find(c => c[0].date === LATER)?.[0].patch).toMatchObject({ status: 'unknown_outcome' })
  })

  it('practice mode parks nothing', async () => {
    const { deps, claimAttempt } = build({ live: false, plan: { receiptUnknownFailedDates: [TOMORROW] } })
    await runAutoPublishSweep(deps)
    expect(claimAttempt).not.toHaveBeenCalled()
  })
})

describe('runAutoPublishSweep — last-moment checks', () => {
  it('🔴 the grant is revoked right after the claim: nothing is sent and the claim is closed as blocked', async () => {
    const { deps, runPublish, finishAttempt } = build({ grants: [grant({ dates: [TOMORROW] })] })
    let reads = 0
    deps.getActiveAuthorization = async () => (++reads === 1 ? grant({ dates: [TOMORROW] }) : null)
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false)).toHaveLength(0)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'blocked', reason_code: 'ABORTED_BEFORE_SEND' })
    expect(resultsOf(summary)).toContain(`${TOMORROW}:blocked(ABORTED_BEFORE_SEND)`)
  })

  it('🔴 only THIS date\'s claim is taken away (tombstoned): that date is blocked, the other date is still sent', async () => {
    const { deps, runPublish } = build()
    const mine = new Map<string, string>()
    const realClaim = deps.claimAttempt
    deps.claimAttempt = async input => {
      const ok = await realClaim(input)
      if (ok) mine.set(input.date, input.requestId)
      return ok
    }
    let todayReads = 0
    deps.listAttempts = async (_plan, _client, dates) =>
      dates.flatMap(date =>
        date === TODAY
          ? // the first read (eligibility) sees nothing; after our claim, someone tombstoned the date
            ++todayReads === 1 || dates.length > 1
            ? []
            : [attempt({ date, status: 'blocked', reason_code: 'RECALLED', request_id: 'tombstone' })]
          : mine.has(date)
            ? [attempt({ date, status: 'claimed', request_id: mine.get(date) })]
            : [],
      )
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates?.[0])).toEqual([TOMORROW])
    expect(resultsOf(summary)).toContain(`${TODAY}:blocked(ABORTED_BEFORE_SEND)`)
    expect(resultsOf(summary)).toContain(`${TOMORROW}:published`)
  })

  it('🔴 the runner is handed a request timeout and a before-send check that is still true while the claim is ours', async () => {
    let beforeSendResult: boolean | null = null
    const { deps, runPublish } = build({
      grants: [grant({ dates: [TOMORROW] })],
      runPublish: async input => {
        if (input.command.no_publish) return { status: 200, body: { success: true } }
        beforeSendResult = (await input.beforeSend?.(TOMORROW)) ?? null
        return publishedBody(TOMORROW)
      },
    })
    await runAutoPublishSweep(deps)
    const live = runPublish.mock.calls.map(c => c[0]).find(i => i.command.no_publish === false)
    expect(live?.requestTimeoutMs).toBe(45_000)
    expect(beforeSendResult).toBe(true)
  })

  it('🔴 the before-send check turns false once the claim is gone (tombstoned) — so the runner would not send', async () => {
    let beforeSendResult: boolean | null = null
    const { deps } = build({
      grants: [grant({ dates: [TOMORROW] })],
      runPublish: async input => {
        if (input.command.no_publish) return { status: 200, body: { success: true } }
        // someone tombstones the date between the claim and the send
        deps.listAttempts = async () => [attempt({ date: TOMORROW, status: 'blocked', reason_code: 'RECALLED', request_id: 'someone-else' })]
        beforeSendResult = (await input.beforeSend?.(TOMORROW)) ?? null
        return { status: 200, body: { receipt: { published: [], failed: [{ date: TOMORROW, error: 'ABORTED_BEFORE_SEND', certainty: 'rejected' }] } } }
      },
    })
    const summary = await runAutoPublishSweep(deps)
    expect(beforeSendResult).toBe(false)
    expect(resultsOf(summary)).toContain(`${TOMORROW}:blocked(ABORTED_BEFORE_SEND)`)
  })
})

describe('runAutoPublishSweep — recalled dates', () => {
  it('🔴 a tombstone blocks the date', async () => {
    const { deps, runPublish } = build({ attempts: [attempt({ date: TODAY, status: 'blocked', reason_code: 'RECALLED' })] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:skipped(RECALLED)`)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('🔴 the receipt\'s recalled list blocks the date even with no tombstone', async () => {
    const { deps } = build({ plan: { receiptRecalledDates: [TODAY] } })
    expect(resultsOf(await runAutoPublishSweep(deps))).toContain(`${TODAY}:skipped(RECALLED)`)
  })

  it('a recalled date the PM explicitly lifted on this grant is sent again', async () => {
    const { deps, runPublish } = build({
      grants: [grant({ lifted_dates: [TODAY] })],
      plan: { receiptRecalledDates: [TODAY], receiptRecalledAt: { [TODAY]: '2026-10-01T00:00:00.000Z' } },
    })
    await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toContainEqual([TODAY])
  })

  it('a lift counts when the recall happened before the grant was written', async () => {
    const { deps, runPublish } = build({
      grants: [grant({ lifted_dates: [TODAY], authorized_at: '2026-10-10T00:00:00.000Z' })],
      plan: { receiptRecalledDates: [TODAY], receiptRecalledAt: { [TODAY]: '2026-10-09T00:00:00.000Z' } },
    })
    await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toContainEqual([TODAY])
  })

  it('🔴 a recall AFTER the grant (or with no readable time) voids the lift — even with no tombstone', async () => {
    const after = build({
      grants: [grant({ lifted_dates: [TODAY], authorized_at: '2026-10-10T00:00:00.000Z' })],
      plan: { receiptRecalledDates: [TODAY], receiptRecalledAt: { [TODAY]: '2026-10-11T00:00:00.000Z' } },
    })
    expect(resultsOf(await runAutoPublishSweep(after.deps))).toContain(`${TODAY}:skipped(RECALLED)`)

    const unreadable = build({ grants: [grant({ lifted_dates: [TODAY] })], plan: { receiptRecalledDates: [TODAY] } })
    expect(resultsOf(await runAutoPublishSweep(unreadable.deps))).toContain(`${TODAY}:skipped(RECALLED)`)
  })

  it('🔴 a grant that expired mid-sweep stops the next send', async () => {
    const { deps, runPublish } = build({ grants: [grant({ expires_at: '2026-10-11T18:00:00.001Z' })] })
    deps.getActiveAuthorization = async () => grant({ expires_at: '2026-10-11T18:00:00.001Z' })
    // by the time the per-date re-check runs, the clock is past the expiry
    deps.clock = () => new Date('2026-10-11T18:00:01Z')
    await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false)).toHaveLength(0)
  })

  it('🔴 a tombstone beats a lift (re-recalled after the lift)', async () => {
    const { deps } = build({
      grants: [grant({ lifted_dates: [TODAY] })],
      plan: { receiptRecalledDates: [TODAY] },
      attempts: [attempt({ date: TODAY, status: 'blocked', reason_code: 'RECALLED' })],
    })
    expect(resultsOf(await runAutoPublishSweep(deps))).toContain(`${TODAY}:skipped(RECALLED)`)
  })
})

describe('runAutoPublishSweep — the publish window', () => {
  const AFTER_SLOT = new Date('2026-10-11T21:00:00Z') // 10:00 NZ on 10-12: today's 08:00 slot has passed
  const TOO_LATE = new Date('2026-10-12T07:45:00Z') // 20:45 NZ on 10-12: 20 minutes on is past 21:00, no late slot left

  it('🔴 a Post with its own later time is still on time when the 08:00 slot has passed', async () => {
    const { deps, runPublish } = build({ now: AFTER_SLOT, grants: [grant({ dates: [TODAY] })], plan: { publishTimes: { [TODAY]: '18:00' } } })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`])
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TODAY]])
  })

  it('🔴 today\'s Post whose own time has passed moves to the first 5-minute mark 20+ minutes ahead, dry run and send both at that time', async () => {
    // 05:00 NZ on 10-12; this Post was set for 04:30
    const early = new Date('2026-10-11T16:00:00Z')
    const { deps, runPublish } = build({ now: early, grants: [grant({ dates: [TODAY] })], plan: { publishTimes: { [TODAY]: '04:30' } } })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`])
    expect(summary.records[0].moved_to).toBe('05:20')
    expect(runPublish.mock.calls.map(c => [c[0].command.no_publish, c[0].publishTimeOverrides])).toEqual([
      [true, { [TODAY]: '05:20' }],
      [false, { [TODAY]: '05:20' }],
    ])
  })

  it('🔴 a Post under 15 minutes away is moved too, not dropped', async () => {
    // 07:50 NZ on 10-12; the Post keeps the default 08:00
    const close = new Date('2026-10-11T18:50:00Z')
    const { deps, runPublish } = build({ now: close, grants: [grant({ dates: [TODAY] })] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`])
    expect(summary.records[0].moved_to).toBe('08:10')
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].publishTimeOverrides)).toEqual([{ [TODAY]: '08:10' }])
  })

  it('a Post still on time is sent at its own time, with no override', async () => {
    const { deps, runPublish } = build()
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.moved_to === undefined)).toBe(true)
    expect(runPublish.mock.calls.every(c => c[0].publishTimeOverrides === undefined)).toBe(true)
  })

  it('🔴 a moved Post the gates refuse at its new time (too close to another image post) is blocked for that date, never sent', async () => {
    const { deps, runPublish, finishAttempt } = build({
      now: AFTER_SLOT,
      runPublish: async input =>
        input.command.dates?.[0] === TODAY
          ? { status: 409, body: { success: false, error: 'POST_TIME_TOO_CLOSE' } }
          : input.command.no_publish ? { status: 200, body: { success: true, mode: 'DRY_RUN' } } : publishedBody(input.command.dates?.[0] ?? ''),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:blocked(POST_TIME_TOO_CLOSE)`)
    expect(summary.records.find(r => r.date === TODAY)?.moved_to).toBe('10:20')
    expect(finishAttempt.mock.calls.map(c => c[0].patch)).toContainEqual(expect.objectContaining({ status: 'blocked', reason_code: 'POST_TIME_TOO_CLOSE' }))
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('🔴 with no late slot left today it is MISSED_WINDOW: claimed and closed, never sent, never published late', async () => {
    const { deps, runPublish, finishAttempt } = build({ now: TOO_LATE })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:missed_window(MISSED_WINDOW)`)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'missed_window' })
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('🔴 a malformed send time stops only that date (blocked, never guessed as 08:00 or sent late)', async () => {
    const { deps, runPublish, finishAttempt } = build({ grants: [grant({ dates: [TODAY, TOMORROW] })], plan: { publishTimes: { [TODAY]: '8am' } } })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:blocked(PUBLISH_TIME_INVALID)`)
    expect(finishAttempt.mock.calls.map(c => c[0].patch)).toContainEqual(expect.objectContaining({ status: 'blocked', reason_code: 'PUBLISH_TIME_INVALID' }))
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('practice mode reports the missed window but writes nothing', async () => {
    const { deps, claimAttempt } = build({ now: TOO_LATE, live: false })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TODAY}:missed_window(MISSED_WINDOW)`)
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('practice mode shows the moved time as would_publish and writes nothing', async () => {
    const { deps, claimAttempt } = build({ now: AFTER_SLOT, live: false })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.find(r => r.date === TODAY)).toMatchObject({ result: 'would_publish', moved_to: '10:20' })
    expect(claimAttempt).not.toHaveBeenCalled()
  })
})

describe('runAutoPublishSweep — a refusal stops only its own date', () => {
  it('🔴 every date refused: each is blocked with the refusal code and nothing is sent', async () => {
    const { deps, runPublish, finishAttempt } = build({
      runPublish: async () => ({ status: 409, body: { success: false, error: 'PRICE_FACT_UNVERIFIED' } }),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:blocked(PRICE_FACT_UNVERIFIED)`, `${TOMORROW}:blocked(PRICE_FACT_UNVERIFIED)`])
    expect(runPublish.mock.calls.every(c => c[0].command.no_publish === true)).toBe(true)
    expect(finishAttempt.mock.calls.map(c => c[0].patch.status)).toEqual(['blocked', 'blocked'])
  })

  it('🔴 one date refused, the other date still goes out', async () => {
    const { deps, runPublish } = build({
      runPublish: async (input: RunPublishInput) => {
        const date = input.command.dates?.[0] ?? ''
        if (date === TODAY) return { status: 409, body: { success: false, error: 'ASSET_BLOCKED' } }
        return input.command.no_publish ? { status: 200, body: { success: true } } : publishedBody(date)
      },
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:blocked(ASSET_BLOCKED)`, `${TOMORROW}:published`])
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TOMORROW]])
  })

  it('the same refusal on a later sweep writes no second row', async () => {
    const { deps, claimAttempt } = build({
      grants: [grant({ dates: [TODAY] })],
      attempts: [attempt({ date: TODAY, status: 'blocked', reason_code: 'PRICE_FACT_UNVERIFIED' })],
      runPublish: async () => ({ status: 409, body: { success: false, error: 'PRICE_FACT_UNVERIFIED' } }),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:blocked(PRICE_FACT_UNVERIFIED)`])
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('practice mode: a refusal is reported and nothing is written', async () => {
    const { deps, claimAttempt } = build({ live: false, runPublish: async () => ({ status: 409, body: { error: 'PRICE_CLAIM_UNBACKED' } }) })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:blocked(PRICE_CLAIM_UNBACKED)`, `${TOMORROW}:blocked(PRICE_CLAIM_UNBACKED)`])
    expect(claimAttempt).not.toHaveBeenCalled()
  })
})

describe('runAutoPublishSweep — outcomes of a live send', () => {
  const failing = (certainty: string | undefined) => async (input: RunPublishInput) =>
    input.command.no_publish
      ? { status: 200, body: { success: true } }
      : { status: 200, body: { receipt: { published: [], failed: [{ date: input.command.dates?.[0], error: 'x', ...(certainty ? { certainty } : {}) }] } } }

  it('a definite refusal is retried later with backoff (attempt 1 -> 10 minutes)', async () => {
    const { deps, finishAttempt } = build({ grants: [grant({ dates: [TOMORROW] })], runPublish: failing('rejected') })
    await runAutoPublishSweep(deps)
    const patch = finishAttempt.mock.calls[0][0].patch
    expect(patch.status).toBe('failed_retryable')
    expect(patch.next_retry_at).toBe(new Date(NOW.getTime() + 10 * 60_000).toISOString())
  })

  it('🔴 an uncertain failure is UNKNOWN_OUTCOME and is not retried', async () => {
    const { deps, finishAttempt } = build({ grants: [grant({ dates: [TOMORROW] })], runPublish: failing('unknown') })
    await runAutoPublishSweep(deps)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'unknown_outcome' })
  })

  it('🔴 a failure with no certainty on record counts as unknown', async () => {
    const { deps, finishAttempt } = build({ grants: [grant({ dates: [TOMORROW] })], runPublish: failing(undefined) })
    await runAutoPublishSweep(deps)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'unknown_outcome' })
  })

  it('🔴 the runner throwing after the claim is UNKNOWN_OUTCOME (the Post may exist)', async () => {
    const { deps, finishAttempt } = build({
      grants: [grant({ dates: [TOMORROW] })],
      runPublish: async input => {
        if (input.command.no_publish) return { status: 200, body: { success: true } }
        throw new Error('socket hang up')
      },
    })
    const summary = await runAutoPublishSweep(deps)
    expect(finishAttempt.mock.calls[0][0].patch).toMatchObject({ status: 'unknown_outcome', reason_code: 'RUNNER_THREW' })
    expect(resultsOf(summary)).toContain(`${TOMORROW}:unknown_outcome(RUNNER_THREW)`)
  })
})

describe('runAutoPublishSweep — what earlier attempts mean', () => {
  const sentDates = (runPublish: ReturnType<typeof build>['runPublish']) =>
    runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates?.[0])

  it.each([
    ['published', 'ALREADY_PUBLISHED'],
    ['unknown_outcome', 'UNKNOWN_OUTCOME'],
    ['failed_final', 'FAILED_FINAL'],
    ['missed_window', 'MISSED_WINDOW'],
  ] as const)('🔴 an earlier %s attempt is final: skipped, not sent', async (status, reason) => {
    const { deps, runPublish } = build({ attempts: [attempt({ date: TOMORROW, status })] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toContain(`${TOMORROW}:skipped(${reason})`)
    expect(sentDates(runPublish)).not.toContain(TOMORROW)
  })

  it('a retry that is not due yet waits; one that is due is re-claimed with the next attempt number', async () => {
    const notDue = build({ attempts: [attempt({ date: TOMORROW, status: 'failed_retryable', next_retry_at: '2026-10-11T19:00:00.000Z' })] })
    expect(resultsOf(await runAutoPublishSweep(notDue.deps))).toContain(`${TOMORROW}:skipped(WAITING_RETRY)`)

    const due = build({ attempts: [attempt({ date: TOMORROW, status: 'failed_retryable', attempt_no: 1, next_retry_at: '2026-10-11T17:00:00.000Z' })] })
    await runAutoPublishSweep(due.deps)
    const reclaim = due.claimAttempt.mock.calls.map(c => c[0]).find(c => c.date === TOMORROW)
    expect(reclaim).toMatchObject({ fromStatus: 'failed_retryable', attemptNo: 2 })
  })

  it('a block from an earlier sweep is re-evaluated (reclaimed) every sweep', async () => {
    const { deps, claimAttempt } = build({ attempts: [attempt({ date: TOMORROW, status: 'blocked', reason_code: 'PRICE_FACT_UNVERIFIED' })] })
    await runAutoPublishSweep(deps)
    expect(claimAttempt.mock.calls.map(c => c[0]).find(c => c.date === TOMORROW)).toMatchObject({ fromStatus: 'blocked' })
  })

  it('🔴 a fresh claim by someone else is left alone; a stale one becomes UNKNOWN_OUTCOME and is not sent', async () => {
    const fresh = build({ attempts: [attempt({ date: TOMORROW, status: 'claimed', updated_at: '2026-10-11T17:55:00.000Z' })] })
    expect(resultsOf(await runAutoPublishSweep(fresh.deps))).toContain(`${TOMORROW}:skipped(CLAIMED_IN_PROGRESS)`)

    const stale = build({ attempts: [attempt({ date: TOMORROW, status: 'claimed', updated_at: '2026-10-11T16:00:00.000Z', request_id: 'req-stale' })] })
    await runAutoPublishSweep(stale.deps)
    expect(stale.finishAttempt.mock.calls.map(c => c[0]).find(c => c.date === TOMORROW)).toMatchObject({
      requestId: 'req-stale',
      patch: { status: 'unknown_outcome', reason_code: 'STALE_CLAIM' },
    })
    expect(sentDates(stale.runPublish)).not.toContain(TOMORROW)
  })
})

describe('runAutoPublishSweep — this week’s whole-pack card', () => {
  const OTHER = 'c0000000-0000-0000-0000-000000000002'
  const liveFor = (runPublish: ReturnType<typeof build>['runPublish'], clientId: string) =>
    runPublish.mock.calls.filter(call => call[0].command.no_publish === false && call[0].clientId === clientId)

  it('publishes when this week’s card is approved', async () => {
    const { deps, runPublish } = build({ weekPack: async () => 'approved' })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    expect(liveFor(runPublish, CLIENT)).toHaveLength(2)
  })

  it('does not publish when the card is refused, and still publishes the next client', async () => {
    const { deps, runPublish, claimAttempt } = build({
      grants: [
        grant(),
        grant({ id: 'auth-2', request_id: 'req-auth-2', client_id: OTHER, plan_id: 'b0000000-0000-0000-0000-000000000002' }),
      ],
      clientIds: [CLIENT, OTHER],
      weekPack: async (clientId) => (clientId === CLIENT ? 'unapproved' : 'approved'),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.filter(row => row.client_id === CLIENT).map(row => row.reason)).toEqual([
      'WEEK_PACK_NOT_APPROVED',
      'WEEK_PACK_NOT_APPROVED',
    ])
    expect(liveFor(runPublish, CLIENT)).toHaveLength(0)
    expect(claimAttempt.mock.calls.map(call => call[0].clientId)).not.toContain(CLIENT)
    expect(liveFor(runPublish, OTHER).length).toBeGreaterThan(0)
  })

  it('does not publish when the card is missing or the lookup fails', async () => {
    for (const [read, reason] of [['missing', 'WEEK_PACK_MISSING'], ['unreadable', 'WEEK_PACK_UNREADABLE']] as const) {
      const { deps, runPublish } = build({ weekPack: async () => read })
      const summary = await runAutoPublishSweep(deps)
      expect(summary.records.every(row => row.reason === reason)).toBe(true)
      expect(liveFor(runPublish, CLIENT)).toHaveLength(0)
    }
    const thrown = build({ weekPack: async () => { throw new Error('down') } })
    const summary = await runAutoPublishSweep(thrown.deps)
    expect(summary.records.every(row => row.reason === 'WEEK_PACK_UNREADABLE')).toBe(true)
    expect(liveFor(thrown.runPublish, CLIENT)).toHaveLength(0)
  })

  it('does not publish an approval that belongs to another week', async () => {
    const otherWeek = '2026-01-05'
    const { deps, runPublish } = build({
      weekPack: (clientId, scheduledDate) => lookupWeekPackApproval(otherWeekDb(otherWeek), clientId, scheduledDate),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(row => row.reason === 'WEEK_PACK_MISSING')).toBe(true)
    expect(liveFor(runPublish, CLIENT)).toHaveLength(0)
  })

  it('publishes when the client waived the card (no card for that week), through the real lookup', async () => {
    const { deps, runPublish } = build({
      weekPack: (clientId, scheduledDate) => lookupWeekPackApproval(waiverDb(null), clientId, scheduledDate),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    expect(liveFor(runPublish, CLIENT)).toHaveLength(2)
  })

  it('🔴 a declined card still stops the client that waived the card', async () => {
    const { deps, runPublish } = build({
      weekPack: (clientId, scheduledDate) => lookupWeekPackApproval(waiverDb('declined'), clientId, scheduledDate),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records).toHaveLength(2)
    expect(summary.records.every(row => row.reason === 'WEEK_PACK_NOT_APPROVED')).toBe(true)
    expect(liveFor(runPublish, CLIENT)).toHaveLength(0)
  })

  it('publishes this week when this week is approved and next week is not', async () => {
    const nextWeek = targetWeek(NOW).weekStart
    expect(nextWeek).toBe('2026-10-19')
    expect(weekStartOfScheduledDate(TODAY)).toBe('2026-10-12')
    const { deps, runPublish } = build({
      weekPack: (clientId, scheduledDate) => lookupWeekPackApproval(otherWeekDb('2026-10-12'), clientId, scheduledDate),
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    expect(liveFor(runPublish, CLIENT)).toHaveLength(2)

    const nextOnly = build({
      weekPack: (clientId, scheduledDate) => lookupWeekPackApproval(otherWeekDb(nextWeek), clientId, scheduledDate),
    })
    const blocked = await runAutoPublishSweep(nextOnly.deps)
    expect(blocked.records.every(row => row.reason === 'WEEK_PACK_MISSING')).toBe(true)
    expect(liveFor(nextOnly.runPublish, CLIENT)).toHaveLength(0)
  })
})

function otherWeekDb(weekStart: string) {
  const planData = {
    planKind: 'weekly_slot_plan_v1', platform: 'facebook', weekStart, weekEnd: weekStart,
    status: 'ready', counts: { story: 1, post: 1, reel: 0 }, items: [], slotDigest: 'abc',
    approval: { status: 'confirmed', at: '2026-10-10T00:00:00.000Z' },
  }
  const row = { client_id: CLIENT, platform: 'facebook', plan_data: planData }
  return {
    from() {
      const filters: Array<(item: typeof row) => boolean> = []
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          filters.push((item) => {
            const arrow = column.indexOf('->>')
            if (arrow === -1) return (item as unknown as Record<string, unknown>)[column] === value
            return item.plan_data[column.slice(arrow + 3) as 'weekStart'] === value
          })
          return chain
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const found = filters.every((keep) => keep(row))
          return { data: found ? { id: 'row-1', plan_data: row.plan_data } : null, error: null }
        },
      }
      return chain
    },
  } as unknown as import('@supabase/supabase-js').SupabaseClient
}

/** A client with the image-post waiver on, and this week's card either absent or in the given state. */
function waiverDb(approval: 'declined' | null) {
  const planData = {
    planKind: 'weekly_slot_plan_v1', platform: 'facebook', weekStart: '2026-10-12', weekEnd: '2026-10-18',
    status: 'ready', counts: { story: 1, post: 1, reel: 0 }, items: [], slotDigest: 'abc',
    ...(approval ? { approval: { status: approval, at: '2026-10-10T00:00:00.000Z' } } : {}),
  }
  return {
    from(table: string) {
      const filters: Array<(item: Record<string, unknown>) => boolean> = []
      const chain = {
        select: () => chain,
        eq(column: string, value: unknown) {
          filters.push((item) => {
            let found: unknown = item
            for (const key of column.split(/->>?/)) {
              found = typeof found === 'object' && found !== null ? (found as Record<string, unknown>)[key] : undefined
            }
            return found === value
          })
          return chain
        },
        order: () => chain,
        limit: () => chain,
        // The "any declined row this week" read awaits the chain directly.
        then(resolve: (value: unknown) => void) {
          const row = { client_id: CLIENT, platform: 'facebook', plan_data: planData }
          const hit = approval !== null && filters.every((keep) => keep(row))
          resolve({ data: hit ? [{ id: 'row-1' }] : [], error: null })
        },
        maybeSingle: async () => {
          if (table === 'clients') {
            const client = {
              id: CLIENT,
              publishing_calendar_config: { image_post_week_plan_waiver: { enabled: true, basis: 'test' } },
            }
            return { data: filters.every((keep) => keep(client)) ? client : null, error: null }
          }
          const row = { client_id: CLIENT, platform: 'facebook', plan_data: planData }
          const found = approval !== null && filters.every((keep) => keep(row))
          return { data: found ? { id: 'row-1', plan_data: planData } : null, error: null }
        },
      }
      return chain
    },
  } as unknown as import('@supabase/supabase-js').SupabaseClient
}

describe('runAutoPublishSweep — the client standing authorisation', () => {
  const systemGrant = (overrides: Partial<AutoPublishAuthorization> = {}) =>
    grant({ authorized_by_email: 'system:image-post-auto-authorize', authorized_by_user_id: '00000000-0000-4000-8000-00000000a0b0', ...overrides })

  it('🔴 a system grant with the switch off acts on nothing', async () => {
    const { deps, runPublish } = build({ grants: [systemGrant()], standing: async () => false })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual(['*:skipped(STANDING_AUTHORIZATION_OFF)'])
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('🔴 a system grant is never accepted on the administrator list alone', async () => {
    const { deps, runPublish } = build({ grants: [systemGrant()], standing: async () => false })
    deps.isGlobalAdmin = () => true
    await runAutoPublishSweep(deps)
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('a system grant with the switch on publishes live even when the client is not on the env allow-list', async () => {
    const { deps } = build({ grants: [systemGrant()], standing: async () => true, live: true, clientIds: [] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    expect(summary.records.every(r => r.mode === 'live')).toBe(true)
  })

  it('🔴 the global live switch off keeps a system grant in practice, standing switch or not', async () => {
    const { deps, claimAttempt } = build({ grants: [systemGrant()], standing: async () => true, live: false, clientIds: [] })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.mode === 'practice')).toBe(true)
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('🔴 the standing switch never makes a person grant live for a client off the allow-list', async () => {
    const { deps, claimAttempt } = build({ standing: async () => true, live: true, clientIds: [] })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.mode === 'practice')).toBe(true)
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('🔴 the switch turned off mid-sweep stops the sends that have not gone yet', async () => {
    let reads = 0
    // on for the opening checks and the first date's re-check, then off
    const { deps, runPublish } = build({ grants: [systemGrant()], standing: async () => ++reads <= 2 })
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TODAY]])
    expect(resultsOf(summary)[0]).toBe(`${TODAY}:published`)
    expect(resultsOf(summary)).not.toContain(`${TOMORROW}:published`)
  })

  it('🔴 an error reading the switch counts as off', async () => {
    const { deps, runPublish } = build({
      grants: [systemGrant()],
      standing: async () => {
        throw new Error('db down')
      },
    })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual(['*:skipped(STANDING_AUTHORIZATION_OFF)'])
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('a person grant is unaffected by the switch being off', async () => {
    const { deps } = build({ standing: async () => false })
    expect(resultsOf(await runAutoPublishSweep(deps))).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
  })
})

describe('runAutoPublishSweep — the client live switch (system grants only)', () => {
  const systemGrant = (overrides: Partial<AutoPublishAuthorization> = {}) =>
    grant({ authorized_by_email: 'system:image-post-auto-authorize', authorized_by_user_id: '00000000-0000-4000-8000-00000000a0b0', ...overrides })

  it('🔴 global switch off + standing on + client live on: publishes for real, marked live via the client switch', async () => {
    const { deps, claimAttempt } = build({ grants: [systemGrant()], standing: async () => true, clientLive: async () => true, live: false, clientIds: [] })
    const summary = await runAutoPublishSweep(deps)
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:published`])
    expect(summary.records.every(r => r.mode === 'live' && r.live_via === 'client_switch')).toBe(true)
    expect(claimAttempt).toHaveBeenCalledTimes(2)
  })

  it('🔴 global switch off + client live off (or never wired, or unreadable): practice, nothing claimed', async () => {
    for (const clientLive of [async () => false, undefined, async () => { throw new Error('db down') }]) {
      const { deps, claimAttempt } = build({ grants: [systemGrant()], standing: async () => true, clientLive, live: false, clientIds: [] })
      const summary = await runAutoPublishSweep(deps)
      expect(summary.records.every(r => r.mode === 'practice' && r.live_via === undefined)).toBe(true)
      expect(claimAttempt).not.toHaveBeenCalled()
    }
  })

  it('🔴 the client live switch never acts without the standing switch', async () => {
    const { deps, runPublish } = build({ grants: [systemGrant()], standing: async () => false, clientLive: async () => true, live: false })
    expect(resultsOf(await runAutoPublishSweep(deps))).toEqual(['*:skipped(STANDING_AUTHORIZATION_OFF)'])
    expect(runPublish).not.toHaveBeenCalled()
  })

  it('🔴 the client live switch never makes a person grant live', async () => {
    const { deps, claimAttempt } = build({ standing: async () => true, clientLive: async () => true, live: false })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.mode === 'practice')).toBe(true)
    expect(claimAttempt).not.toHaveBeenCalled()
  })

  it('🔴 the client live switch turned off mid-sweep stops the sends that have not gone yet', async () => {
    let reads = 0
    // on for the opening check and the first date's re-check, then off
    const { deps, runPublish } = build({
      grants: [systemGrant()], standing: async () => true, clientLive: async () => ++reads <= 2, live: false, clientIds: [],
    })
    const summary = await runAutoPublishSweep(deps)
    expect(runPublish.mock.calls.filter(c => c[0].command.no_publish === false).map(c => c[0].command.dates)).toEqual([[TODAY]])
    expect(resultsOf(summary)).toEqual([`${TODAY}:published`, `${TOMORROW}:blocked(ABORTED_BEFORE_SEND)`])
  })

  it('with the global switch on, the client live switch is not consulted and records say live via env', async () => {
    const clientLive = vi.fn(async () => false)
    const { deps } = build({ grants: [systemGrant()], standing: async () => true, clientLive, live: true, clientIds: [] })
    const summary = await runAutoPublishSweep(deps)
    expect(summary.records.every(r => r.mode === 'live' && r.live_via === 'env')).toBe(true)
    expect(clientLive).not.toHaveBeenCalled()
  })
})
