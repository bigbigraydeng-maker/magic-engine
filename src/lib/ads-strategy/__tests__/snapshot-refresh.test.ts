import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('../portfolio/snapshot-sync', () => ({ captureClientSnapshots: vi.fn() }))

import {
  refreshAccountSnapshotIfStale,
  SNAPSHOT_REFRESH_AFTER_MS,
  type SnapshotRefreshDeps,
} from '../snapshot-refresh'

const NOW = Date.parse('2026-12-04T09:30:00Z')

function deps(newest: number | null, captured = true): SnapshotRefreshDeps & { capture: ReturnType<typeof vi.fn> } {
  return {
    newestCampaignCapture: vi.fn(async () => newest),
    capture: vi.fn(async () => captured),
    now: () => NOW,
  }
}

describe('refreshAccountSnapshotIfStale', () => {
  it('leaves a recent snapshot alone and reads nothing from Meta', async () => {
    const d = deps(NOW - 60_000)
    expect(await refreshAccountSnapshotIfStale('c', 'a', d)).toBe('fresh')
    expect(d.capture).not.toHaveBeenCalled()
  })

  it('re-reads the account when the newest snapshot is from the overnight run', async () => {
    const d = deps(NOW - 8 * 3_600_000)
    expect(await refreshAccountSnapshotIfStale('c', 'a', d)).toBe('refreshed')
    expect(d.capture).toHaveBeenCalledWith('c', 'a')
  })

  it('re-reads exactly at the age limit', async () => {
    const d = deps(NOW - SNAPSHOT_REFRESH_AFTER_MS)
    expect(await refreshAccountSnapshotIfStale('c', 'a', d)).toBe('refreshed')
  })

  it('re-reads when there is no snapshot at all', async () => {
    const d = deps(null)
    expect(await refreshAccountSnapshotIfStale('c', 'a', d)).toBe('refreshed')
  })

  it('reports a failed re-read without throwing, so the caller keeps the old snapshot', async () => {
    const d = deps(null, false)
    expect(await refreshAccountSnapshotIfStale('c', 'a', d)).toBe('failed')
    const thrown: SnapshotRefreshDeps = { ...deps(null), capture: async () => { throw new Error('meta down') } }
    expect(await refreshAccountSnapshotIfStale('c', 'a', thrown)).toBe('failed')
  })
})
