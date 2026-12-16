/**
 * 社媒线六站自测 · 每一站怎么判（纯函数，只看读回来的事实；考卷 §3）。
 *
 * 全部按 ME 自己库里的记录判，不去平台那头实测。哪站没有记录就判哪站断，不拿人工补的记录凑数。
 */

import { addCalendarDays, isoDate, nzCalendar, WEEKDAY_ZH } from '@/lib/social/week-pack/cadence'
import {
  FAILED_ORDER_STATUSES,
  LEARNING_LOOKBACK_DAYS,
  LEARNING_SLACK_DAYS,
  LOOKBACK_DAYS,
  MEASURED_STATUSES,
  MEASURE_DUE_HOURS,
  VIDEO_PLAN_FORMAT,
  daysAgo,
  hoursAgo,
  nzDate,
} from './exam'
import { isSystemPublic, sameReel, type LineFacts, type OrderFact } from './facts'
import {
  SOCIAL_STATION_NAMES,
  type SocialStationNo,
  type SocialStationResult,
  type SocialStationStatus,
} from './types'

export function station(no: SocialStationNo, status: SocialStationStatus, basis: string, evidence: SocialStationResult['evidence'] = {}): SocialStationResult {
  return { station: no, name: SOCIAL_STATION_NAMES[no - 1], status, basis, evidence }
}

function after(iso: string | null, since: string): boolean {
  return iso !== null && Date.parse(iso) >= Date.parse(since)
}

function formatsText(formats: Record<string, number>): string[] {
  return Object.entries(formats).sort(([a], [b]) => a.localeCompare(b)).map(([k, n]) => `${k}×${n}`)
}

// ─── 第 1 站：选题 ───────────────────────────────────────────────

export function judgeTopic(f: LineFacts, now: Date): SocialStationResult {
  const since = daysAgo(now, LOOKBACK_DAYS)
  const plans = f.plans.filter(p => after(p.created_at, since) && p.item_count > 0)
  const systemOrders = f.orders.filter(o => o.source_kind === 'system_topic' && after(o.created_at, since))
  const latest = plans[0] ?? null
  const evidence = {
    weekly_plans: plans.length,
    latest_plan_week: latest?.week_start ?? null,
    latest_plan_status: latest?.status ?? null,
    latest_plan_items: latest?.item_count ?? 0,
    latest_plan_formats: latest ? formatsText(latest.formats) : [],
    factory_topic_orders: systemOrders.length,
    factory_auto_order: f.factory_auto_order,
  }
  if (latest) return station(1, 'pass', `系统排了 ${latest.week_start ?? '?'} 那周的计划，${latest.item_count} 条`, evidence)
  if (systemOrders.length > 0) return station(1, 'pass', `视频工厂自己定了 ${systemOrders.length} 个题`, evidence)
  return station(1, 'break', `最近 ${LOOKBACK_DAYS} 天系统没排出每周计划，视频工厂也没自己定题（自动下单开关${f.factory_auto_order ? '开着' : '没开'}）`, evidence)
}

// ─── 第 2 站：出片 ───────────────────────────────────────────────

function madeVideos(f: LineFacts, now: Date): OrderFact[] {
  const since = daysAgo(now, LOOKBACK_DAYS)
  return f.orders.filter(o => o.has_video && after(o.created_at, since) && !FAILED_ORDER_STATUSES.includes(o.status))
}

/** 最近一份有条目的每周计划（14 天内），没有为 null。 */
function latestPlan(f: LineFacts, now: Date) {
  const since = daysAgo(now, LOOKBACK_DAYS)
  return f.plans.find(p => after(p.created_at, since) && p.item_count > 0) ?? null
}

/**
 * 14 天内的每周计划一条短视频都没排、视频工厂也没自己定题：这段时间本来就不出片，第 2 站不考。
 * 要 14 天内每一份都没排才算——只看最新那份（排的是下周）会把「前两周排了却没出片」的真断盖过去。
 */
function videoNotPlanned(f: LineFacts, now: Date): boolean {
  const since = daysAgo(now, LOOKBACK_DAYS)
  const plans = f.plans.filter(p => after(p.created_at, since) && p.item_count > 0)
  const systemOrders = f.orders.some(o => o.source_kind === 'system_topic' && after(o.created_at, since))
  return plans.length > 0 && plans.every(p => (p.formats[VIDEO_PLAN_FORMAT] ?? 0) === 0) && !systemOrders
}

export function judgeProduction(f: LineFacts, now: Date): SocialStationResult {
  const made = madeVideos(f, now)
  const byFactory = made.filter(o => o.source_kind === 'system_topic').length
  const uploaded = made.filter(o => o.source_kind === 'uploaded').length
  const evidence = { videos: made.length, factory_topic_videos: byFactory, uploaded_videos: uploaded, other_videos: made.length - byFactory - uploaded, orders_truncated: f.orders_truncated }
  if (made.length === 0 && videoNotPlanned(f, now)) {
    return station(2, 'not_planned', `${latestPlan(f, now)?.week_start ?? '最近'} 那周的计划没排短视频，视频工厂也没自己定题，这站这周不考`, evidence)
  }
  if (made.length === 0) return station(2, 'break', `最近 ${LOOKBACK_DAYS} 天没有一条做好的片`, evidence)
  return station(2, 'pass', `最近 ${LOOKBACK_DAYS} 天有 ${made.length} 条片（系统定题做的 ${byFactory} 条，人上传的 ${uploaded} 条）`, evidence)
}

// ─── 第 3 站：审 ─────────────────────────────────────────────────

export function judgeReview(f: LineFacts, now: Date): SocialStationResult {
  const made = madeVideos(f, now)
  const passed = made.filter(o => o.maliang === 'pass' || o.dual_review_passed === true)
  const evidence = {
    videos: made.length,
    machine_review_passed: passed.length,
    maliang_fail: made.filter(o => o.maliang === 'fail').length,
    maliang_unverifiable: made.filter(o => o.maliang === 'unverifiable').length,
    not_reviewed: made.filter(o => o.maliang === null && o.dual_review_passed === null).length,
  }
  if (made.length === 0) return station(3, 'break', '没有片可审', evidence)
  if (passed.length === 0) return station(3, 'break', `${made.length} 条片里没有一条过了机审（马良画面检查或苏东坡 + 马良双审）`, evidence)
  return station(3, 'pass', `${passed.length} 条片过了机审`, evidence)
}

// ─── 第 4 站：发布（PM 点头 → 发出 → 读回确认）──────────────────

/** 人点过头、系统发出、平台读回公开，且公开时间在最近 days 天内的片（工单按编号去重）。 */
function publishedSince(f: LineFacts, now: Date, days: number): OrderFact[] {
  const since = daysAgo(now, days)
  const byId = new Map<string, OrderFact>()
  for (const o of [...f.orders, ...f.public_orders]) byId.set(o.id, o)
  return [...byId.values()].filter(o => o.approved && isSystemPublic(o) && after(o.published?.published_at ?? null, since))
}

function publishedInWindow(f: LineFacts, now: Date): OrderFact[] {
  return publishedSince(f, now, LOOKBACK_DAYS)
}

function lastSystemPublic(f: LineFacts): string | null {
  const dates = [...f.orders, ...f.public_orders].filter(isSystemPublic).map(o => o.published?.published_at ?? '').filter(Boolean).sort()
  return dates.length > 0 ? dates[dates.length - 1] : null
}

export function judgePublish(f: LineFacts, now: Date): SocialStationResult {
  const since = daysAgo(now, LOOKBACK_DAYS)
  const live = publishedInWindow(f, now)
  const drafts = f.orders.filter(o => o.published?.video_state === 'DRAFT' && after(o.published.published_at, since)).length
  const manualPublic = [...f.orders, ...f.public_orders].filter(o => o.published?.video_state === 'PUBLISHED' && o.published.estimated).length
  const lastPublic = lastSystemPublic(f)
  const youtubeLive = f.youtube.published_in_window
  const evidence = {
    public_after_approval: live.length,
    youtube_public_after_approval: youtubeLive,
    approved_in_window: madeVideos(f, now).filter(o => o.approved).length,
    uploaded_as_draft: drafts,
    manual_public_total: manualPublic,
    last_system_public_on: nzDate(lastPublic),
    stories_sent_in_window: f.stories.sent_in_window,
    story_readback_exists: false,
  }
  if (live.length > 0 || youtubeLive > 0) {
    const counted = youtubeLive === 0 ? `${live.length} 条片` : live.length === 0 ? `YouTube ${youtubeLive} 条片` : `Facebook ${live.length} 条、YouTube ${youtubeLive} 条片`
    return station(4, 'pass', `${counted}经人点头后公开，平台读回确认是公开`, evidence)
  }
  const parts = [`最近 ${LOOKBACK_DAYS} 天没有一条片经人点头后公开、并由平台读回确认`]
  if (drafts > 0) parts.push(`传上去存成草稿 ${drafts} 条`)
  parts.push(lastPublic ? `系统最近一次公开在 ${nzDate(lastPublic)}` : '系统从没公开过一条')
  if (f.stories.sent_in_window > 0) parts.push(`Story 发出 ${f.stories.sent_in_window} 条，但系统没有读回确认那一步`)
  return station(4, 'break', parts.join('；'), evidence)
}

// ─── 第 5 站：回头看（发后 72 小时读数）──────────────────────────

function measuredOf(f: LineFacts, o: OrderFact): boolean {
  const ref = o.published?.ref
  if (!ref) return false
  return f.measurements.some(m => MEASURED_STATUSES.includes(m.status) && sameReel(m.post_id, ref))
}

export function judgeLookBack(f: LineFacts, now: Date): SocialStationResult {
  const live = publishedInWindow(f, now)
  const dueBefore = hoursAgo(now, MEASURE_DUE_HOURS)
  const due = live.filter(o => !after(o.published?.published_at ?? null, dueBefore))
  const measured = live.filter(o => measuredOf(f, o))
  const evidence = { public_posts: live.length, due_for_72h: due.length, measured_72h: measured.length }
  if (live.length === 0) return station(5, 'break', '没有公开的片可回头看', evidence)
  if (measured.length > 0) return station(5, 'pass', `${measured.length} 条片读到了 72 小时的数`, evidence)
  if (due.length === 0) {
    return station(5, 'waiting', `公开的片还不满 ${MEASURE_DUE_HOURS} 小时（72 小时读数再留一天给读数任务），还没到时候`, evidence)
  }
  return station(5, 'break', `${due.length} 条公开满 ${MEASURE_DUE_HOURS} 小时的片，一条都没有读到 72 小时的数`, evidence)
}

// ─── 第 6 站：记下来交回选题 ─────────────────────────────────────

/**
 * 第一次读到数的时刻；没有为 null。只算人点过头、系统发出并读回公开的片，往回看 LEARNING_LOOKBACK_DAYS 天
 * （比第 4 站的 14 天长，不然出草稿日排得晚的客户永远等不到期限）。用最早那次：只要它之后有计划带上了更新的回看建议，
 * 这一圈就算转回来过；最早那次都过了期限还没带上，才算断。
 */
function firstMeasuredAt(f: LineFacts, now: Date): { at: string | null; count: number } {
  const live = publishedSince(f, now, LEARNING_LOOKBACK_DAYS)
  const measuredAt = f.measurements
    .filter(m => MEASURED_STATUSES.includes(m.status) && live.some(o => o.published?.ref && sameReel(m.post_id, o.published.ref)))
    .map(m => m.measured_at ?? '')
    .filter(at => Number.isFinite(Date.parse(at)))
    .sort()
  return { at: measuredAt[0] ?? null, count: measuredAt.length }
}

/**
 * 读到数之后，这一圈最晚该转回来的那天（新西兰日期 YYYY-MM-DD）：
 * 读到数那天之后的第一个周一出回看建议 → 当天（每天跑的客户）或之后第一个出草稿日排出带它的计划 → 再留 LEARNING_SLACK_DAYS 天。
 * 节奏的来历见 exam.ts 的 LEARNING_SLACK_DAYS。
 */
export function learningDueDate(measuredAt: string, cadence: LineFacts['plan_cadence']): string {
  const m = nzCalendar(new Date(measuredAt))
  const monday = addCalendarDays(m.year, m.month, m.day, m.weekday === 1 ? 7 : 8 - m.weekday)
  const plan = cadence.daily ? monday : addCalendarDays(monday.year, monday.month, monday.day, cadence.draft_weekday - 1)
  return isoDate(addCalendarDays(plan.year, plan.month, plan.day, LEARNING_SLACK_DAYS))
}

/**
 * 读到数之后建的、回看建议读成 read、而且回看建议本身的日期（新西兰日期）晚于读到数那天的计划。
 * 计划可能在读到数之后才新存一行、却带着读到数之前出的那份回看建议（回看建议每周一出一次），
 * 只看计划建立时间会把「旧建议」当成「带上了这次的数」。
 * 用「晚于」不用「不早于」：同一天先出建议、后读到数时宁可判还没到时候，也不误判通。
 */
function plansFedAfter(f: LineFacts, measuredAt: string, read: 'ok' | 'none') {
  const measuredDay = nzDate(measuredAt) ?? ''
  return f.plans.filter(p =>
    Date.parse(p.created_at) >= Date.parse(measuredAt)
    && p.readback_read === read
    && p.readback_as_of !== null
    && p.readback_as_of > measuredDay)
}

function cadenceText(cadence: LineFacts['plan_cadence']): string {
  return cadence.daily ? '每天排计划' : `${WEEKDAY_ZH[cadence.draft_weekday] ?? '出草稿日'}排计划`
}

export function judgeLearning(f: LineFacts, now: Date): SocialStationResult {
  const first = firstMeasuredAt(f, now)
  const fed = first.at ? plansFedAfter(f, first.at, 'ok') : []
  const thin = first.at ? plansFedAfter(f, first.at, 'none') : []
  const due = first.at ? learningDueDate(first.at, f.plan_cadence) : null
  const latest = f.plans[0] ?? null
  const evidence = {
    measured_posts: first.count,
    first_measured_on: nzDate(first.at),
    due_on: due,
    plan_cadence: f.plan_cadence.daily ? 'daily' : `weekday_${f.plan_cadence.draft_weekday}`,
    plans_with_readback: fed.length,
    plans_review_too_thin: thin.length,
    latest_plan_readback: latest?.readback_read ?? null,
    latest_plan_readback_as_of: latest?.readback_as_of ?? null,
  }
  if (first.at === null || due === null) return station(6, 'break', '没有读到数的片，没东西可记', evidence)
  if (fed.length > 0) return station(6, 'pass', `${fed.length} 份每周计划带上了读到数之后的回看建议`, evidence)
  if (thin.length > 0) {
    return station(6, 'too_few_samples', '回看跑过了、也读进了这次的数，但读到数的片太少（或互动全是 0），回看没给配比建议，这站暂不考', evidence)
  }
  const today = nzDate(now.toISOString()) ?? ''
  if (today <= due) {
    return station(6, 'waiting', `读到数在 ${nzDate(first.at)}；周一出回看建议、${cadenceText(f.plan_cadence)}，带上它的计划最晚 ${due} 该有，还没到时候`, evidence)
  }
  return station(6, 'break', `读到数在 ${nzDate(first.at)}，到 ${due} 该有计划带上之后的回看建议，一份都没有`, evidence)
}

// ─── 串起来 ──────────────────────────────────────────────────────

export function judgeAllStations(f: LineFacts, now: Date): SocialStationResult[] {
  return chainStations([
    judgeTopic(f, now),
    judgeProduction(f, now),
    judgeReview(f, now),
    judgePublish(f, now),
    judgeLookBack(f, now),
    judgeLearning(f, now),
  ])
}

/** 第一个不通的站之后都记「没轮到」，原始结果留在 evidence 里。 */
export function chainStations(raw: readonly SocialStationResult[]): SocialStationResult[] {
  const ordered = [...raw].sort((a, b) => a.station - b.station)
  const firstStop = ordered.find(s => s.status !== 'pass')?.station ?? null
  return ordered.map(s => {
    if (firstStop === null || s.station <= firstStop) return s
    return { ...s, status: 'not_reached', basis: `第 ${firstStop} 站没通，这站没轮到`, evidence: { ...s.evidence, raw_status: s.status, raw_basis: s.basis } }
  })
}

/** 从第 1 站起连续通过的站数，和第一个不通的站。 */
export function summarize(stations: readonly SocialStationResult[]): { passedCount: number; brokenAt: SocialStationNo | null } {
  const ordered = [...stations].sort((a, b) => a.station - b.station)
  let passedCount = 0
  for (const s of ordered) {
    if (s.status !== 'pass') return { passedCount, brokenAt: s.station }
    passedCount += 1
  }
  return { passedCount, brokenAt: null }
}
