import { describe, expect, it, vi } from 'vitest'
import { CLIENT_A, buildTables } from '@/lib/kernel/__tests__/fixtures'
import { createFakeSupabase } from '@/lib/kernel/__tests__/fake-supabase'
import type { MetaAdsetDailyRow } from '@/lib/meta/adset-insights'
import { readOnce, summarise } from '../readout'
import { revokeFrameLaunch, type RevokeDeps } from '../revoke'
import { LAUNCH_RECEIPT_ACTION, READOUT_ACTION, REVOKE_ACTION } from '../receipts'

const DRAFT_ID = 'feed0000-0000-4000-8000-00000000d001'

function row(over: Partial<MetaAdsetDailyRow>): MetaAdsetDailyRow {
  return { adset_id: 'set-1', adset_name: 'n', campaign_id: 'c', campaign_name: 'c', insight_date: '2026-12-12', spend: 0, impressions: 0, reach: null, clicks: 0, frequency: null, cpm: null, ctr: null, cpc: null, leads: 0, messaging_conversations: 0, results: 0, cost_per_result: null, ...over } as MetaAdsetDailyRow
}

function db(launched: boolean) {
  const tables = buildTables({})
  tables.flywheel_actions.push({
    id: DRAFT_ID, client_id: CLIENT_A, flywheel: 'ads', action_type: 'ads.create_ad',
    payload: { status: 'active', campaignId: 'camp-1', adSetId: 'set-1', adIds: ['ad-1'], adAccountId: 'act_9' },
  })
  if (launched) tables.flywheel_actions.push({ id: 'r1', client_id: CLIENT_A, flywheel: 'ads', action_type: LAUNCH_RECEIPT_ACTION, payload: { draftActionId: DRAFT_ID, outcome: 'live' } })
  return { tables, sb: createFakeSupabase(tables) }
}

describe('data agent readout', () => {
  it("counts the ad set's own result type, never the other one, and only this ad set", () => {
    const rows = [row({ spend: 10, leads: 2, messaging_conversations: 5 }), row({ spend: 6, leads: 1 }), row({ adset_id: 'other', spend: 99, leads: 9 })]
    expect(summarise(rows, 'set-1', 'lead')).toEqual({ spend: 16, results: 3, costPerResult: 5.33 })
    expect(summarise(rows, 'set-1', 'messaging_started')).toEqual({ spend: 16, results: 5, costPerResult: 3.2 })
    expect(summarise(rows, 'set-1', null)).toEqual({ spend: 16, results: null, costPerResult: null })
    expect(summarise([], 'set-1', 'lead')).toEqual({ spend: 0, results: 0, costPerResult: null })
  })

  it('writes one readout receipt using the ad set read-back for the result type', async () => {
    const { tables, sb } = db(true)
    const insights = vi.fn(async () => ({ rows: [row({ spend: 20, leads: 4 })], complete: true }))
    const out = await readOnce({
      sb, clientId: CLIENT_A, draftActionId: DRAFT_ID, launchedAt: new Date('2026-12-11T09:00:00Z'), day: 1, now: new Date('2026-12-12T09:00:00Z'),
      deps: { token: async () => 'tok', adSet: async () => ({ destination_type: 'ON_AD', optimization_goal: 'LEAD_GENERATION' }), insights },
    })
    expect(out.readout).toMatchObject({ resultType: 'lead', spend: 20, results: 4, costPerResult: 5, complete: true })
    expect(insights).toHaveBeenCalledWith('act_9', 'tok', '2026-12-11', '2026-12-12')
    expect(tables.flywheel_actions.filter((r) => r.action_type === READOUT_ACTION)).toHaveLength(1)
  })

  it('no token → a readout that says it read nothing, not zeros', async () => {
    const { sb } = db(true)
    const out = await readOnce({
      sb, clientId: CLIENT_A, draftActionId: DRAFT_ID, launchedAt: new Date('2026-12-11T09:00:00Z'), day: 3, now: new Date('2026-12-14T09:00:00Z'),
      deps: { token: async () => null, adSet: vi.fn(), insights: vi.fn() },
    })
    expect(out.readout).toMatchObject({ spend: null, results: null, complete: false })
  })
})

describe('撤 (revoke)', () => {
  function deps(status = 'PAUSED'): RevokeDeps & { pause: ReturnType<typeof vi.fn> } {
    return { token: async () => 'tok', pause: vi.fn(async () => ({ ok: true, failed: [] })), readStatus: async () => status }
  }

  it('pauses an ad this line launched, marks it paused and writes a receipt', async () => {
    const { tables, sb } = db(true)
    const d = deps()
    const r = await revokeFrameLaunch({ sb, clientId: CLIENT_A, draftActionId: DRAFT_ID, requestedBy: 'agent_key:k', now: new Date(), deps: d })
    expect(r.ok).toBe(true)
    expect(d.pause).toHaveBeenCalledWith({ campaignId: 'camp-1', adSetId: 'set-1', adIds: ['ad-1'] }, 'tok')
    expect((tables.flywheel_actions.find((x) => x.id === DRAFT_ID)?.payload as { status: string }).status).toBe('paused')
    expect(tables.flywheel_actions.filter((x) => x.action_type === REVOKE_ACTION)).toHaveLength(1)
  })

  it('refuses anything this line did not launch, and never calls Meta', async () => {
    const { sb } = db(false)
    const d = deps()
    const r = await revokeFrameLaunch({ sb, clientId: CLIENT_A, draftActionId: DRAFT_ID, requestedBy: 'x', now: new Date(), deps: d })
    expect(r.ok).toBe(false)
    expect(d.pause).not.toHaveBeenCalled()
  })

  it('a read-back that is not PAUSED is reported as not done', async () => {
    const { sb } = db(true)
    const r = await revokeFrameLaunch({ sb, clientId: CLIENT_A, draftActionId: DRAFT_ID, requestedBy: 'x', now: new Date(), deps: deps('ACTIVE') })
    expect(r.ok).toBe(false)
  })
})

describe('撤 with no id', () => {
  it('finds the most recent ad this line put live that is still active', async () => {
    const { tables, sb } = db(true)
    tables.flywheel_actions[1].created_at = new Date().toISOString()
    const { latestLiveLaunch } = await import('../revoke')
    expect(await latestLiveLaunch(sb, CLIENT_A, new Date())).toBe(DRAFT_ID)
    ;(tables.flywheel_actions[0].payload as { status: string }).status = 'paused'
    expect(await latestLiveLaunch(sb, CLIENT_A, new Date())).toBeNull()
  })
})
