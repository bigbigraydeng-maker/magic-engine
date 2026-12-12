/**
 * Frame auto-launch: review a frame-agent PAUSED draft, and launch it only on a PASS receipt.
 *
 * PASS → go-live card (issued by the agent) → confirmed under the standing rule against the
 * receipt (confirmGoLiveByReviewReceipt) → the existing go-live execution (plan daily cap,
 * fresh snapshot, tracking hard checks, read-back all unchanged).
 * FAIL / unreadable / any refusal → no launch, one Telegram line.
 * dryRun → stops before the card; nothing on Meta changes, nothing spends.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { KernelDeps } from '@/lib/kernel/deps'
import type { SpendActivationAuthority } from '@/lib/ads/spend-activation'
import type { ExecutionOutcome } from '@/lib/ads-go-live'
import { issueGoLive, loadGoLive } from '@/lib/ads-go-live'
import type { GoLiveIds } from '@/lib/ads-go-live/draft'
import { assertLaunchAllowed } from '@/lib/ads-launch/plan-gate'
import { confirmBlockReason } from '@/lib/confirmation-card/facts'
import { confirmGoLiveByReviewReceipt, STANDING_CONFIRMER } from '@/lib/confirmation-card/standing-confirm'
import { ConfirmationCardError } from '@/lib/confirmation-card/errors'
import type { AdDraft } from '../ad-draft'
import { loadClientAdsFrame } from '../frame/client-frame'
import { loadFrameHold } from './hold'
import { lineBudgetBlock } from './line-budget'
import { blockedLine, dryRunLine, errorLine, heldLine, launchLine, type Notify } from './notify'
import { insertReceipt, LAUNCH_RECEIPT_ACTION } from './receipts'
import { REVIEWER_ROLE, reviewFrameDraft, type ReviewDeps } from './review'
import { loadReviewProfile } from './review-profile'

export const LAUNCH_RECEIPT_SCHEMA = 'ads.frame_launch_receipt.v1' as const

/** error = something threw after the review; the ad may or may not be live, so 撤 stays allowed. */
export type LaunchOutcome = 'live' | 'held' | 'error' | 'blocked_by_review' | 'not_reviewed' | 'would_launch' | 'blocked_precheck'

export interface FrameLaunchDeps {
  review: ReviewDeps
  notify: Notify
  execute: (args: {
    supabase: SupabaseClient
    clientId: string
    draftId: string
    authority: SpendActivationAuthority
    ids: GoLiveIds | null
  }) => Promise<ExecutionOutcome>
}

export interface FrameLaunchResult {
  outcome: LaunchOutcome
  reason: string
  reviewReceiptId: string | null
  launchReceiptId: string | null
  cardRunId: string | null
  notified: boolean
  draft: AdDraft | null
  currency: string
}

async function clientLabel(sb: SupabaseClient, clientId: string): Promise<string> {
  const { data } = await sb.from('clients').select('name').eq('id', clientId).maybeSingle()
  const name = (data as { name?: unknown } | null)?.name
  return typeof name === 'string' && name.trim() ? name.trim() : '客户'
}

async function readDraftPayload(sb: SupabaseClient, clientId: string, id: string): Promise<unknown> {
  const { data } = await sb.from('flywheel_actions').select('payload').eq('id', id).eq('client_id', clientId).maybeSingle()
  return (data as { payload?: unknown } | null)?.payload ?? null
}

/** Everything that must hold before a launch, except the receipt itself. Null = clear. */
async function preLaunchBlock(sb: SupabaseClient, clientId: string, draftActionId: string, now: Date): Promise<string | null> {
  const frame = await loadClientAdsFrame(sb, clientId, now)
  if (!frame.ok) return frame.reason
  if (!frame.value?.aiActsInside) return '客户框没有让 AI 自己做。'
  const profile = await loadReviewProfile(sb, clientId, now)
  if (!profile.ok) return profile.reason
  const hold = await loadFrameHold(sb, clientId, draftActionId)
  if (!hold.ok) return hold.reason
  const payload = await readDraftPayload(sb, clientId, draftActionId)
  const draft = (payload as { draft?: AdDraft } | null)?.draft
  if (!draft) return '草稿读不到。'
  const money = await lineBudgetBlock({ sb, clientId, draftActionId, draft, frame: frame.value, profile: profile.value, now })
  if (money) return money
  const loaded = await loadGoLive(sb, clientId, draftActionId, now)
  if (!loaded.ok) return loaded.error
  const hard = confirmBlockReason(loaded.facts.hardChecks)
  if (hard) return hard
  const bound = await assertLaunchAllowed(sb, clientId, payload, now)
  return bound.ok ? null : bound.reason
}

async function launchForReal(
  kernel: KernelDeps,
  args: { clientId: string; draftActionId: string; receiptId: string; now: Date },
  deps: FrameLaunchDeps,
): Promise<{ outcome: 'live' | 'held' | 'error' | 'blocked_precheck'; reason: string; cardRunId: string | null }> {
  const sb = kernel.supabase
  const block = await preLaunchBlock(sb, args.clientId, args.draftActionId, args.now)
  if (block) return { outcome: 'blocked_precheck', reason: block, cardRunId: null }
  const loaded = await loadGoLive(sb, args.clientId, args.draftActionId, args.now)
  if (!loaded.ok) return { outcome: 'blocked_precheck', reason: loaded.error, cardRunId: null }
  const issued = await issueGoLive({
    kernel,
    clientId: args.clientId,
    clicker: { kind: 'agent', email: null },
    facts: loaded.facts,
    now: args.now,
  })
  const card = issued.card
  try {
    await confirmGoLiveByReviewReceipt(kernel, {
      clientId: args.clientId,
      runId: card.runId,
      expectedDecisionId: card.expectedDecisionId,
      fingerprint: card.fingerprint,
      draftActionId: args.draftActionId,
      receiptId: args.receiptId,
      now: args.now,
    })
  } catch (error) {
    const reason = error instanceof ConfirmationCardError ? error.message : '开投卡没有确认上。'
    return { outcome: 'blocked_precheck', reason, cardRunId: card.runId }
  }
  const execution = await deps.execute({
    supabase: sb,
    clientId: args.clientId,
    draftId: args.draftActionId,
    ids: loaded.ids,
    authority: {
      actorUserId: REVIEWER_ROLE,
      actorEmail: STANDING_CONFIRMER,
      basis: 'frame_review_pass',
      cardRunId: card.runId,
      reviewReceiptId: args.receiptId,
    },
  })
  const s = execution.settle
  if (s.outcome === 'live') return { outcome: 'live', reason: `读回：${s.readback}`, cardRunId: card.runId }
  // Held but not confirmed paused: it may be spending. Treat as error so the PM is told and 撤 works.
  if (!s.paused) return { outcome: 'error', reason: `没开成，但没确认已停下，可能在花钱。${s.reason}读回：${s.readback}`, cardRunId: card.runId }
  return { outcome: 'held', reason: `${s.reason}读回：${s.readback}`, cardRunId: card.runId }
}

export async function runFrameLaunch(args: {
  kernel: KernelDeps
  clientId: string
  draftActionId: string
  dryRun: boolean
  now: Date
  deps: FrameLaunchDeps
}): Promise<FrameLaunchResult> {
  const sb = args.kernel.supabase
  const client = await clientLabel(sb, args.clientId)
  const profile = await loadReviewProfile(sb, args.clientId, args.now)
  const currency = profile.ok ? profile.value.currency : ''
  const review = await reviewFrameDraft({
    sb, clientId: args.clientId, draftActionId: args.draftActionId, deps: args.deps.review, now: args.now, dryRun: args.dryRun,
  })
  let outcome: LaunchOutcome
  let reason: string
  let cardRunId: string | null = null
  let line: string
  const draft = review.ok ? review.draft : null
  if (!review.ok) {
    outcome = 'not_reviewed'
    reason = review.reason
    line = blockedLine(client, null, [], reason)
  } else if (review.receipt.verdict === 'FAIL') {
    outcome = 'blocked_by_review'
    reason = review.receipt.checks.filter((c) => c.status !== 'pass').map((c) => c.detail).join('；')
    line = args.dryRun ? dryRunLine(client, draft, 'FAIL，不开投', reason) : blockedLine(client, draft, review.receipt.checks)
  } else if (args.dryRun) {
    const block = await preLaunchBlock(sb, args.clientId, args.draftActionId, args.now)
    outcome = block ? 'blocked_precheck' : 'would_launch'
    reason = block ?? '审核全部通过，开投前的检查也都通过；真跑会开投。'
    line = dryRunLine(client, draft, block ? 'PASS，但开投前检查拦下' : 'PASS，会开投', reason)
  } else if (!review.receiptId) {
    outcome = 'not_reviewed'
    reason = '审核回执没存住，不开投。'
    line = blockedLine(client, draft, [], reason)
  } else {
    try {
      const launched = await launchForReal(args.kernel, {
        clientId: args.clientId, draftActionId: args.draftActionId, receiptId: review.receiptId, now: args.now,
      }, args.deps)
      outcome = launched.outcome
      reason = launched.reason
      cardRunId = launched.cardRunId
      line = launched.outcome === 'live' && draft
        ? launchLine(client, draft, currency, args.draftActionId)
        : launched.outcome === 'error'
          ? errorLine(client, review.draft, args.draftActionId)
          : heldLine(client, review.draft, reason)
    } catch (error) {
      outcome = 'error'
      reason = `开投途中出错，可能已经在投：${error instanceof Error ? error.message.slice(0, 160) : '原因没读到'}`
      line = errorLine(client, review.draft, args.draftActionId)
    }
  }
  const notified = await args.deps.notify(line).catch(() => false)
  const launchReceiptId = await insertReceipt(sb, args.clientId, LAUNCH_RECEIPT_ACTION, {
    schema: LAUNCH_RECEIPT_SCHEMA,
    draftActionId: args.draftActionId,
    reviewReceiptId: review.ok ? review.receiptId : null,
    outcome,
    reason,
    dryRun: args.dryRun,
    cardRunId,
    notified,
    notice: line,
    at: args.now.toISOString(),
  })
  return { outcome, reason, reviewReceiptId: review.ok ? review.receiptId : null, launchReceiptId, cardRunId, notified, draft, currency }
}
