/**
 * 社媒总管 · 从 ME 自己的库里读一个客户今天早上要说的事实（只读，点名列，不读任何授权内容）。
 *
 * 每一块单独读、单独兜底：哪块读不到就记 'unread'，消息里如实说「没读到」，不当成 0 条或「没事」，
 * 也不连累别的块。
 *   - 几条片等审：content_work_orders 里状态是 in_review 的成片条数；素材（asset_only）不发布、也批不了，不算（跟审核页同一个口径）。
 *     谁审看客户开没开 AI 审片
 *   - 下一张周卡：复用今日待办的读法（loadHandledWeekPacks），点过同意 / 选了先不发 / 还开着
 *   - 周卡上的片：复用周卡自己的片单（loadTargetWeekReels），再读这些片的 YouTube 回执
 *   - 昨天到点的片：过去 24 小时「到点自动公开」那类 YouTube 回执，YouTube 跟没跟、为什么
 * 授权通没通不在这里读：用社媒自测四平台体检里 YouTube 那个词（连接表整轮只读一次）。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { aiReviewEnabled } from '@/lib/factory/ai-review-switch'
import { loadHandledWeekPacks } from '@/lib/pm-todo/week-pack-items'
import { addCalendarDays, cadenceFromConfig, isoDate, nzDateKey, targetWeek } from '@/lib/social/week-pack/cadence'
import { weekPackSubject } from '@/lib/social/week-pack/facts'
import { loadTargetWeekReels } from '@/lib/social/week-pack/load'
import { reelTitle } from '@/lib/social/week-pack/manifest'
import { reelCardMode, weeklyPackApprovalEnabled, type WeekPackEnv } from '@/lib/social/week-pack/switches'
import { receiptText } from '@/lib/youtube-publish/receipt-text'
import { readImagePostAutoAuthorize } from '@/lib/campaign/daily-plan-auto-authorize-rules'
import { AUTO_PUBLISH_RUN_JOB, imagePostIssues } from '@/lib/campaign/daily-plan-auto-authorize-notice'
import { filmFrom, type FilmReceipt } from './films'
import { imagePostsHref, reviewHref, weekCardHref } from './links'
import type { StewardClientFacts, StewardHourRun, StewardImagePosts, StewardInput, StewardWeekCard, StewardYouTube } from './types'

/** 等审的片最多数到这么多，再多就写「50 条以上」。 */
export const REVIEW_COUNT_CAP = 50
const RECEIPT_READ_CAP = 500
const RECEIPT_COLUMNS = 'work_order_id, stage, status, reason, video_id, detail, created_at'
/** 到点公开在傍晚，总管第二天早上推：往回看 24 小时正好盖住昨天那一次。 */
export const HOUR_RUN_WINDOW_MS = 24 * 60 * 60 * 1000
/** 图文每小时那一轮在 :20 跑，总管 07:25 推：往回看 2 小时取最近跑完的一轮（07:20 那轮没跑完就用 06:20 的）。 */
export const IMAGE_RUN_WINDOW_MS = 2 * 60 * 60 * 1000

interface ClientConfig {
  channelBound: boolean
  aiReview: boolean
  config: unknown
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200)

async function readClientConfig(db: SupabaseClient, clientId: string): Promise<ClientConfig> {
  const { data, error } = await db.from('clients').select('youtube_channel_id, publishing_calendar_config, factory_config').eq('id', clientId).maybeSingle()
  if (error) throw new Error(`client_read_failed: ${error.message}`)
  const row = rec(data)
  const channel = typeof row?.['youtube_channel_id'] === 'string' ? row['youtube_channel_id'].trim() : ''
  return { channelBound: channel !== '', aiReview: aiReviewEnabled(row?.['factory_config']), config: row?.['publishing_calendar_config'] ?? null }
}

async function readReview(db: SupabaseClient, clientId: string, aiReview: boolean): Promise<StewardClientFacts['review']> {
  const { data, error } = await db
    .from('content_work_orders')
    .select('id')
    .eq('client_id', clientId)
    .eq('status', 'in_review')
    // 在查询里就去掉素材，免得素材先把条数上限占满。没写交付类型的是成片。
    .or('brief->remotion->>deliverable.is.null,brief->remotion->>deliverable.neq.asset_only')
    .limit(REVIEW_COUNT_CAP + 1)
  if (error) throw new Error(`review_read_failed: ${error.message}`)
  const n = Array.isArray(data) ? data.length : 0
  return { pending: Math.min(n, REVIEW_COUNT_CAP), capped: n > REVIEW_COUNT_CAP, href: reviewHref(clientId), by: aiReview ? 'agent' : 'pm' }
}

/** 下一张周卡：该哪天点，点没点。 */
async function readWeekCard(db: SupabaseClient, clientId: string, config: unknown, now: Date, env: WeekPackEnv): Promise<StewardWeekCard | 'unread'> {
  if (!weeklyPackApprovalEnabled(env)) return { state: 'off' }
  const handled = await loadHandledWeekPacks(db, [clientId], now)
  if (handled === 'unread') return 'unread'
  const week = targetWeek(now)
  const subject = weekPackSubject(clientId, week.weekStart)
  const mine = handled.find((h) => h.clientId === clientId && h.subjectKey === subject)
  const approveWeekday = cadenceFromConfig(config).approveWeekday
  const [y, m, d] = week.weekStart.split('-').map(Number)
  // 周卡在它那一周开始前的那个「批卡日」点：周一开始的一周，周五批 = 提前 3 天。
  const approveOn = isoDate(addCalendarDays(y, m, d, -(8 - approveWeekday)))
  const state = mine?.status === 'authorized' ? 'agreed' : mine?.status === 'denied' ? 'declined' : 'open'
  return { state, week_start: week.weekStart, week_end: week.weekEnd, approve_on: approveOn, approve_weekday: approveWeekday, href: weekCardHref(clientId) }
}

async function readFilmReceipts(db: SupabaseClient, clientId: string, ids: string[]): Promise<Map<string, FilmReceipt[]>> {
  const byFilm = new Map<string, FilmReceipt[]>(ids.map((id) => [id, []]))
  if (ids.length === 0) return byFilm
  const { data, error } = await db
    .from('youtube_publish_receipts')
    .select(RECEIPT_COLUMNS)
    .eq('client_id', clientId)
    .in('work_order_id', ids)
    .order('created_at', { ascending: false })
    .limit(RECEIPT_READ_CAP)
  if (error) throw new Error(`youtube_receipts_read_failed: ${error.message}`)
  for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
    const list = typeof row['work_order_id'] === 'string' ? byFilm.get(row['work_order_id']) : undefined
    if (!list || typeof row['stage'] !== 'string' || typeof row['status'] !== 'string' || typeof row['created_at'] !== 'string') continue
    list.push({
      stage: row['stage'],
      status: row['status'],
      reason: typeof row['reason'] === 'string' ? row['reason'] : null,
      video_id: typeof row['video_id'] === 'string' ? row['video_id'] : null,
      detail: rec(row['detail']),
      created_at: row['created_at'],
    })
  }
  return byFilm
}

/** 只看「到点自动公开」那一类 YouTube 回执：周卡点过头的（标着 week_card），或没点头、到点没跟的。 */
function isHourRun(row: Record<string, unknown>): boolean {
  if (row['stage'] !== 'public_step') return false
  return rec(row['detail'])?.['authorizationBasis'] === 'week_card' || row['reason'] === 'scheduled_no_click'
}

/** 过去 24 小时到点自动公开的片，YouTube 跟没跟、为什么（每条片只取最新一条）。 */
async function readHourRuns(db: SupabaseClient, clientId: string, now: Date): Promise<StewardHourRun[]> {
  const since = new Date(now.getTime() - HOUR_RUN_WINDOW_MS).toISOString()
  const { data, error } = await db
    .from('youtube_publish_receipts')
    .select(RECEIPT_COLUMNS)
    .eq('client_id', clientId)
    .eq('stage', 'public_step')
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(RECEIPT_READ_CAP)
  if (error) throw new Error(`youtube_hour_runs_read_failed: ${error.message}`)
  const newest = new Map<string, Record<string, unknown>>()
  for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
    const id = row['work_order_id']
    if (typeof id === 'string' && isHourRun(row) && !newest.has(id)) newest.set(id, row)
  }
  if (newest.size === 0) return []
  const titles = await readCardTitles(db, clientId, [...newest.keys()])
  return [...newest.entries()].map(([id, row]) => ({
    work_order_id: id,
    title: titles.get(id) ?? null,
    followed: row['status'] === 'published',
    text: receiptText({ stage: 'public_step', status: String(row['status']), reason: typeof row['reason'] === 'string' ? row['reason'] : null, detail: rec(row['detail']) }),
    at: String(row['created_at']),
  }))
}

/** 片名跟周卡上写的一样（同一个 reelTitle），PM 才认得出是哪条。 */
async function readCardTitles(db: SupabaseClient, clientId: string, ids: string[]): Promise<Map<string, string>> {
  const { data, error } = await db.from('content_work_orders').select('id, angle').eq('client_id', clientId).in('id', ids)
  if (error) return new Map() // 片名只是方便认出是哪条，读不到不影响结果那句话
  const out = new Map<string, string>()
  for (const row of (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>) {
    const title = reelTitle(row['angle'])
    if (typeof row['id'] === 'string' && title) out.set(row['id'], title)
  }
  return out
}

/** 周卡上每条片在 YouTube 走到哪了。没绑频道 = 这个客户没开 YouTube。 */
async function readYouTube(db: SupabaseClient, input: StewardInput, channelBound: boolean, now: Date, env: WeekPackEnv): Promise<StewardYouTube | 'unread'> {
  if (!channelBound) return { state: 'no_channel' }
  const { reels } = await loadTargetWeekReels(db, input.client_id, now)
  if (reels.read_state !== 'ok') return 'unread'
  const receipts = await readFilmReceipts(db, input.client_id, reels.items.map((r) => r.work_order_id))
  const films = reels.items.map((r) =>
    filmFrom({ work_order_id: r.work_order_id, title: r.title, scheduled_on: r.scheduled_at_iso?.slice(0, 10) ?? null }, receipts.get(r.work_order_id) ?? []),
  )
  const hourRuns = await orUnread('youtube_hour_runs', () => readHourRuns(db, input.client_id, now))
  return { state: 'on', connected: input.youtube_connected, card_mode: reelCardMode(env), films, truncated: reels.truncated, hour_runs: hourRuns }
}

/** 图文常设授权开着时：最近一轮每小时自动发布里要人动手的。没跑过、读不到 = 'unread'，不当成没事。 */
async function readImagePosts(db: SupabaseClient, clientId: string, config: unknown, now: Date): Promise<StewardImagePosts> {
  if (!readImagePostAutoAuthorize(config).enabled) return { state: 'off' }
  const { data, error } = await db
    .from('cron_run_logs')
    .select('summary, started_at, finished_at')
    .eq('job_name', AUTO_PUBLISH_RUN_JOB)
    .gte('started_at', new Date(now.getTime() - IMAGE_RUN_WINDOW_MS).toISOString())
    .order('started_at', { ascending: false })
    .limit(3)
  if (error) throw new Error(`image_post_run_read_failed: ${error.message}`)
  const row = (Array.isArray(data) ? data : []).map(rec).find((r) => typeof r?.['finished_at'] === 'string') ?? null
  if (!row) throw new Error('image_post_run_missing')
  // 昨天起结局是「不确定发没发 / 发不出去 / 错过」的日子：每小时记录只看今天往后，昨晚那条不确定的要从这里来。
  const since = nzDateKey(new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString())
  const { data: attempts, error: attemptsError } = await db
    .from('daily_plan_auto_publish_attempts')
    .select('plan_id, date, status')
    .eq('client_id', clientId)
    .in('status', ['unknown_outcome', 'failed_final', 'missed_window'])
    .gte('date', since)
    .limit(100)
  if (attemptsError) throw new Error(`image_post_attempts_read_failed: ${attemptsError.message}`)
  const found = imagePostIssues(row['summary'], clientId, nzDateKey(now.toISOString()), attempts ?? [], since)
  return { state: 'on', practice: found.practice, issues: found.issues, href: imagePostsHref(clientId) }
}

async function orUnread<T>(label: string, read: () => Promise<T | 'unread'>): Promise<T | 'unread'> {
  try {
    return await read()
  } catch (err) {
    console.error(`[social-steward] ${label} unread`, errText(err))
    return 'unread'
  }
}

/** 一个客户今天早上的事实。永远不抛：读不到的那块是 'unread'。 */
export async function loadStewardFacts(db: SupabaseClient, input: StewardInput, now: Date, env: WeekPackEnv): Promise<StewardClientFacts> {
  const config = await orUnread('client', () => readClientConfig(db, input.client_id))
  const [review, weekCard, youtube, imagePosts] = await Promise.all([
    // 客户设置读不到就不知道该谁审，整块记「读不到」，不猜。
    config === 'unread' ? Promise.resolve('unread' as const) : orUnread('review', () => readReview(db, input.client_id, config.aiReview)),
    config === 'unread' ? Promise.resolve('unread' as const) : orUnread('week_card', () => readWeekCard(db, input.client_id, config.config, now, env)),
    config === 'unread' ? Promise.resolve('unread' as const) : orUnread('youtube', () => readYouTube(db, input, config.channelBound, now, env)),
    config === 'unread' ? Promise.resolve('unread' as const) : orUnread('image_posts', () => readImagePosts(db, input.client_id, config.config, now)),
  ])
  return {
    client_id: input.client_id,
    client_name: input.client_name,
    review,
    week_card: weekCard,
    youtube,
    image_posts: imagePosts,
    platform_asks: input.platform_asks,
    broken_station: input.broken_station,
  }
}
