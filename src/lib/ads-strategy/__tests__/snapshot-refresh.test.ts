import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/meta/client-ad-accounts', () => ({ getClientAdAccountIds: vi.fn() }))
vi.mock('../portfolio/snapshot-sync', () => ({ captureClientSnapshots: vi.fn() }))

import { captureClientSnapshots } from '../portfolio/snapshot-sync'
import {
  defaultSnapshotRefreshDeps,
  refreshAccountSnapshotIfStale,
  SNAPSHOT_REFRESH_AFTER_MS,
  type SnapshotRefreshDeps,
} from '../snapshot-refresh'

const NOW = Date.parse('2026-12-04T09:30:00Z')
const HOUR = 3_600_000

function deps(
  attempts: Record<string, number | null>,
  over: Partial<SnapshotRefreshDeps> = {},
): SnapshotRefreshDeps & { capture: ReturnType<typeof vi.fn> } {
  return {
    accounts: vi.fn(async () => Object.keys(attempts)),
    newestAttempt: vi.fn(async (_c: string, id: string) => attempts[id] ?? null),
    capture: vi.fn(async () => true),
    now: () => NOW,
    ...over,
  } as SnapshotRefreshDeps & { capture: ReturnType<typeof vi.fn> }
}

describe('refreshAccountSnapshotIfStale', () => {
  it('leaves recent snapshots alone and reads nothing from Meta', async () => {
    const d = deps({ act_1: NOW - 60_000, act_2: NOW - 120_000 })
    expect(await refreshAccountSnapshotIfStale('c', 'act_1', d)).toBe('fresh')
    expect(d.capture).not.toHaveBeenCalled()
  })

  it('re-reads only the registered accounts whose last attempt is old', async () => {
    const d = deps({ act_1: NOW - 6 * HOUR, act_2: NOW - 60_000 })
    expect(await refreshAccountSnapshotIfStale('c', 'act_1', d)).toBe('refreshed')
    expect(d.capture).toHaveBeenCalledWith('c', ['act_1'])
  })

  it('re-reads a second account where a campaign was paused outside ME', async () => {
    const d = deps({ act_1: NOW - 60_000, act_2: NOW - 6 * HOUR })
    expect(await refreshAccountSnapshotIfStale('c', 'act_1', d)).toBe('refreshed')
    expect(d.capture).toHaveBeenCalledWith('c', ['act_2'])
  })

  it('re-reads exactly at the age limit, and when an account has never been captured', async () => {
    expect(await refreshAccountSnapshotIfStale('c', 'act_1', deps({ act_1: NOW - SNAPSHOT_REFRESH_AFTER_MS }))).toBe('refreshed')
    expect(await refreshAccountSnapshotIfStale('c', 'act_1', deps({ act_1: null }))).toBe('refreshed')
  })

  it('falls back to the draft account when the registered list is empty or unreadable', async () => {
    const empty = deps({}, { accounts: vi.fn(async () => []) })
    await refreshAccountSnapshotIfStale('c', 'act_9', empty)
    expect(empty.capture).toHaveBeenCalledWith('c', ['act_9'])
    const broken = deps({}, { accounts: vi.fn(async () => { throw new Error('db') }) })
    await refreshAccountSnapshotIfStale('c', 'act_9', broken)
    expect(broken.capture).toHaveBeenCalledWith('c', ['act_9'])
  })

  it('reports a failed re-read without throwing, so the caller keeps the old snapshots', async () => {
    expect(await refreshAccountSnapshotIfStale('c', 'a', deps({ a: null }, { capture: vi.fn(async () => false) }))).toBe('failed')
    expect(await refreshAccountSnapshotIfStale('c', 'a', deps({ a: null }, { capture: vi.fn(async () => { throw new Error('meta') }) }))).toBe('failed')
  })

  it('stops waiting after the time limit', async () => {
    const slow = deps({ a: null }, { capture: vi.fn(() => new Promise<boolean>(() => undefined)), timeoutMs: 20 })
    expect(await refreshAccountSnapshotIfStale('c', 'a', slow)).toBe('timed_out')
  })

  it('asks the capture for the campaign and ad set levels only, so the ad level used by auto-pause is untouched', async () => {
    vi.mocked(captureClientSnapshots).mockResolvedValueOnce({ client_id: 'c', success: true, accounts: [] })
    await defaultSnapshotRefreshDeps().capture('c', ['act_1'])
    expect(captureClientSnapshots).toHaveBeenCalledWith('c', ['act_1'], { levels: ['campaign', 'adset'] })
  })
})
