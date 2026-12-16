import type { ActionRun } from '@/lib/kernel/types'
import type { StoredCard } from '../view'
import type { CardResolution } from '../decide'
import type { AgentConfirmationLine, HumanVerdict } from './types'
import type { ReelListApproval } from '@/lib/social/week-pack/types'
import type { WeekPackManifest } from '@/lib/social/week-pack/types'

export const AI_SUGGESTED_VERDICT = 'approve' as const

/** Agent-issued P0 cards on the ads or social agent lines only. */
export function agentLineForCard(run: Pick<ActionRun, 'triggered_by'>, stored: Pick<StoredCard, 'subjectKey'>): AgentConfirmationLine | null {
  if (run.triggered_by !== 'agent') return null
  if (stored.subjectKey.startsWith('social:')) return 'social'
  return 'ads'
}

export function humanVerdictFromResolution(resolution: CardResolution, override?: HumanVerdict): HumanVerdict {
  if (override) return override
  return resolution === 'confirm' ? 'approve' : 'reject'
}

export function shadowMatched(aiSuggested: typeof AI_SUGGESTED_VERDICT, human: HumanVerdict): boolean {
  return aiSuggested === 'approve' && human === 'approve'
}

/**
 * Scheduled week card: confirming without ticking every in-week draft reel counts as modify.
 */
export function weekPackHumanVerdictOverride(
  manifest: WeekPackManifest,
  resolution: 'confirm' | 'decline',
  reelApprovals: readonly ReelListApproval[],
  reelScheduled: boolean,
): HumanVerdict {
  if (resolution === 'decline') return 'reject'
  if (!reelScheduled) return 'approve'
  const listed = manifest.reels.items.filter((r) => r.date_state === 'in_week' && r.video_state === 'DRAFT')
  if (listed.length === 0) return 'approve'
  const approved = new Set(reelApprovals.map((a) => a.work_order_id))
  const allApproved = listed.every((r) => approved.has(r.work_order_id))
  if (!allApproved) return 'modify'
  return 'approve'
}