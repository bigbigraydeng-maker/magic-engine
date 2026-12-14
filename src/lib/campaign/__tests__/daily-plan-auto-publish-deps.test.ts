/**
 * Two production readers of the auto-publisher (daily-plan-auto-publish-deps.ts), against a fake database:
 * paused campaigns are not offered to the standing authorisation, and a malformed send time reaches the sweep as
 * written (so the sweep can refuse that date instead of guessing 08:00).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { buildAutoAuthorizeDeps, loadPlanState } from '../daily-plan-auto-publish-deps'

const mockFrom = vi.mocked(supabaseAdmin.from)
const CLIENT = 'c0000000-0000-0000-0000-000000000001'

function chain(resolveAt: string, result: unknown) {
  const query: Record<string, ReturnType<typeof vi.fn>> = {}
  for (const method of ['select', 'eq', 'contains', 'gte', 'order', 'limit', 'in', 'not', 'maybeSingle']) query[method] = vi.fn().mockReturnValue(query)
  query[resolveAt].mockResolvedValue(result)
  return query
}

afterEach(() => vi.resetAllMocks())

describe('listNewestPlans (standing authorisation)', () => {
  it('🔴 offers only the newest plan of each ACTIVE campaign; a paused campaign is left out', async () => {
    const plans = chain('limit', {
      data: [
        { id: 'p-new-a', campaign_id: 'camp-a', plan_data: {} },
        { id: 'p-old-a', campaign_id: 'camp-a', plan_data: {} },
        { id: 'p-b', campaign_id: 'camp-paused', plan_data: {} },
      ],
      error: null,
    })
    const campaigns = chain('in', { data: [{ id: 'camp-a' }], error: null })
    mockFrom.mockReturnValueOnce(plans as never).mockReturnValueOnce(campaigns as never)
    const rows = await buildAutoAuthorizeDeps(new Date('2026-12-10T00:00:00Z'), {} as NodeJS.ProcessEnv).listNewestPlans(CLIENT)
    expect(rows.map(r => r.id)).toEqual(['p-new-a'])
    expect(campaigns.eq).toHaveBeenCalledWith('status', 'active')
    expect(campaigns.in).toHaveBeenCalledWith('id', ['camp-a', 'camp-paused'])
  })

  it('a campaign list that cannot be read is an error for that client, not "no active campaigns"', async () => {
    mockFrom
      .mockReturnValueOnce(chain('limit', { data: [{ id: 'p', campaign_id: 'camp-a', plan_data: {} }], error: null }) as never)
      .mockReturnValueOnce(chain('in', { data: null, error: { message: 'db down' } }) as never)
    await expect(buildAutoAuthorizeDeps(new Date(), {} as NodeJS.ProcessEnv).listNewestPlans(CLIENT)).rejects.toMatchObject({ message: 'db down' })
  })
})

describe('loadPlanState', () => {
  it('🔴 keeps a malformed send time as written; absent stays absent', async () => {
    mockFrom.mockReturnValueOnce(chain('maybeSingle', {
      data: {
        plan_data: {
          command_meta: { received_at: '2026-12-01T00:00:00.000Z' },
          review_meta: { revision: 'rev-1' },
          bundles: [
            { date: '2026-12-14', post: { publish_time: '18:00' } },
            { date: '2026-12-15', post: { publish_time: '8am' } },
            { date: '2026-12-16', post: { publish_time: 8 } },
            { date: '2026-12-17', post: {} },
          ],
        },
      },
      error: null,
    }) as never)
    const state = await loadPlanState('plan-1', CLIENT)
    expect(state?.publishTimes).toEqual({ '2026-12-14': '18:00', '2026-12-15': '8am', '2026-12-16': 'unreadable' })
  })
})
