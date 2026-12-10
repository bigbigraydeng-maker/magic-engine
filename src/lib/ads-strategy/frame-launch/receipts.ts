/**
 * Machine-readable receipts for the frame auto-launch line, stored in flywheel_actions.
 * No new table: one action_type per receipt kind, payload carries a schema tag.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReviewCheck } from './review-checks'

export const REVIEW_RECEIPT_ACTION = 'ads.frame_review_receipt'
export const REVIEW_RECEIPT_SCHEMA = 'ads.frame_review_receipt.v1' as const
export const LAUNCH_RECEIPT_ACTION = 'ads.frame_launch_receipt'
export const READOUT_ACTION = 'ads.frame_launch_readout'
export const REVOKE_ACTION = 'ads.frame_launch_revoke'

/** A PASS receipt older than this cannot be used to launch. */
export const REVIEW_RECEIPT_TTL_MS = 24 * 60 * 60 * 1000

export interface ReviewReceipt {
  schema: typeof REVIEW_RECEIPT_SCHEMA
  verdict: 'PASS' | 'FAIL'
  draftActionId: string
  /** canonical hash of the draft that was reviewed; a changed draft voids the receipt */
  draftHash: string
  producer: string
  reviewer: string
  model: string | null
  checks: ReviewCheck[]
  reviewedAt: string
  dryRun: boolean
}

export async function insertReceipt(
  sb: SupabaseClient,
  clientId: string,
  actionType: string,
  payload: object,
): Promise<string | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .insert({ client_id: clientId, flywheel: 'ads', action_type: actionType, execution_mode: 'in_house', payload })
    .select('id')
    .maybeSingle()
  if (error) return null
  return (data as { id?: string } | null)?.id ?? null
}

function isReceipt(v: unknown): v is ReviewReceipt {
  const o = v as Partial<ReviewReceipt> | null
  return !!o && o.schema === REVIEW_RECEIPT_SCHEMA && (o.verdict === 'PASS' || o.verdict === 'FAIL') &&
    typeof o.draftActionId === 'string' && typeof o.draftHash === 'string' && Array.isArray(o.checks)
}

export type ReceiptRead = { ok: true; id: string; receipt: ReviewReceipt } | { ok: false; reason: string }

/** Load one review receipt by id, for this client. */
export async function loadReviewReceipt(sb: SupabaseClient, clientId: string, receiptId: string): Promise<ReceiptRead> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('id, payload')
    .eq('id', receiptId)
    .eq('client_id', clientId)
    .eq('action_type', REVIEW_RECEIPT_ACTION)
    .maybeSingle()
  if (error) return { ok: false, reason: '审核回执读不到。' }
  const payload = (data as { payload?: unknown } | null)?.payload
  if (!data || !isReceipt(payload)) return { ok: false, reason: '找不到这张审核回执。' }
  return { ok: true, id: (data as { id: string }).id, receipt: payload }
}

/**
 * Pure: may this receipt launch this draft now?
 * Must be PASS, not a dry run, for the same draft and the same draft content, and fresh.
 */
export function receiptLaunchBlock(
  receipt: ReviewReceipt,
  draftActionId: string,
  currentDraftHash: string,
  now: Date,
): string | null {
  if (receipt.verdict !== 'PASS') return '审核没通过，不开投。'
  if (receipt.dryRun) return '这是试跑回执，不能拿来开投。'
  if (receipt.draftActionId !== draftActionId) return '审核回执不是这条草稿的。'
  if (receipt.draftHash !== currentDraftHash) return '草稿在审核之后变过，回执作废。'
  if (receipt.checks.length === 0 || receipt.checks.some((c) => c.status !== 'pass')) return '审核回执里有没过的项。'
  const at = Date.parse(receipt.reviewedAt)
  if (!Number.isFinite(at) || now.getTime() - at > REVIEW_RECEIPT_TTL_MS || at > now.getTime()) {
    return '审核回执过期了，要重审。'
  }
  return null
}
