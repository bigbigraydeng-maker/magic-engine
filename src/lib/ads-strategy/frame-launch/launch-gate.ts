/**
 * May this frame-agent draft launch on the strength of this review receipt, right now?
 * Everything is re-read from the database; nothing is taken from the caller but ids.
 * Returns null when allowed, otherwise the reason in plain words.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { canonicalHashOfInput } from '@/lib/kernel/canonical-hash'
import { ADS_CREATE_ACTION } from '../draft-and-gate'
import { loadClientAdsFrame } from '../frame/client-frame'
import { loadFrameHold } from './hold'
import { loadReviewReceipt, receiptLaunchBlock } from './receipts'
import { loadReviewProfile } from './review-profile'

async function currentDraftHash(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<string | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftActionId)
    .eq('client_id', clientId)
    .eq('action_type', ADS_CREATE_ACTION)
    .maybeSingle()
  if (error || !data) return null
  const p = (data as { payload?: { status?: unknown; draft?: unknown } }).payload
  if (!p || p.status !== 'awaiting_approval' || !p.draft || typeof p.draft !== 'object') return null
  return canonicalHashOfInput(p.draft)
}

export async function reviewedLaunchBlock(
  sb: SupabaseClient,
  args: { clientId: string; draftActionId: string; receiptId: string; now: Date },
): Promise<string | null> {
  const frame = await loadClientAdsFrame(sb, args.clientId, args.now)
  if (!frame.ok) return frame.reason
  if (!frame.value?.aiActsInside) return '客户框没有让 AI 自己做，开投要人点。'
  const profile = await loadReviewProfile(sb, args.clientId, args.now)
  if (!profile.ok) return profile.reason
  const hold = await loadFrameHold(sb, args.clientId, args.draftActionId)
  if (!hold.ok) return hold.reason
  const receipt = await loadReviewReceipt(sb, args.clientId, args.receiptId)
  if (!receipt.ok) return receipt.reason
  const hash = await currentDraftHash(sb, args.clientId, args.draftActionId)
  if (!hash) return '草稿现在不在「等开投」状态，或读不到。'
  if (receipt.receipt.producer !== hold.producer) return '审核回执记的起草者和底稿对不上。'
  return receiptLaunchBlock(receipt.receipt, args.draftActionId, hash, args.now)
}
