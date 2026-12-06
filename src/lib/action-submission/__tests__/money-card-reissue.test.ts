import { describe, expect, it } from 'vitest'
import { createCapabilities } from '@/lib/capabilities'
import { ACTION_REGISTRY } from '@/lib/kernel/registry'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import { CLIENT_A, makeFixture, type Fixture } from '@/lib/kernel/__tests__/fixtures'
import type { BudgetSnapshot } from '@/lib/ads-budget-card/types'
import type { LiveFacts } from '@/lib/ads-pause-card/guard'
import { CLIENT_BUDGET_FACT_FRESH_MS } from '@/lib/capabilities/ads/envelope-facts'
import { decideConfirmationCard, type CardClicker } from '@/lib/confirmation-card'
import { budgetSubject } from '@/lib/ads-budget-card/facts'
import {
  MONEY_ACTION,
  confirmMoneyBudget,
  issueMoneyBudget,
  issueMoneyPause,
  loadMoneyHold,
  type MoneyCardRef,
  type MoneyHold,
  type MoneyWriteResult,
} from '../money-card'

const START = '2026-11-09T00:00:00.000Z'
const OPC: CardClicker = { kind: 'opc', email: 'opc@example.com' }
const MINUTE = 60 * 1000

function fixture(): Fixture {
  return makeFixture({
    registry: ACTION_REGISTRY,
    startAt: START,
    capabilities: (sb) => ({ [CONFIRMATION_ACTION_KEY]: createCapabilities(sb)[CONFIRMATION_ACTION_KEY] }),
  })
}

function live(over: Partial<BudgetSnapshot> = {}): BudgetSnapshot {
  return {
    registeredAccountIds: ['act_test'],
    accountId: 'act_test',
    adsetId: 'set-1',
    status: 'ACTIVE',
    currentCents: 1000,
    name: '组',
    accountCapCents: 5000,
    accountLiveCents: 1000,
    countedInLive: true,
    otherAccountsLiveCents: 0,
    clientCapCents: 8000,
    lifetimeBlocks: false,
    stepRatio: 0.2,
    ...over,
  }
}

function issue(f: Fixture, after: number, entityId = 'set-1', over: Partial<BudgetSnapshot> = {}, before = 1000) {
  return issueMoneyBudget({
    kernel: f.kernel,
    sb: f.supabase,
    clientId: CLIENT_A,
    clicker: OPC,
    source: after > 1000 ? 'scorecard_up' : 'scorecard_down',
    level: 'adset',
    entityId,
    adAccountId: 'act_test',
    campaignId: 'cmp-1',
    scaleAdsetId: after > 1000 ? entityId : null,
    name: '组',
    beforeCents: before,
    afterCents: after,
    snapshotAt: f.clock.now.toISOString(),
    goalId: null,
    cycleDate: '2026-11-09',
    requestId: '11111111-2222-4333-8444-555555555555',
    freshMs: CLIENT_BUDGET_FACT_FRESH_MS,
    readLive: async () => live({ adsetId: entityId, ...over }),
    now: f.clock.now,
  })
}

function pauseLive(entityId: string): LiveFacts {
  return {
    registeredAccountIds: ['act_test'],
    target: { id: entityId, status: 'ACTIVE', accountId: 'act_test' },
    campaignAdSets: [
      { id: entityId, status: 'ACTIVE', accountId: 'act_test' },
      { id: 'set-other', status: 'ACTIVE', accountId: 'act_test' },
    ],
  }
}

function pause(f: Fixture, entityId = 'set-p') {
  return issueMoneyPause({
    kernel: f.kernel,
    sb: f.supabase,
    clientId: CLIENT_A,
    clicker: OPC,
    entityId,
    adAccountId: 'act_test',
    campaignId: 'cmp-1',
    name: '组',
    kernelRunId: 'kr-1',
    kernelDecisionId: 'kd-1',
    readLive: async () => pauseLive(entityId),
    now: f.clock.now,
  })
}

async function holds(f: Fixture): Promise<MoneyHold[]> {
  const { data } = await f.supabase.from('flywheel_actions').select('id, payload')
    .eq('client_id', CLIENT_A).eq('action_type', MONEY_ACTION)
  return ((data ?? []) as Array<{ payload: MoneyHold }>).map((row) => row.payload)
}

function confirmCut(f: Fixture, card: MoneyCardRef, writes: MoneyHold[]) {
  return confirmMoneyBudget({
    kernel: f.kernel,
    sb: f.supabase,
    clientId: CLIENT_A,
    runId: card.runId,
    clicker: OPC,
    resolution: 'confirm',
    expectedDecisionId: card.expectedDecisionId,
    fingerprint: card.fingerprint,
    now: f.clock.now,
    freshMs: CLIENT_BUDGET_FACT_FRESH_MS,
    readLive: async () => live(),
    write: async (hold): Promise<MoneyWriteResult> => {
      writes.push(hold)
      return { wroteMeta: true, readbackCents: hold.afterCents, reason: '已改。' }
    },
  })
}

describe('money card re-issue after expiry or a changed amount', () => {
  it('an expired card does not block a new card for the same ad set', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    f.clock.now = new Date(f.clock.now.getTime() + 31 * MINUTE)
    const second = await issue(f, 800)
    expect(second.card?.runId).toBeTruthy()
    expect(second.card?.runId).not.toBe(first.card?.runId)
    const old = await loadMoneyHold(f.supabase, CLIENT_A, first.card!.runId)
    expect(old?.payload.status).not.toBe('holding')
  })

  it('a different amount gets its own card, not the old one', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    const second = await issue(f, 900)
    expect(second.card?.runId).not.toBe(first.card?.runId)
    const row = await loadMoneyHold(f.supabase, CLIENT_A, second.card!.runId)
    expect(row?.payload.afterCents).toBe(900)
    const old = await loadMoneyHold(f.supabase, CLIENT_A, first.card!.runId)
    expect(old?.payload.status).not.toBe('holding')
  })

  it('the replaced card cannot be confirmed into a write', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    await issue(f, 900)
    const writes: MoneyHold[] = []
    const result = await confirmCut(f, first.card!, writes)
    expect(result.wroteMeta).toBe(false)
    expect(writes).toHaveLength(0)
  })

  it('the helper can confirm a live card (control)', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    const writes: MoneyHold[] = []
    await confirmCut(f, first.card!, writes)
    expect(writes).toHaveLength(1)
  })

  it('the same amount clicked twice still has one card and one hold', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    const second = await issue(f, 800)
    expect(second.card?.runId).toBe(first.card?.runId)
    expect((await holds(f)).filter((hold) => hold.status === 'holding')).toHaveLength(1)
  })

  it('an expired raise no longer counts against the daily cap', async () => {
    const f = fixture()
    const tight = { accountLiveCents: 2000, accountCapCents: 2250 }
    await issue(f, 1100, 'set-a', tight)
    f.clock.now = new Date(f.clock.now.getTime() + 31 * MINUTE)
    const other = await issue(f, 1200, 'set-b', tight)
    expect(other.reason ?? '').not.toContain('同时在改的预算')
  })

  it('an expired pause card does not block a new pause card', async () => {
    const f = fixture()
    const first = await pause(f)
    expect(first.card?.runId).toBeTruthy()
    f.clock.now = new Date(f.clock.now.getTime() + 31 * MINUTE)
    const second = await pause(f)
    expect(second.card?.runId).not.toBe(first.card?.runId)
  })

  it('two clicks at once never write twice', async () => {
    const f = fixture()
    const settled = await Promise.allSettled([issue(f, 800), issue(f, 800)])
    const writes: MoneyHold[] = []
    const cards = settled.flatMap((one) => (one.status === 'fulfilled' && one.value.card ? [one.value.card] : []))
    expect(cards.length).toBeGreaterThan(0)
    for (const card of cards) await confirmCut(f, card, writes)
    expect(writes).toHaveLength(1)
    for (const card of cards) {
      const { data } = await f.supabase.from('flywheel_actions').select('id')
        .eq('client_id', CLIENT_A).eq('action_type', MONEY_ACTION).eq('payload->>cardRunId', card.runId)
      expect(data ?? []).toHaveLength(1)
    }
  })

  it('two different amounts at once never write twice', async () => {
    const f = fixture()
    let current = 1000
    const settled = await Promise.allSettled([issue(f, 800), issue(f, 900)])
    const cards = settled.flatMap((one) => (one.status === 'fulfilled' && one.value.card ? [one.value.card] : []))
    const writes: MoneyHold[] = []
    for (const card of cards) {
      await confirmMoneyBudget({
        kernel: f.kernel, sb: f.supabase, clientId: CLIENT_A, runId: card.runId, clicker: OPC,
        resolution: 'confirm', expectedDecisionId: card.expectedDecisionId, fingerprint: card.fingerprint,
        now: f.clock.now, freshMs: CLIENT_BUDGET_FACT_FRESH_MS,
        readLive: async () => live({ currentCents: current }),
        write: async (hold): Promise<MoneyWriteResult> => {
          writes.push(hold)
          current = hold.afterCents
          return { wroteMeta: true, readbackCents: hold.afterCents, reason: '已改。' }
        },
      })
    }
    expect(writes.length).toBeLessThanOrEqual(1)
  })

  it('a confirmed card that has not written yet blocks a new card', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    const view = await decideConfirmationCard(f.kernel, {
      clientId: CLIENT_A, runId: first.card!.runId, clicker: OPC, resolution: 'confirm',
      expectedDecisionId: first.card!.expectedDecisionId, fingerprint: first.card!.fingerprint, now: f.clock.now,
    })
    expect(view.status).toBe('confirmed')
    const second = await issue(f, 900)
    expect(second.card).toBeNull()
    expect(second.reason).toContain('已经确认')
    const old = await loadMoneyHold(f.supabase, CLIENT_A, first.card!.runId)
    expect(old?.payload.status).toBe('holding')
  })

  it('an old card that cannot be read blocks a new card instead of being treated as gone', async () => {
    const f = fixture()
    const first = await issue(f, 800)
    const row = await loadMoneyHold(f.supabase, CLIENT_A, first.card!.runId)
    const subject = budgetSubject({
      prescriptionId: 'set-1', adsetId: 'set-1', adAccountId: 'act_test', newDailyBudgetCents: 800, name: '组',
      expectedMetric: 'ads.account.spend', direction: 'down', observationWindowDays: 7,
    })
    expect(row?.payload.subjectKey).toBe(subject)
    await f.supabase.from('flywheel_actions').update({
      payload: { ...row!.payload, cardRunId: '99999999-0000-4000-8000-000000000000' },
    }).eq('id', row!.id)
    const second = await issue(f, 900)
    expect(second.card).toBeNull()
    expect(second.reason).toContain('读不出来')
  })

  it('a card whose checks were not all green is not handed back once the facts change', async () => {
    const f = fixture()
    const first = await issue(f, 1100, 'set-up', { clientCapCents: null })
    expect(first.reason).toBeTruthy()
    const second = await issue(f, 1100, 'set-up')
    expect(second.card?.runId).not.toBe(first.card?.runId)
    const old = await loadMoneyHold(f.supabase, CLIENT_A, first.card!.runId)
    expect(old?.payload.status).toBe('void')
  })

  it('a replaced order with the same card content still ends with one confirmable card', async () => {
    const f = fixture()
    const first = await issue(f, 800, 'set-1', {}, 1050)
    const second = await issue(f, 800, 'set-1', {}, 1000)
    expect(second.card?.runId).not.toBe(first.card?.runId)
    expect(await loadMoneyHold(f.supabase, CLIENT_A, second.card!.runId)).toBeTruthy()
    const writes: MoneyHold[] = []
    await confirmCut(f, second.card!, writes)
    expect(writes).toHaveLength(1)
    const stale: MoneyHold[] = []
    const old = await confirmCut(f, first.card!, stale)
    expect(old.wroteMeta).toBe(false)
    expect(stale).toHaveLength(0)
  })

  it('a pause card from a different pause suggestion is not handed back', async () => {
    const f = fixture()
    const first = await pause(f)
    const second = await issueMoneyPause({
      kernel: f.kernel, sb: f.supabase, clientId: CLIENT_A, clicker: OPC, entityId: 'set-p',
      adAccountId: 'act_test', campaignId: 'cmp-1', name: '组', kernelRunId: 'kr-2', kernelDecisionId: 'kd-2',
      readLive: async () => pauseLive('set-p'), now: f.clock.now,
    })
    expect(second.card?.runId).not.toBe(first.card?.runId)
    expect(await loadMoneyHold(f.supabase, CLIENT_A, second.card!.runId)).toBeTruthy()
  })
})
