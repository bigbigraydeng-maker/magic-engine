/**
 * May the AI operator confirm this go-live card, with nobody clicking?
 *
 * PM 2026-12-27: "不需要我再点头确认，AI Agent 负责". The click is gone; the checks are not.
 * On top of everything a person's click already faces (ten tracking checks, payment, fingerprint,
 * expiry, plan daily cap), the AI also has to clear the client's own review rules here:
 *   - client frame and review rules are both auto_approve (turn either off = back to a person);
 *   - a brand-new single ad set, at or under the per-ad daily limit;
 *   - fewer launches in the last 24 hours than the client's limit;
 *   - copy, price, dates, link and media pass the same fixed checks as the frame review line.
 * It is asked for one draft at a time. Building a draft never triggers it.
 * The month total across channels is not computed here: the plan daily cap still applies.
 * Anything unreadable = blocked. Returns null when clear, otherwise the reason in plain words.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdDraft } from '@/lib/ads-strategy/ad-draft'
import { ADS_CREATE_ACTION } from '@/lib/ads-strategy/draft-and-gate'
import { loadClientAdsFrame } from '@/lib/ads-strategy/frame/client-frame'
import {
  checkAgainstSite,
  checkBannedProducts,
  checkBlockedAssets,
  checkForbidden,
  checkLanding,
  checkPriceWording,
  checkUtm,
} from '@/lib/ads-strategy/frame-launch/review-checks'
import { loadReviewProfile, type FrameReviewProfile } from '@/lib/ads-strategy/frame-launch/review-profile'

const DAY_MS = 24 * 60 * 60 * 1000

export type FetchPage = (url: string, allowedDomains: readonly string[]) => Promise<string | null>

function shapeBlock(draft: AdDraft, profile: FrameReviewProfile): string | null {
  if (Array.isArray(draft.adSets) || draft.existingCampaignId || draft.existingAdSetId) {
    return 'AI 只能自己开全新的单个广告组，这份要人点。'
  }
  if (!Array.isArray(draft.creatives) || draft.creatives.length === 0) return '草稿里没有广告内容，没有开。'
  if (!(draft.dailyBudget > 0) || draft.dailyBudget > profile.maxDailyBudget) {
    return `每天 ${draft.dailyBudget} 超过 AI 单条能开的上限 ${profile.maxDailyBudget} ${profile.currency}，要人点。`
  }
  return null
}

async function contentBlock(draft: AdDraft, profile: FrameReviewProfile, fetchPage: FetchPage): Promise<string | null> {
  const page = draft.linkUrl ? await fetchPage(draft.linkUrl, profile.landingDomains).catch(() => null) : null
  const failed = [
    checkLanding(draft, profile),
    checkUtm(draft, profile),
    checkForbidden(draft, profile),
    checkBannedProducts(draft, profile),
    checkPriceWording(draft, profile),
    checkAgainstSite(draft, page),
    checkBlockedAssets(draft, profile),
  ].filter((check) => check.status !== 'pass')
  return failed.length === 0 ? null : `广告内容没过检查：${failed.map((check) => check.detail).join('；')}。`
}

async function launchCountBlock(
  sb: SupabaseClient,
  clientId: string,
  profile: FrameReviewProfile,
  now: Date,
): Promise<string | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('id')
    .eq('client_id', clientId)
    .eq('action_type', ADS_CREATE_ACTION)
    .gte('payload->>goLiveStartedAt', new Date(now.getTime() - DAY_MS).toISOString())
  if (error || !Array.isArray(data)) return '过去 24 小时开过几条广告读不到，没有开。'
  if (data.length < profile.maxLaunchesPerDay) return null
  return `过去 24 小时已经开了 ${data.length} 条，到了每天最多 ${profile.maxLaunchesPerDay} 条的上限。`
}

async function readDraft(sb: SupabaseClient, clientId: string, draftId: string): Promise<AdDraft | null> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftId)
    .eq('client_id', clientId)
    .eq('action_type', ADS_CREATE_ACTION)
    .maybeSingle()
  if (error || !data) return null
  const payload = (data as { payload?: { status?: unknown; draft?: unknown } | null }).payload
  if (payload?.status !== 'awaiting_approval' || !payload.draft || typeof payload.draft !== 'object') return null
  return payload.draft as AdDraft
}

export async function agentGoLiveBlock(
  sb: SupabaseClient,
  args: { clientId: string; draftId: string; now: Date; fetchPage: FetchPage },
): Promise<string | null> {
  const frame = await loadClientAdsFrame(sb, args.clientId, args.now)
  if (!frame.ok) return frame.reason
  if (!frame.value?.aiActsInside) return '这位客户没有让 AI 自己做，开投要人点。'
  const profile = await loadReviewProfile(sb, args.clientId, args.now)
  if (!profile.ok) return profile.reason
  const draft = await readDraft(sb, args.clientId, args.draftId)
  if (!draft) return '草稿现在不在「等开投」状态，或读不到。'
  return shapeBlock(draft, profile.value)
    ?? await launchCountBlock(sb, args.clientId, profile.value, args.now)
    ?? await contentBlock(draft, profile.value, args.fetchPage)
}
