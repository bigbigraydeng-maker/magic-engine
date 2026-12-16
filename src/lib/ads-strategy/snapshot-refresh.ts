/**
 * Before a paused-draft card is issued or confirmed, make sure the settings
 * snapshot of every account the budget-cap check reads is recent. The check
 * counts "delivering" budget from ad_entity_snapshots, which the scheduled job
 * refreshes every 6 hours. A campaign the PM paused in Ads Manager an hour ago
 * would otherwise still count as delivering and block its replacement.
 *
 * Reads Meta only, never writes it. Only the campaign and ad set levels are
 * re-read: the ad level feeds other checks (auto-pause) and must not be
 * replaced by a quick partial read. A failed or slow re-read is not fatal; the
 * caller keeps using the snapshots it already has, exactly as before.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { getClientAdAccountIds } from '@/lib/meta/client-ad-accounts'
import { captureClientSnapshots } from './portfolio/snapshot-sync'
import type { SnapshotLevel } from './portfolio/snapshot'

/** Any attempt (finished or not) younger than this counts as recent, so a failing account is not re-read on every click. */
export const SNAPSHOT_REFRESH_AFTER_MS = 10 * 60_000
/** Longest a click waits for the re-read before going on with the snapshots it has. */
export const SNAPSHOT_REFRESH_TIMEOUT_MS = 8_000
export const SNAPSHOT_REFRESH_LEVELS: readonly SnapshotLevel[] = ['campaign', 'adset']

export type SnapshotRefreshOutcome = 'fresh' | 'refreshed' | 'failed' | 'timed_out'

export interface SnapshotRefreshDeps {
  /** Registered accounts the cap check reads. Empty or unreadable falls back to the draft's account. */
  accounts(clientId: string): Promise<string[]>
  /** Newest campaign-level capture attempt for this account, finished or not, in ms; null when none or unreadable. */
  newestAttempt(clientId: string, adAccountId: string): Promise<number | null>
  capture(clientId: string, adAccountIds: string[]): Promise<boolean>
  now(): number
  timeoutMs?: number
}

export async function refreshAccountSnapshotIfStale(
  clientId: string,
  adAccountId: string,
  deps: SnapshotRefreshDeps = defaultSnapshotRefreshDeps(),
): Promise<SnapshotRefreshOutcome> {
  try {
    const stale = await staleAccounts(clientId, adAccountId, deps)
    if (stale.length === 0) return 'fresh'
    return await withTimeout(
      deps.capture(clientId, stale).then((ok) => (ok ? 'refreshed' : 'failed') as SnapshotRefreshOutcome),
      deps.timeoutMs ?? SNAPSHOT_REFRESH_TIMEOUT_MS,
    )
  } catch {
    return 'failed'
  }
}

async function staleAccounts(clientId: string, adAccountId: string, deps: SnapshotRefreshDeps): Promise<string[]> {
  const registered = await deps.accounts(clientId).catch(() => [] as string[])
  const ids = Array.from(new Set(registered.length > 0 ? registered : [adAccountId]))
  const now = deps.now()
  const stale: string[] = []
  for (const id of ids) {
    const newest = await deps.newestAttempt(clientId, id)
    if (newest === null || now - newest >= SNAPSHOT_REFRESH_AFTER_MS) stale.push(id)
  }
  return stale
}

function withTimeout(work: Promise<SnapshotRefreshOutcome>, ms: number): Promise<SnapshotRefreshOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<SnapshotRefreshOutcome>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), ms)
  })
  return Promise.race([work.catch(() => 'failed' as const), timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

export function defaultSnapshotRefreshDeps(): SnapshotRefreshDeps {
  return {
    accounts: getClientAdAccountIds,
    newestAttempt: readNewestAttempt,
    capture: async (clientId, adAccountIds) => {
      const result = await captureClientSnapshots(clientId, adAccountIds, { levels: SNAPSHOT_REFRESH_LEVELS })
      return result.success
    },
    now: () => Date.now(),
  }
}

async function readNewestAttempt(clientId: string, adAccountId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin
    .from('ad_snapshot_captures')
    .select('captured_at')
    .eq('client_id', clientId)
    .eq('ad_account_id', adAccountId)
    .eq('level', 'campaign')
    .order('captured_at', { ascending: false })
    .limit(1)
  if (error) return null
  const at = (data ?? [])[0]?.captured_at
  if (typeof at !== 'string') return null
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? ms : null
}
