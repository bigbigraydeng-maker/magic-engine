/**
 * Money limits of the frame auto-launch line, checked right before every launch (and in dry run).
 *
 * Why this exists: the plan daily-cap gate sums an ad snapshot that is up to 24 hours old, so ads this
 * line launched since the last snapshot would not be counted. This module counts the line's own
 * launches from its receipts instead, and adds two hard limits from the client's review profile:
 *   - at most N auto-launches in any rolling 24 hours;
 *   - the line's running daily budgets (new draft included) stay under a fixed total.
 * And it projects the month against the client frame's monthly cap:
 *   spent so far (Meta daily report) + recent run-rate × days left + this line's recent launches × days left
 *   + the new draft × its remaining days + a reserve for channels ME cannot read (Google, YouTube).
 * Anything unreadable blocks the launch.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdDraft } from '../ad-draft'
import type { ClientAdsFrame } from '../frame/client-frame'
import { LAUNCH_RECEIPT_ACTION } from './receipts'
import type { FrameReviewProfile } from './review-profile'

const ADS_CREATE_ACTION = 'ads.create_ad'
const DAY_MS = 24 * 60 * 60 * 1000
/** A launch that went this far could be spending. */
export const SPENDING_OUTCOMES = ['live', 'held', 'error'] as const
const RUNNING_STATUSES = new Set(['active', 'activating'])
const LOOKBACK_DAYS = 60
const RECENT_DAYS = 3
const RUN_RATE_DAYS = 3
const PAGE = 1000

export interface LineLaunch {
  draftActionId: string
  at: number
  dailyBudget: number | null
  running: boolean
}

export interface MonthFacts {
  /** NZ calendar date, YYYY-MM-DD */
  today: string
  /** Meta spend per day this month (frame currency), from the daily report */
  byDay: Record<string, number>
  latestDay: string | null
}

type Read<T> = { ok: true; value: T } | { ok: false; reason: string }

export function nzDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms)
}

function shiftDay(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

function daysLeftInMonth(today: string): number {
  const y = Number(today.slice(0, 4))
  const m = Number(today.slice(5, 7))
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return last - Number(today.slice(8, 10)) + 1
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** Pure. Null = within limits. */
export function lineLimitBlock(launches: readonly LineLaunch[], draft: AdDraft, profile: FrameReviewProfile, nowMs: number): string | null {
  const lastDay = launches.filter((l) => l.at >= nowMs - DAY_MS).length
  if (lastDay >= profile.maxLaunchesPerDay) {
    return `24 小时内已经自动开了 ${lastDay} 条，到了每天最多 ${profile.maxLaunchesPerDay} 条的上限。`
  }
  const running = launches.filter((l) => l.running)
  if (running.some((l) => l.dailyBudget === null)) return '这条线在投广告的每天预算读不到，不开投。'
  const committed = running.reduce((a, l) => a + (l.dailyBudget ?? 0), 0)
  const total = round2(committed + draft.dailyBudget)
  if (total > profile.maxLineDailyTotal) {
    return `这条线在投的每天合计会到 ${total} ${profile.currency}，超过上限 ${profile.maxLineDailyTotal}。`
  }
  return null
}

/** Pure. Null = the month stays under the frame's monthly cap. */
export function monthBlock(
  facts: MonthFacts,
  launches: readonly LineLaunch[],
  draft: AdDraft,
  frame: ClientAdsFrame,
  profile: FrameReviewProfile,
  nowMs: number,
): string | null {
  if (!frame.monthlyCap) return '客户框没定每月上限，不自动开投。'
  if (frame.currency !== profile.currency) return `框是 ${frame.currency}，审核配置是 ${profile.currency}，不比。`
  if (!facts.latestDay || facts.latestDay < shiftDay(facts.today, -2)) return '这个月的脸书花费日报不够新，没法算月度余额。'
  const monthStart = `${facts.today.slice(0, 8)}01`
  const spent = Object.entries(facts.byDay).filter(([d]) => d >= monthStart).reduce((a, [, v]) => a + v, 0)
  const rateDays = Array.from({ length: RUN_RATE_DAYS }, (_, i) => shiftDay(facts.latestDay ?? facts.today, -i))
  const runRate = rateDays.reduce((a, d) => a + (facts.byDay[d] ?? 0), 0) / RUN_RATE_DAYS
  const left = daysLeftInMonth(facts.today)
  const recent = launches
    .filter((l) => l.running && l.at >= nowMs - RECENT_DAYS * DAY_MS)
    .reduce((a, l) => a + (l.dailyBudget ?? 0), 0)
  const newSpend = draft.dailyBudget * Math.min(draft.durationDays ?? left, left)
  const projected = round2(spent + runRate * left + recent * left + newSpend + profile.monthlyReserveOtherChannels)
  if (projected > frame.monthlyCap.amount) {
    return `按现在的花法，本月会到约 ${projected} ${frame.currency}（含给谷歌、YouTube 预留的 ${profile.monthlyReserveOtherChannels}），超过每月 ${frame.monthlyCap.amount}。`
  }
  return null
}

async function loadLineLaunches(sb: SupabaseClient, clientId: string, nowMs: number, exclude: string): Promise<Read<LineLaunch[]>> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('payload, created_at')
    .eq('client_id', clientId)
    .eq('action_type', LAUNCH_RECEIPT_ACTION)
    .gte('created_at', new Date(nowMs - LOOKBACK_DAYS * DAY_MS).toISOString())
  if (error || !Array.isArray(data)) return { ok: false, reason: '这条线以前开过哪些广告读不到。' }
  const seen = new Map<string, number>()
  for (const row of data as { payload?: { draftActionId?: unknown; outcome?: unknown; dryRun?: unknown }; created_at?: unknown }[]) {
    const p = row.payload
    const id = p?.draftActionId
    const at = Date.parse(String(row.created_at ?? ''))
    if (typeof id !== 'string' || id === exclude || p?.dryRun !== false || !Number.isFinite(at)) continue
    if (!(SPENDING_OUTCOMES as readonly unknown[]).includes(p?.outcome)) continue
    seen.set(id, Math.max(seen.get(id) ?? 0, at))
  }
  if (seen.size === 0) return { ok: true, value: [] }
  const drafts = await sb.from('flywheel_actions').select('id, payload').eq('client_id', clientId).eq('action_type', ADS_CREATE_ACTION).in('id', [...seen.keys()])
  if (drafts.error || !Array.isArray(drafts.data)) return { ok: false, reason: '这条线开过的草稿读不到。' }
  const byId = new Map((drafts.data as { id: string; payload?: { status?: unknown; draft?: { dailyBudget?: unknown } } }[]).map((d) => [d.id, d.payload]))
  return {
    ok: true,
    value: [...seen.entries()].map(([id, at]) => {
      const p = byId.get(id)
      const budget = p?.draft?.dailyBudget
      // A draft we cannot read counts as running with an unknown budget: fail closed.
      return { draftActionId: id, at, dailyBudget: typeof budget === 'number' ? budget : null, running: !p || RUNNING_STATUSES.has(String(p.status)) }
    }),
  }
}

async function loadMonthFacts(sb: SupabaseClient, clientId: string, nowMs: number): Promise<Read<MonthFacts>> {
  const today = nzDate(nowMs)
  const from = shiftDay(`${today.slice(0, 8)}01`, -RUN_RATE_DAYS)
  const byDay: Record<string, number> = {}
  let latestDay: string | null = null
  for (let a = 0; ; a += PAGE) {
    const { data, error } = await sb
      .from('ad_daily_insights')
      .select('insight_date, spend')
      .eq('client_id', clientId)
      .eq('level', 'campaign')
      .gte('insight_date', from)
      .lte('insight_date', today)
      .order('insight_date', { ascending: true })
      .range(a, a + PAGE - 1)
    if (error || !Array.isArray(data)) return { ok: false, reason: '本月脸书花费读不到，不开投。' }
    for (const r of data as { insight_date: string; spend: number | string | null }[]) {
      const v = Number(r.spend ?? 0)
      if (!Number.isFinite(v)) return { ok: false, reason: '本月脸书花费有读不懂的数，不开投。' }
      byDay[r.insight_date] = round2((byDay[r.insight_date] ?? 0) + v)
      if (!latestDay || r.insight_date > latestDay) latestDay = r.insight_date
    }
    if (data.length < PAGE) break
  }
  return { ok: true, value: { today, byDay, latestDay } }
}

/** Null = clear to launch as far as money limits go. */
export async function lineBudgetBlock(args: {
  sb: SupabaseClient
  clientId: string
  draftActionId: string
  draft: AdDraft
  frame: ClientAdsFrame
  profile: FrameReviewProfile
  now: Date
}): Promise<string | null> {
  const nowMs = args.now.getTime()
  const launches = await loadLineLaunches(args.sb, args.clientId, nowMs, args.draftActionId)
  if (!launches.ok) return launches.reason
  const line = lineLimitBlock(launches.value, args.draft, args.profile, nowMs)
  if (line) return line
  const month = await loadMonthFacts(args.sb, args.clientId, nowMs)
  if (!month.ok) return month.reason
  return monthBlock(month.value, launches.value, args.draft, args.frame, args.profile, nowMs)
}
