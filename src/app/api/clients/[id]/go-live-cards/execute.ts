/**
 * The only go-live path that may write an ad from paused to live.
 * Call it only after the confirmation card is confirmed. Tests mock the network.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { SpendActivationAuthority } from '@/lib/ads/spend-activation'
import type { ExecutionOutcome, SettleResult } from '@/lib/ads-go-live'
import { settleGoLive, type ActivateAttempt, type LayerRead } from '@/lib/ads-go-live'
import { reusedSpendGate, type GoLiveIds } from '@/lib/ads-go-live/draft'
import { existingAdSetCountsAsLive } from '@/lib/ads-go-live/existing-ad-set-live'
import { goLiveSpendReason } from '@/lib/ads-go-live/spend-recheck'
import { readReusedAdSetSpend } from './recheck-existing-spend'
import type { SpendRead } from '@/lib/meta/existing-adset-spend'
import { assertLaunchAllowed } from '@/lib/ads-launch/plan-gate'
import { approveDraft } from '@/lib/ads-strategy/draft-and-gate'
import { activatePublished, pausePublished } from '@/lib/meta/ad-publisher'
import { fetchCampaignStatus, fetchEffectiveStatus } from '@/lib/meta/readback'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'

function held(reason: string): ExecutionOutcome {
  return {
    settle: { outcome: 'held', readback: '没有读取广告状态', reason, paused: false },
    note: null,
  }
}

function fromWrite(result: { ok: true } | { ok: false; error: string; holding?: boolean }): ActivateAttempt {
  if (result.ok) return { ok: true, retryable: true, holding: false }
  return {
    ok: false,
    error: result.error,
    retryable: result.error.startsWith('开 '),
    holding: result.holding === true,
  }
}

async function ownsGoLive(
  sb: SupabaseClient,
  clientId: string,
  draftId: string,
  cardRunId: string,
): Promise<boolean> {
  const current = await readPayload(sb, clientId, draftId)
  if (!current) return false
  const status = typeof current.status === 'string' ? current.status : ''
  if (status !== 'activating' && status !== 'active') return false
  return activationRunId(current) === cardRunId
}

type LiveTarget = { name: string; id: string; existingAdSet?: boolean }

function targets(ids: GoLiveIds): LiveTarget[] {
  const ads = ids.adIds.map((id, index) => ({
    name: ids.adIds.length === 1 ? '广告' : `第${index + 1}条广告`,
    id,
  }))
  // A reused campaign stays out of this read. A reused ad set stays switched as it was,
  // but its effective status still decides whether the new ad is actually live.
  const adSet: LiveTarget[] = [{
    name: '广告组',
    id: ids.adSetId,
    ...(ids.reusedAdSet ? { existingAdSet: true } : {}),
  }]
  const campaign = ids.reusedCampaign || ids.reusedAdSet ? [] : [{ name: '广告系列', id: ids.campaignId }]
  return [...ads, ...adSet, ...campaign]
}

function skipIds(ids: GoLiveIds): string[] {
  const skip: string[] = []
  if (ids.reusedCampaign || ids.reusedAdSet) skip.push(ids.campaignId)
  if (ids.reusedAdSet) skip.push(ids.adSetId)
  return skip
}

async function layerStatus(target: LiveTarget, token: string): Promise<string | null> {
  if (!target.existingAdSet) return fetchCampaignStatus(target.id, token)
  const actual = await fetchEffectiveStatus(target.id, token)
  return existingAdSetCountsAsLive(actual) ? 'ACTIVE' : actual
}

async function readLayers(ids: GoLiveIds, token: string): Promise<LayerRead[] | null> {
  try {
    return await Promise.all(targets(ids).map(async (target) => ({
      name: target.name,
      status: await layerStatus(target, token),
    })))
  } catch {
    return null
  }
}

function missed(settled: SettleResult): string {
  return settled.outcome === 'live'
    ? '开投观察的开始时间没写上。'
    : '账本没写上，请到广告审批页核对这条草稿。'
}

function activationRunId(payload: Record<string, unknown>): string | null {
  const activation = payload.activation
  if (!activation || typeof activation !== 'object' || Array.isArray(activation)) return null
  const id = (activation as { card_run_id?: unknown }).card_run_id
  return typeof id === 'string' && id.length > 0 ? id : null
}

/**
 * An activate-only retry skips approveDraft, so a failed receipt would stay meta_failed.
 * writeMark applies this only while this card run still owns the row.
 */
function executedActivation(current: Record<string, unknown>): Record<string, unknown> {
  const activation = current.activation
  if (!activation || typeof activation !== 'object' || Array.isArray(activation)) return current
  const row = activation as Record<string, unknown>
  if (row.status === 'executed' && row.error === undefined) return current
  const next: Record<string, unknown> = { ...row, status: 'executed' }
  delete next.error
  return { ...current, activation: next }
}

function nextPayload(current: Record<string, unknown>, settled: SettleResult, at: string): Record<string, unknown> | null {
  if (settled.outcome === 'live') {
    const source = settled.attempts === 2 ? executedActivation(current) : current
    const rest = { ...source }
    delete rest.error
    delete rest.goLiveHeld
    return { ...rest, status: 'active', goLiveStartedAt: at }
  }
  if (!settled.paused && current.status !== 'awaiting_approval') return null
  return { ...current, status: 'awaiting_approval', error: settled.reason, goLiveHeld: settled.reason }
}

async function readPayload(sb: SupabaseClient, clientId: string, draftId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error || !data || typeof data !== 'object') return null
  const payload = (data as { payload?: unknown }).payload
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  return { ...(payload as Record<string, unknown>) }
}

async function writeMark(
  sb: SupabaseClient,
  clientId: string,
  draftId: string,
  settled: SettleResult,
  at: string,
  cardRunId: string,
): Promise<string | null> {
  const current = await readPayload(sb, clientId, draftId)
  const status = typeof current?.status === 'string' ? current.status : ''
  if (!current || !status || activationRunId(current) !== cardRunId) return missed(settled)
  const next = nextPayload(current, settled, at)
  if (!next) return null
  const updated = await sb
    .from('flywheel_actions')
    .update({ payload: next })
    .eq('id', draftId)
    .eq('client_id', clientId)
    .eq('payload->>status', status)
    .eq('payload->activation->>card_run_id', cardRunId)
    .select('id')
  const rows = Array.isArray(updated.data) ? updated.data.length : 0
  if (updated.error || rows !== 1) return missed(settled)
  return null
}

async function runSettle(
  args: { supabase: SupabaseClient; clientId: string; draftId: string; authority: SpendActivationAuthority; ids: GoLiveIds },
  token: string,
): Promise<SettleResult> {
  const ids = { campaignId: args.ids.campaignId, adSetId: args.ids.adSetId, adIds: [...args.ids.adIds] }
  const stillOwns = () => ownsGoLive(args.supabase, args.clientId, args.draftId, args.authority.cardRunId ?? '')
  const ports = {
    claimAndActivate: async () => fromWrite(await approveDraft(
      args.draftId, args.supabase, token, args.authority, 'go-live-card',
    )),
    activateOnly: async () => fromWrite(await activatePublished(
      ids,
      token,
      skipIds(args.ids).length > 0 ? { skipIds: skipIds(args.ids) } : undefined,
    )),
    readBack: () => readLayers(args.ids, token),
    stillOwns,
    keepPaused: () => pausePublished(
      {
        ...ids,
        ...(args.ids.reusedCampaign ? { reusedCampaign: true } : {}),
        ...(args.ids.reusedAdSet ? { reusedAdSet: true } : {}),
      },
      token,
    ),
  }
  try {
    return await settleGoLive(ports)
  } catch {
    let paused = false
    try {
      if (await stillOwns()) {
        await ports.keepPaused()
        paused = true
      }
    } catch { /* still held */ }
    return {
      outcome: 'held',
      readback: '读回失败，不知道是不是在投',
      reason: '开投没有完成，系列尽量保持暂停。',
      paused,
    }
  }
}

/** A reused campaign is left as it is. If it is paused, nothing spends, so this is not a launch. */
async function reusedCampaignPaused(ids: GoLiveIds, token: string): Promise<ExecutionOutcome | null> {
  if (!ids.reusedCampaign) return null
  let status: string | null = null
  try {
    status = await fetchCampaignStatus(ids.campaignId, token)
  } catch {
    status = null
  }
  if (status === 'ACTIVE') return null
  if (status === 'PAUSED') {
    return {
      settle: {
        outcome: 'held',
        readback: '系列暂停，不会花钱',
        reason: '系列暂停，不会花钱。',
        paused: false,
      },
      note: null,
    }
  }
  return held('读不到原系列是不是开着，没有开。')
}

async function reusedSpendDrift(
  args: { supabase: SupabaseClient; clientId: string; draftId: string; readSpend?: (adSetId: string) => Promise<SpendRead> },
  ids: GoLiveIds,
  token: string,
): Promise<string | null> {
  if (!ids.reusedAdSet) return null
  const payload = await readPayload(args.supabase, args.clientId, args.draftId)
  const gate = payload ? reusedSpendGate(payload) : null
  if (!gate) return '读不到这份草稿挂的广告组，没有开。'
  const fresh = args.readSpend
    ? await args.readSpend(gate.adSetId)
    : await readReusedAdSetSpend(args.supabase, args.clientId, gate.adSetId, token)
  return goLiveSpendReason(gate.spend, fresh)
}

function allowed(authority: SpendActivationAuthority): boolean {
  if (authority.actorEmail.trim().length === 0 || !authority.cardRunId) return false
  if (authority.basis === 'go_live_card' || authority.basis === 'agent_go_live') return true
  return authority.basis === 'frame_review_pass' && !!authority.reviewReceiptId
}

export async function executeConfirmedGoLive(args: {
  supabase: SupabaseClient
  clientId: string
  draftId: string
  authority: SpendActivationAuthority
  ids: GoLiveIds | null
  now?: Date
  readSpend?: (adSetId: string) => Promise<SpendRead>
}): Promise<ExecutionOutcome> {
  const ids = args.ids
  if (!ids) return held('没记下广告编号，没有开，系列保持暂停。')
  if (!allowed(args.authority)) return held('这次确认对不上，没有开，系列保持暂停。')
  const bound = await assertLaunchAllowed(
    args.supabase,
    args.clientId,
    await readPayload(args.supabase, args.clientId, args.draftId),
    args.now ?? new Date(),
  )
  if (!bound.ok) return held(bound.reason)
  const token = await getMetaTokenForClient(args.clientId)
  if (!token) return held('拿不到这个客户的广告授权，没有开，系列保持暂停。')
  const blocked = await reusedCampaignPaused(ids, token)
  const drift = blocked ? null : await reusedSpendDrift(args, ids, token)
  const stop = blocked ?? (drift ? held(drift) : null)
  if (stop) {
    const note = await writeMark(
      args.supabase,
      args.clientId,
      args.draftId,
      stop.settle,
      (args.now ?? new Date()).toISOString(),
      args.authority.cardRunId ?? '',
    )
    return { settle: stop.settle, note }
  }
  const settled = await runSettle({ ...args, ids }, token)
  const note = await writeMark(
    args.supabase,
    args.clientId,
    args.draftId,
    settled,
    (args.now ?? new Date()).toISOString(),
    args.authority.cardRunId ?? '',
  )
  return { settle: settled, note }
}
