/**
 * Confirm a card under a client's standing rule, with no person clicking.
 *
 * PM 2026-12-10: building a PAUSED ad draft spends nothing, so it should not
 * wait for a click. Only cards whose subject is in STANDING_CONFIRM_SUBJECTS
 * can be confirmed here. Go-live, budget, pause, creative and every other card
 * keep needing a person: their subjects are not on the list, so this refuses.
 * The caller decides whether the client's standing rule is on; this file only
 * enforces which kind of card may be confirmed that way, and the same hard
 * checks, fingerprint and expiry a person's click would face.
 */

import type { KernelDeps } from '@/lib/kernel/deps'
import { KernelError } from '@/lib/kernel/errors'
import { approveRun } from '@/lib/kernel/human-approval'
import { CONFIRMATION_ACTION_KEY } from '@/lib/kernel/registry-confirmation'
import { PAUSED_DRAFT_SUBJECT_PREFIX } from '@/lib/ads-strategy/paused-draft-facts'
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

export async function confirmByStandingRule(
  deps: KernelDeps,
  args: {
    clientId: string
    runId: string
    expectedDecisionId: string
    fingerprint: string
    ruleNote: string
    now?: Date
  },
): Promise<ConfirmationCardView> {
  const now = args.now ?? deps.now()
  const run = await deps.requireRun(args.runId)
  if (run.client_id !== args.clientId || run.action_key !== CONFIRMATION_ACTION_KEY) {
    throw new ConfirmationCardError('not_found', '找不到这张确认卡。')
  }
  const stored = readStoredCard(run.input)
  if (!stored) throw new ConfirmationCardError('invalid', '这张卡的内容读不出来，没有自动确认。')
  if (!standingConfirmAllowed(stored.subjectKey)) {
    throw new ConfirmationCardError('forbidden', '这类卡不能按常设授权自动确认，要人点。')
  }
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
  try {
    await approveRun(deps, run.id, STANDING_CONFIRMER, {
      expectedDecisionId: args.expectedDecisionId,
      reason: `${STANDING_CONFIRMER}自动确认：${args.ruleNote}`,
    })
  } catch (error) {
    if (error instanceof KernelError) throw new ConfirmationCardError('stale', error.humanReason)
    throw error
  }
  return presentSettled(deps, run.id, { kind: 'unknown' }, now)
}
