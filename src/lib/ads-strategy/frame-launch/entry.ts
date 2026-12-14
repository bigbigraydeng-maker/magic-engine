/**
 * Gate for the frame agent drafting entry. Null = the draft may be built PAUSED.
 * Frame must let AI act inside it, the client must have review rules, and the draft must be a
 * brand-new single-ad-set campaign within the per-draft daily budget limit.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdDraft } from '../ad-draft'
import { loadClientAdsFrame } from '../frame/client-frame'
import { checkShape } from './review-checks'
import { loadReviewProfile } from './review-profile'

export async function frameDraftRefusal(sb: SupabaseClient, clientId: string, draft: AdDraft, now: Date): Promise<string | null> {
  const frame = await loadClientAdsFrame(sb, clientId, now)
  if (!frame.ok) return frame.reason
  if (!frame.value) return '这个客户没有定框。'
  if (!frame.value.aiActsInside) return '客户框没有让 AI 自己做。'
  const profile = await loadReviewProfile(sb, clientId, now)
  if (!profile.ok) return profile.reason
  if (profile.value.currency !== frame.value.currency) return '审核配置和客户框的币种对不上。'
  const shape = checkShape(draft, profile.value)
  return shape.status === 'pass' ? null : shape.detail
}
