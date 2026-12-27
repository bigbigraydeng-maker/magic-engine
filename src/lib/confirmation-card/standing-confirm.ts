/**
 * Confirm a card under a client's standing rule, with no person clicking.
 *
 * PM 2026-12-10: building a PAUSED ad draft spends nothing, so it should not
 * wait for a click. Only cards whose subject is in STANDING_CONFIRM_SUBJECTS
 * can be confirmed by `confirmByStandingRule`. The caller decides whether the
 * client's standing rule is on; this file enforces which kind of card may be
 * confirmed that way, and the same hard checks, fingerprint and expiry a
 * person's click would face.
 *
 * PM 2026-12-10 23:58 NZDT「直接投」: a go-live card for a draft built through the
 * frame agent entry may be confirmed by `confirmGoLiveByReviewReceipt`, and only
 * when an independent review receipt for that exact draft content says PASS, is
 * fresh, and the client's frame and review rules are both still auto_approve.
 *
 * PM 2026-12-27「不需要我再点头确认，AI Agent 负责」: any other go-live card may be confirmed by the
 * AI operator through `confirmGoLiveByAgent`, one draft at a time, after `agentGoLiveBlock` clears it.
 * Every other card (budget, pause, creative) still needs a person.
 */

import type { KernelDeps } from '@/lib/kernel/deps'
import { KernelError } from '@/lib/kernel/errors'
import { approveRun } from '@/lib/kernel/human-approval'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import { PAUSED_DRAFT_SUBJECT_PREFIX } from '@/lib/ads-strategy/paused-draft-facts'
import { goLiveSubjectKey } from '@/lib/ads-go-live/draft'
import { agentGoLiveBlock, type FetchPage } from '@/lib/ads-go-live/agent-gate'
import { reviewedLaunchBlock } from '@/lib/ads-strategy/frame-launch/launch-gate'
import type { ActionRun } from '@/lib/kernel/types'
import { presentSettled } from './decide'
import { ConfirmationCardError } from './errors'
import { confirmBlockReason } from './facts'
import { isExpired, readStoredCard, type ConfirmationCardView } from './view'

/** Subject prefixes that may be confirmed by a standing rule. Paused-draft builds only. */
export const STANDING_CONFIRM_SUBJECTS: readonly string[] = [PAUSED_DRAFT_SUBJECT_PREFIX]

/** Shown as who confirmed. Not an email, so no person is credited with a click. */
export const STANDING_CONFIRMER = '客户框常设授权'

export function standingConfirmAllowed(subjectKey: string): boolean {
  return STANDING_CONFIRM_SUBJECTS.some((prefix) => subjectKey.startsWith(prefix))
}

interface StandingArgs {
  clientId: string
  runId: string
  expectedDecisionId: string
  fingerprint: string
  now?: Date
}

async function waitingCard(deps: KernelDeps, args: StandingArgs, now: Date) {
  const run = await deps.requireRun(args.runId)
  if (run.client_id !== args.clientId || run.action_key !== CONFIRMATION_ACTION_KEY) {
    throw new ConfirmationCardError('not_found', '找不到这张确认卡。')
  }
  const stored = readStoredCard(run.input)
  if (!stored) throw new ConfirmationCardError('invalid', '这张卡的内容读不出来，没有自动确认。')
  if (stored.fingerprint !== args.fingerprint) {
    throw new ConfirmationCardError('stale', '卡的内容已经变了，没有自动确认。')
  }
  if (run.status !== 'pending_approval') {
    throw new ConfirmationCardError('not_waiting', '这张卡已经有结果了，没有自动确认。')
  }
  if (isExpired(stored.issuedAt, now, stored.lifetime)) {
    throw new ConfirmationCardError('not_waiting', '这张卡已经过期，没有自动确认。')
  }
  const block = confirmBlockReason(stored.hardChecks)
  if (block) throw new ConfirmationCardError('hard_check', block)
  return { run, stored }
}

/** The one approval call. The approver is the code constant, never a request value. */
async function approveUnderStanding(
  deps: KernelDeps,
  run: ActionRun,
  expectedDecisionId: string,
  note: string,
  now: Date,
): Promise<ConfirmationCardView> {
  try {
    await approveRun(deps, run.id, STANDING_CONFIRMER, {
      expectedDecisionId,
      reason: `${STANDING_CONFIRMER}自动确认：${note}`,
    })
  } catch (error) {
    if (error instanceof KernelError) throw new ConfirmationCardError('stale', error.humanReason)
    throw error
  }
  return presentSettled(deps, run.id, { kind: 'unknown' }, now)
}

export async function confirmByStandingRule(
  deps: KernelDeps,
  args: StandingArgs & { ruleNote: string },
): Promise<ConfirmationCardView> {
  const now = args.now ?? deps.now()
  const { run, stored } = await waitingCard(deps, args, now)
  if (!standingConfirmAllowed(stored.subjectKey)) {
    throw new ConfirmationCardError('forbidden', '这类卡不能按常设授权自动确认，要人点。')
  }
  return approveUnderStanding(deps, run, args.expectedDecisionId, args.ruleNote, now)
}

/**
 * Confirm the go-live card of one frame-agent draft, on the strength of its PASS review receipt.
 * The receipt, frame and review rules are re-read here from the database, not taken from the caller.
 */
export async function confirmGoLiveByReviewReceipt(
  deps: KernelDeps,
  args: StandingArgs & { draftActionId: string; receiptId: string },
): Promise<ConfirmationCardView> {
  const now = args.now ?? deps.now()
  const { run, stored } = await waitingCard(deps, args, now)
  const subject = goLiveSubjectKey(args.draftActionId)
  if (!subject || stored.subjectKey !== subject) {
    throw new ConfirmationCardError('forbidden', '这张卡不是这条草稿的开投卡，没有自动确认。')
  }
  const block = await reviewedLaunchBlock(deps.supabase, {
    clientId: args.clientId,
    draftActionId: args.draftActionId,
    receiptId: args.receiptId,
    now,
  })
  if (block) throw new ConfirmationCardError('forbidden', block)
  const note = `框内起草的草稿，独立审核回执 ${args.receiptId} 全部通过（PM 2026-12-10「直接投」）`
  return approveUnderStanding(deps, run, args.expectedDecisionId, note, now)
}

/**
 * The AI operator confirms one go-live card. The client's rules and the draft are re-read here.
 * `note` says whose instruction and which creative sign-off this rests on; it is stored with the approval.
 */
export async function confirmGoLiveByAgent(
  deps: KernelDeps,
  args: StandingArgs & { draftActionId: string; note: string; fetchPage: FetchPage },
): Promise<ConfirmationCardView> {
  const now = args.now ?? deps.now()
  const note = args.note.trim()
  if (!note) throw new ConfirmationCardError('invalid', 'AI 开投要写明依据，没有开。')
  const { run, stored } = await waitingCard(deps, args, now)
  const subject = goLiveSubjectKey(args.draftActionId)
  if (!subject || stored.subjectKey !== subject) {
    throw new ConfirmationCardError('forbidden', '这张卡不是这条草稿的开投卡，没有自动确认。')
  }
  const block = await agentGoLiveBlock(deps.supabase, {
    clientId: args.clientId,
    draftId: args.draftActionId,
    now,
    fetchPage: args.fetchPage,
  })
  if (block) throw new ConfirmationCardError('forbidden', block)
  return approveUnderStanding(deps, run, args.expectedDecisionId, `AI 负责开投（PM 2026-12-27）。依据：${note}`, now)
}
