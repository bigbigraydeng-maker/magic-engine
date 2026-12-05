/**
 * 社媒线六站自测 · 每一站怎么判（纯函数，只看读回来的事实；考卷 §3）。
 *
 * 全部按 ME 自己库里的记录判，不去平台那头实测。哪站没有记录就判哪站断，不拿人工补的记录凑数。
 */

import {
  FAILED_ORDER_STATUSES,
  LEARNING_DUE_DAYS,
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

/** 计划里一条短视频都没排、视频工厂也没自己定题：这周本来就不出片，第 2 站不考。 */
function videoNotPlanned(f: LineFacts, now: Date): boolean {
  const latest = latestPlan(f, now)
  const since = daysAgo(now, LOOKBACK_DAYS)
  const systemOrders = f.orders.some(o => o.source_kind === 'system_topic' && after(o.created_at, since))
  return latest !== null && (latest.formats[VIDEO_PLAN_FORMAT] ?? 0) === 0 && !systemOrders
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

function publishedInWindow(f: LineFacts, now: Date): OrderFact[] {
  const since = daysAgo(now, LOOKBACK_DAYS)
  const byId = new Map<string, OrderFact>()
  for (const o of [...f.orders, ...f.public_orders]) byId.set(o.id, o)
  return [...byId.values()].filter(o => o.approved && isSystemPublic(o) && after(o.published?.published_at ?? null, since))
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
  const evidence = {
    public_after_approval: live.length,
    approved_in_window: madeVideos(f, now).filter(o => o.approved).length,
    uploaded_as_draft: drafts,
    manual_public_total: manualPublic,
    last_system_public_on: nzDate(lastPublic),
    stories_sent_in_window: f.stories.sent_in_window,
    story_readback_exists: false,
  }
  if (live.length > 0) return station(4, 'pass', `${live.length} 条片经人点头后公开，平台读回确认是公开`, evidence)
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

/** 第一次读到数的时刻（只算第 4 站那些公开的片）；没有为 null。 */
function firstMeasuredAt(f: LineFacts, now: Date): { at: string | null; count: number } {
  const live = publishedInWindow(f, now)
  const measuredAt = f.measurements
    .filter(m => MEASURED_STATUSES.includes(m.status) && live.some(o => o.published?.ref && sameReel(m.post_id, o.published.ref)))
    .map(m => m.measured_at ?? '')
    .filter(Boolean)
    .sort()
  return { at: measuredAt[0] ?? null, count: measuredAt.length }
}

/**
 * 算「交回选题」的计划：读到数之后建的、回看建议读成功、而且回看建议本身的日期（新西兰日期）晚于读到数那天。
 * 每周计划每天都会重存一份、沿用周一那份回看建议，只看计划建立时间会把「旧建议」当成「带上了这次的数」。
 * 用「晚于」不用「不早于」：同一天先出建议、后读到数时宁可判还没到时候，也不误判通。
 */
function plansFedAfter(f: LineFacts, measuredAt: string) {
  const measuredDay = nzDate(measuredAt) ?? ''
  return f.plans.filter(p =>
    Date.parse(p.created_at) >= Date.parse(measuredAt)
    && p.readback_read === 'ok'
    && p.readback_as_of !== null
    && p.readback_as_of > measuredDay)
}

export function judgeLearning(f: LineFacts, now: Date): SocialStationResult {
  const first = firstMeasuredAt(f, now)
  const fed = first.at ? plansFedAfter(f, first.at) : []
  const latest = f.plans[0] ?? null
  const evidence = {
    measured_posts: first.count,
    first_measured_on: nzDate(first.at),
    plans_with_readback: fed.length,
    latest_plan_readback: latest?.readback_read ?? null,
    latest_plan_readback_as_of: latest?.readback_as_of ?? null,
  }
  if (first.at === null) return station(6, 'break', '没有读到数的片，没东西可记', evidence)
  if (fed.length > 0) return station(6, 'pass', `${fed.length} 份每周计划带上了读到数之后的回看建议`, evidence)
  if (after(first.at, daysAgo(now, LEARNING_DUE_DAYS))) {
    return station(6, 'waiting', `读到数还不满 ${LEARNING_DUE_DAYS} 天，带上这次回看建议的每周计划还没到时候`, evidence)
  }
  return station(6, 'break', `读到数已经 ${LEARNING_DUE_DAYS} 天以上，之后排的每周计划没有带上这次的回看建议`, evidence)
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
