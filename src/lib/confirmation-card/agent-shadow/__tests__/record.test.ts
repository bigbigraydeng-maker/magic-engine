import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { CLIENT_A } from '@/lib/kernel/__tests__/fixtures'
import type { ActionRun } from '@/lib/kernel/types'
import type { StoredCard } from '../../view'
import { recordAgentShadowComparison } from '../record'

const STORED: StoredCard = {
  subjectKey: 'social:week-plan:2026',
  fingerprint: 'a'.repeat(64),
  what: '同意这一周的社媒方案',
  account: 'Facebook',
  amount: '零',
  date: '本周',
  scope: '批不下发',
  issuedAt: '2026-01-01T00:00:00.000Z',
  hardChecks: [],
  lifetime: 'nz_day',
}

function run(triggeredBy: ActionRun['triggered_by']): ActionRun {
  return {
    id: '90000000-0000-4000-8000-000000000001',
    client_id: CLIENT_A,
    triggered_by: triggeredBy,
  } as ActionRun
}

describe('recordAgentShadowComparison', () => {
  it('skips non-agent cards', async () => {
    const upsert = vi.fn()
    const sb = { from: () => ({ upsert }) } as unknown as SupabaseClient
    const status = await recordAgentShadowComparison(sb, {
      run: run('human'),
      stored: STORED,
      grant: { email: 'boss@example.com', role: 'OPC' },
      resolution: 'confirm',
      decidedAt: new Date('2026-01-02T00:00:00.000Z'),
    })
    expect(status).toBe('skipped')
    expect(upsert).not.toHaveBeenCalled()
  })

  it('upserts agent social card decision', async () => {
    const upsert = vi.fn(async () => ({ error: null }))
    const sb = { from: () => ({ upsert }) } as unknown as SupabaseClient
    await recordAgentShadowComparison(sb, {
      run: run('agent'),
      stored: STORED,
      grant: { email: 'boss@example.com', role: 'OPC' },
      resolution: 'decline',
      decidedAt: new Date('2026-01-02T00:00:00.000Z'),
    })
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: CLIENT_A,
        agent_line: 'social',
        human_verdict: 'reject',
        matched: false,
        ai_suggestion: STORED.what,
      }),
      expect.any(Object),
    )
  })
})