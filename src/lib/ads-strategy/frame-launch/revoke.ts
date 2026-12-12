/**
 * 撤 = pause one ad that this line launched. Pausing only lowers spend.
 * Only drafts with a 'live' launch receipt from this line can be revoked here; anything else is refused.
 * Writes go through old ME's own publisher (pausePublished), never a Meta MCP tool.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { ADS_CREATE_ACTION } from '../draft-and-gate'
import { SPENDING_OUTCOMES } from './line-budget'
import { insertReceipt, LAUNCH_RECEIPT_ACTION, REVOKE_ACTION } from './receipts'

export interface RevokeDeps {
  token: (clientId: string) => Promise<string | null>
  pause: (ids: { campaignId: string; adSetId: string; adIds: string[] }, token: string) => Promise<{ ok: boolean; failed: string[] }>
  readStatus: (id: string, token: string) => Promise<string | null>
}

export type RevokeResult =
  | { ok: true; readback: string; receiptId: string | null; draftActionId: string; campaignName: string }
  | { ok: false; status: 404 | 409 | 424 | 502; reason: string }

const LATEST_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * 「撤」 with no id = the most recent ad this line put live in the last 7 days that is still active.
 * Null when there is none.
 */
export async function latestLiveLaunch(sb: SupabaseClient, clientId: string, now: Date): Promise<string | null> {
  const since = new Date(now.getTime() - LATEST_WINDOW_MS).toISOString()
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload, created_at')
    .eq('client_id', clientId)
    .eq('action_type', LAUNCH_RECEIPT_ACTION)
    .in('payload->>outcome', [...SPENDING_OUTCOMES])
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(20)
  if (error || !Array.isArray(data)) return null
  for (const row of data as { payload?: { draftActionId?: unknown } }[]) {
    const id = row.payload?.draftActionId
    if (typeof id !== 'string') continue
    const ids = await loadIds(sb, clientId, id)
    if (ids && (ids.status === 'active' || ids.status === 'activating')) return id
  }
  return null
}

async function launchedHere(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<boolean> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('id')
    .eq('client_id', clientId)
    .eq('action_type', LAUNCH_RECEIPT_ACTION)
    .eq('payload->>draftActionId', draftActionId)
    .in('payload->>outcome', [...SPENDING_OUTCOMES])
    .limit(1)
  return !error && Array.isArray(data) && data.length === 1
}

interface Ids { campaignId: string; adSetId: string; adIds: string[]; status: string; name: string; payload: Record<string, unknown> }

async function loadIds(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<Ids | null> {
  const { data } = await sb
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftActionId)
    .eq('client_id', clientId)
    .eq('action_type', ADS_CREATE_ACTION)
    .maybeSingle()
  const p = (data as { payload?: Record<string, unknown> } | null)?.payload
  if (!p) return null
  const adIds = Array.isArray(p.adIds) ? p.adIds.filter((x): x is string => typeof x === 'string') : []
  if (typeof p.campaignId !== 'string' || typeof p.adSetId !== 'string' || adIds.length === 0) return null
  const draft = p.draft as { campaignName?: unknown } | undefined
  const name = typeof draft?.campaignName === 'string' ? draft.campaignName : ''
  return { campaignId: p.campaignId, adSetId: p.adSetId, adIds, status: String(p.status ?? ''), name, payload: p }
}

export async function revokeFrameLaunch(args: {
  sb: SupabaseClient
  clientId: string
  draftActionId: string
  requestedBy: string
  now: Date
  deps: RevokeDeps
}): Promise<RevokeResult> {
  if (!(await launchedHere(args.sb, args.clientId, args.draftActionId))) {
    return { ok: false, status: 404, reason: '这条不是框内自动开投的广告，这里不能撤。' }
  }
  const ids = await loadIds(args.sb, args.clientId, args.draftActionId)
  if (!ids) return { ok: false, status: 404, reason: '读不到这条广告的编号。' }
  const token = await args.deps.token(args.clientId)
  if (!token) return { ok: false, status: 424, reason: '拿不到这个客户的广告授权，没撤成。' }
  const paused = await args.deps.pause({ campaignId: ids.campaignId, adSetId: ids.adSetId, adIds: ids.adIds }, token)
  const campaign = await args.deps.readStatus(ids.campaignId, token).catch(() => null)
  const readback = `广告系列现在：${campaign ?? '读不到'}`
  if ((ids.status === 'active' || ids.status === 'activating') && campaign === 'PAUSED') {
    await args.sb
      .from('flywheel_actions')
      .update({ payload: { ...ids.payload, status: 'paused', revokedAt: args.now.toISOString(), revokedBy: args.requestedBy } })
      .eq('id', args.draftActionId)
      .eq('client_id', args.clientId)
      .eq('payload->>status', ids.status)
  }
  const receiptId = await insertReceipt(args.sb, args.clientId, REVOKE_ACTION, {
    schema: 'ads.frame_launch_revoke.v1',
    draftActionId: args.draftActionId,
    requestedBy: args.requestedBy,
    pauseOk: paused.ok,
    failed: paused.failed,
    readback,
    at: args.now.toISOString(),
  })
  if (!paused.ok || campaign !== 'PAUSED') return { ok: false, status: 502, reason: `没撤干净：${readback}` }
  return { ok: true, readback, receiptId, draftActionId: args.draftActionId, campaignName: ids.name }
}
