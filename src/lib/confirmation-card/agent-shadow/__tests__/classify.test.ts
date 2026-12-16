import { describe, expect, it } from 'vitest'
import {
  agentLineForCard,
  humanVerdictFromResolution,
  shadowMatched,
  weekPackHumanVerdictOverride,
} from '../classify'
import type { WeekPackManifest } from '@/lib/social/week-pack/types'

const WO_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WO_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

function manifest(reels: WeekPackManifest['reels']['items']): WeekPackManifest {
  return {
    client_id: 'c',
    week_start: '2026-11-09',
    week_end: '2026-11-15',
    assembled_at: '2026-11-06T00:00:00.000Z',
    story: { read_state: 'ok', pack_id: null, title: null, state: null, content_hash: null, items: [] },
    posts: { connected: false, label: '尚未接入' },
    reels: { read_state: 'ok', truncated: false, items: reels },
  }
}

describe('agentLineForCard', () => {
  it('only agent-issued cards on social or ads lines', () => {
    expect(agentLineForCard({ triggered_by: 'human' }, { subjectKey: 'social:week-pack:x' })).toBeNull()
    expect(agentLineForCard({ triggered_by: 'agent' }, { subjectKey: 'social:week-plan:x' })).toBe('social')
    expect(agentLineForCard({ triggered_by: 'agent' }, { subjectKey: 'meta-paused-draft:abc' })).toBe('ads')
  })
})

describe('shadowMatched', () => {
  it('matches only when both sides approve', () => {
    expect(shadowMatched('approve', 'approve')).toBe(true)
    expect(shadowMatched('approve', 'modify')).toBe(false)
    expect(shadowMatched('approve', 'reject')).toBe(false)
  })
})

describe('weekPackHumanVerdictOverride', () => {
  const reelA = {
    work_order_id: WO_A,
    title: 'a',
    fingerprint: null,
    scheduled_at_iso: '2026-11-10',
    video_state: 'DRAFT' as const,
    date_state: 'in_week' as const,
  }
  const reelB = { ...reelA, work_order_id: WO_B, title: 'b' }

  it('partial reel ticks are modify in scheduled mode', () => {
    const m = manifest([reelA, reelB])
    expect(
      weekPackHumanVerdictOverride(
        m,
        'confirm',
        [{ work_order_id: WO_A, fingerprint: 'f', publish_on: '2026-11-10' }],
        true,
      ),
    ).toBe('modify')
    expect(
      weekPackHumanVerdictOverride(
        m,
        'confirm',
        [
          { work_order_id: WO_A, fingerprint: 'f', publish_on: '2026-11-10' },
          { work_order_id: WO_B, fingerprint: 'f', publish_on: '2026-11-11' },
        ],
        true,
      ),
    ).toBe('approve')
  })

  it('decline is always reject', () => {
    expect(weekPackHumanVerdictOverride(manifest([reelA]), 'decline', [], true)).toBe('reject')
  })
})

describe('humanVerdictFromResolution', () => {
  it('maps buttons unless overridden', () => {
    expect(humanVerdictFromResolution('confirm')).toBe('approve')
    expect(humanVerdictFromResolution('decline')).toBe('reject')
    expect(humanVerdictFromResolution('confirm', 'modify')).toBe('modify')
  })
})