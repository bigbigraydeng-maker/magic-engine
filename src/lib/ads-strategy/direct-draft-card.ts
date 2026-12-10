/**
 * The direct paused-ad route asks for the existing paused-draft card.
 * When the client's frame lets AI act inside it, that card is confirmed under the
 * standing rule and the PAUSED draft is built (PM 2026-12-10). Otherwise it waits.
 * Several ad sets still have no card that can build them.
 */

import type { ConfirmationCardView } from '@/lib/confirmation-card'

export function draftHasSeveralAdSets(draft: { adSets?: unknown }): boolean {
  return Array.isArray(draft.adSets)
}

export interface DirectAsk {
  card: ConfirmationCardView
  built: { wroteMeta: boolean; queued: boolean; resultLine: string } | null
  waitingReason?: string | null
}

export async function askDirectPausedDraft(args: {
  draft: { adSets?: unknown }
  issue: () => Promise<DirectAsk>
}): Promise<{ status: number; body: Record<string, unknown> }> {
  if (draftHasSeveralAdSets(args.draft)) {
    return {
      status: 409,
      body: {
        wroteMeta: false,
        error: '多个广告组还没有一张认多个组的确认卡，这一步没有去建。',
      },
    }
  }
  const asked = await args.issue()
  if (!asked.built) {
    return {
      status: 202,
      body: { wroteMeta: false, status: 'awaiting_confirmation', card: asked.card, waitingReason: asked.waitingReason ?? null },
    }
  }
  return {
    status: asked.built.queued ? 201 : 409,
    body: {
      wroteMeta: asked.built.wroteMeta,
      status: asked.built.queued ? 'built_paused' : asked.built.wroteMeta ? 'built_paused_held' : 'not_built',
      statusLine: asked.built.resultLine,
      card: asked.card,
    },
  }
}
