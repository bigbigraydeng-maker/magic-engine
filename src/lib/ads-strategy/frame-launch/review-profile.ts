/**
 * A client's pre-launch review rules for ads that go live inside its frame.
 *
 * Client config, not code: one row in client_automation_policies with
 * action_key = client_frame.ads_review, rules in metadata (same pattern as client_frame.ads).
 * Missing, unreadable or malformed = ok:false. The reviewer then fails closed: no launch.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const FRAME_REVIEW_ACTION_KEY = 'client_frame.ads_review'

export interface FrameReviewProfile {
  /** Hosts the landing page may live on (the client's own domains). */
  landingDomains: string[]
  /** UTM keys that must be present on the landing link or url_tags. */
  utmRequired: string[]
  /** Words that must appear whenever the copy quotes a price (e.g. per person, twin share). */
  priceWording: string[]
  /** Countdown / deadline wording that must never appear. */
  forbiddenPhrases: string[]
  /** Products this client does not sell; any mention fails. */
  bannedProducts: string[]
  /** Media ids (Meta video id / image hash) that must not be used. */
  blockedAssetIds: string[]
  /** What the client's logo looks like, for the image reviewer. */
  logoDescription: string
  /** Rules for what must or must not appear in every frame (e.g. mascot without wings). */
  visualRules: string[]
  /** Largest daily budget one auto-launched draft may carry, in frame currency. */
  maxDailyBudget: number
  /** At most this many auto-launches in any rolling 24 hours. */
  maxLaunchesPerDay: number
  /** Sum of daily budgets of everything this line has running, new draft included. */
  maxLineDailyTotal: number
  /** Monthly-cap amount set aside for channels ME cannot read spend for (e.g. Google, YouTube). */
  monthlyReserveOtherChannels: number
  currency: string
}

export type ProfileRead = { ok: true; value: FrameReviewProfile } | { ok: false; reason: string }

interface PolicyRow {
  mode: unknown
  metadata: unknown
  effective_from: unknown
  effective_to: unknown
}

function obj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function strings(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null
  const out = v.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim())
  return out.length === v.length ? out : null
}

function nonEmpty(v: unknown): string[] | null {
  const s = strings(v)
  return s && s.length > 0 ? s : null
}

const bad = (what: string): ProfileRead => ({ ok: false, reason: `审核配置格式不对：${what}` })

/** Pure. */
export function parseReviewProfile(metadata: unknown): ProfileRead {
  const m = obj(metadata)
  if (!m) return bad('metadata 不是一个对象')
  const landingDomains = nonEmpty(m.landing_domains)
  if (!landingDomains) return bad('没写落地页域名')
  const utmRequired = nonEmpty(m.utm_required)
  if (!utmRequired) return bad('没写必须带的 UTM')
  const priceWording = nonEmpty(m.price_wording)
  if (!priceWording) return bad('没写价格必须带的字样')
  const forbiddenPhrases = nonEmpty(m.forbidden_phrases)
  if (!forbiddenPhrases) return bad('没写禁用字')
  const bannedProducts = strings(m.banned_products ?? [])
  const blockedAssetIds = strings(m.blocked_asset_ids ?? [])
  const visualRules = strings(m.visual_rules ?? [])
  if (!bannedProducts || !blockedAssetIds || !visualRules) return bad('名单里有不是文字的项')
  const logo = typeof m.logo_description === 'string' ? m.logo_description.trim() : ''
  if (!logo) return bad('没写 logo 长什么样')
  const max = m.max_daily_budget
  if (typeof max !== 'number' || !Number.isFinite(max) || max <= 0) return bad('单条每天预算上限要大于 0')
  const perDay = m.max_launches_per_day
  if (typeof perDay !== 'number' || !Number.isInteger(perDay) || perDay < 1) return bad('每天最多自动开几条要写正整数')
  const lineTotal = m.max_line_daily_total
  if (typeof lineTotal !== 'number' || !Number.isFinite(lineTotal) || lineTotal < max) return bad('这条线每天合计上限要写，且不小于单条上限')
  const reserve = m.monthly_reserve_other_channels
  if (typeof reserve !== 'number' || !Number.isFinite(reserve) || reserve < 0) return bad('读不到花费的渠道要预留多少要写（没有就写 0）')
  const currency = typeof m.currency === 'string' ? m.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return bad('币种要写三个字母')
  return {
    ok: true,
    value: {
      landingDomains: landingDomains.map((d) => d.toLowerCase()),
      utmRequired,
      priceWording,
      forbiddenPhrases,
      bannedProducts,
      blockedAssetIds,
      logoDescription: logo,
      visualRules,
      maxDailyBudget: max,
      maxLaunchesPerDay: perDay,
      maxLineDailyTotal: lineTotal,
      monthlyReserveOtherChannels: reserve,
      currency,
    },
  }
}

function windowOpen(row: PolicyRow, nowMs: number): boolean {
  const from = Date.parse(String(row.effective_from ?? ''))
  if (!Number.isFinite(from) || from > nowMs) return false
  if (row.effective_to === null || row.effective_to === undefined) return true
  const to = Date.parse(String(row.effective_to))
  return Number.isFinite(to) && to > nowMs
}

/** Pure: pick today's row and parse it. Only auto_approve counts. */
export function profileFromRows(rows: readonly PolicyRow[], now: Date): ProfileRead {
  const active = rows.filter((r) => windowOpen(r, now.getTime()))
  if (active.length === 0) return { ok: false, reason: '这个客户没有开投审核配置，不自动开投。' }
  if (active.length > 1) return { ok: false, reason: '审核配置有两行同时生效，不知道用哪一行。' }
  if (active[0].mode !== 'auto_approve') return { ok: false, reason: '审核配置没有打开自动开投。' }
  return parseReviewProfile(active[0].metadata)
}

export async function loadReviewProfile(sb: SupabaseClient, clientId: string, now: Date): Promise<ProfileRead> {
  const { data, error } = await sb
    .from('client_automation_policies')
    .select('mode, metadata, effective_from, effective_to')
    .eq('client_id', clientId)
    .eq('action_key', FRAME_REVIEW_ACTION_KEY)
  if (error) return { ok: false, reason: '审核配置读不到。' }
  return profileFromRows((data ?? []) as PolicyRow[], now)
}
