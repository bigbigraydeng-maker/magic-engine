/**
 * Before a paused-draft card is issued or confirmed, make sure the account's
 * settings snapshot is recent. The budget-cap check reads "what is delivering"
 * from ad_entity_snapshots, which the daily job refreshes once a day. A campaign
 * the PM paused in Ads Manager an hour ago would otherwise still count as
 * delivering and block the replacement.
 *
 * Reads Meta only. Never writes Meta. A failed refresh is not fatal: the caller
 * keeps using the snapshots it already has, exactly as before.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { captureClientSnapshots } from './portfolio/snapshot-sync'

export const SNAPSHOT_REFRESH_AFTER_MS = 10 * 60_000

export type SnapshotRefreshOutcome = 'fresh' | 'refreshed' | 'failed'

export interface SnapshotRefreshDeps {
  /** Newest complete campaign-level capture for this account, in ms, or null when none / unreadable. */
  newestCampaignCapture(clientId: string, adAccountId: string): Promise<number | null>
  capture(clientId: string, adAccountId: string): Promise<boolean>
  now(): number
}

export async function refreshAccountSnapshotIfStale(
  clientId: string,
  adAccountId: string,
  deps: SnapshotRefreshDeps = defaultSnapshotRefreshDeps(),
): Promise<SnapshotRefreshOutcome> {
  try {
    const newest = await deps.newestCampaignCapture(clientId, adAccountId)
    if (newest !== null && deps.now() - newest < SNAPSHOT_REFRESH_AFTER_MS) return 'fresh'
    return (await deps.capture(clientId, adAccountId)) ? 'refreshed' : 'failed'
  } catch {
    return 'failed'
  }
}

export function defaultSnapshotRefreshDeps(): SnapshotRefreshDeps {
  return {
    newestCampaignCapture: readNewestCampaignCapture,
    capture: async (clientId, adAccountId) => {
      const result = await captureClientSnapshots(clientId, [adAccountId])
      return result.success
    },
    now: () => Date.now(),
  }
}

async function readNewestCampaignCapture(clientId: string, adAccountId: string): Promise<number | null> {
  const { data, error } = await supabaseAdmin
    .from('ad_snapshot_captures')
    .select('captured_at')
    .eq('client_id', clientId)
    .eq('ad_account_id', adAccountId)
    .eq('level', 'campaign')
    .eq('complete', true)
    .order('captured_at', { ascending: false })
    .limit(1)
  if (error) return null
  const at = (data ?? [])[0]?.captured_at
  if (typeof at !== 'string') return null
  const ms = Date.parse(at)
  return Number.isFinite(ms) ? ms : null
}
