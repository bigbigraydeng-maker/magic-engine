/**
 * May this client's paused draft be built without a person clicking? (PM 2026-12-10)
 *
 * Yes only when the client's ads frame is in force and says "inside the frame AI acts"
 * (client_automation_policies, action_key client_frame.ads, mode auto_approve), and the
 * draft builds a brand-new paused campaign. A draft that adds into an existing campaign
 * or ad set still waits for a person: it sits next to money that is already delivering.
 * Going live, raising budget and new spending campaigns are not touched here: the build
 * stays paused and the go-live card keeps its own person-only gate.
 * Reads config only. Unreadable or missing frame = keep the card (fail closed).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdDraft } from './ad-draft'
import { loadClientAdsFrame } from './frame/client-frame'

export type StandingVerdict = { ok: true; note: string } | { ok: false; reason: string }

export const STANDING_RULE_NOTE = '客户框允许 AI 在框里自己做；建的是全新暂停系列，不开启、不花钱，开投仍要本人点'

/** Pure: draft shape only. */
export function draftIsNewPausedCampaign(draft: AdDraft): boolean {
  if (Array.isArray(draft.adSets)) return false
  if (draft.existingCampaignId || draft.existingAdSetId) return false
  return true
}

export async function pausedDraftStandingRule(
  sb: SupabaseClient,
  clientId: string,
  draft: AdDraft,
  now: Date,
): Promise<StandingVerdict> {
  if (!draftIsNewPausedCampaign(draft)) {
    return { ok: false, reason: '这份草稿要加进已有的系列或广告组，仍要人点。' }
  }
  const frame = await loadClientAdsFrame(sb, clientId, now)
  if (!frame.ok) return { ok: false, reason: frame.reason }
  if (!frame.value) return { ok: false, reason: '这个客户还没定框，仍要人点。' }
  if (!frame.value.aiActsInside) return { ok: false, reason: '这个客户的框写着动手仍要人批，仍要人点。' }
  return { ok: true, note: STANDING_RULE_NOTE }
}
