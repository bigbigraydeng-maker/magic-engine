/**
 * 社媒线六站自测 · 从库里读事实（只读，点名列，不读任何授权内容）。考卷 §5。
 *
 * - 考哪些客户：开着「每周社媒循环」的客户（复用 listWeeklyLoopClients，跟每周出稿、每周回看同一个口径）。
 * - 连接记录：复用设置页那个窄读取（listSocialConnectionFacts，只选非密钥列）；本文件自己不碰连接表。
 * - 只用 select；不写、不改、不删任何表。护栏测试钉住这一条。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { projectFactoryConfig } from '@/lib/factory/client-config'
import type { SocialConnectionFact } from '@/lib/platform-oauth/social-onboarding'
import { readSocialAgentSettings } from '@/lib/social/recipe/tier-defaults'
import { cadenceFromConfig } from '@/lib/social/week-pack/cadence'
import { listWeeklyLoopClients } from '@/lib/social/weekly-loop/run-deps'
import { WEEKLY_SLOT_PLAN_KIND } from '@/lib/social/weekly-plan/types'
import {
  LEARNING_LOOKBACK_DAYS,
  LOOKBACK_DAYS,
  MEASUREMENT_READ_CAP,
  MEASURE_WINDOW_HOURS,
  ORDER_READ_CAP,
  PLAN_READ_CAP,
  PUBLIC_ORDER_READ_CAP,
  STORY_READ_CAP,
  daysAgo,
} from './exam'
import { isRecord, parseMeasurement, parseOrder, parsePlan, type LineFacts, type OrderFact } from './facts'

export interface LoaderOptions {
  /** 连接记录的窄读取（生产用 listSocialConnectionFacts） */
  loadConnections(clientId: string): Promise<SocialConnectionFact[]>
  /** Instagram 原生授权开没开（生产用 getInstagramConfig，只看环境变量有没有配） */
  instagramAvailable: boolean
}

export const CLIENT_COLUMNS = 'id, name, instagram_handle, facebook_page_url, tiktok_handle, youtube_channel_id, factory_config, publishing_calendar_config'
export const ORDER_COLUMNS = 'id, status, created_at, angle_source, output, review_ref, published_ref'

type Rows = { data: unknown; error: { message: string } | null }

function rowsOf(label: string, res: Rows): unknown[] {
  if (res.error) throw new Error(`${label}_read_failed: ${res.error.message}`)
  return Array.isArray(res.data) ? res.data : []
}

function textOf(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null
}

/** 开着每周社媒循环的客户编号。 */
export async function listExamClients(db: SupabaseClient): Promise<string[]> {
  return (await listWeeklyLoopClients(db)).map(c => c.id)
}

async function readClient(db: SupabaseClient, clientId: string) {
  const { data, error } = await db.from('clients').select(CLIENT_COLUMNS).eq('id', clientId).maybeSingle()
  if (error) throw new Error(`client_read_failed: ${error.message}`)
  if (!isRecord(data)) throw new Error('client_read_failed: not found')
  const factory = projectFactoryConfig(data.factory_config)
  // 跟每周出稿的分发（cloud-social-weekly-draft.ts 的 planFanOut）同一套判断：开着社媒 agent 就每天跑，否则只在出草稿日排。
  const calendar = data.publishing_calendar_config ?? null
  return {
    name: textOf(data.name) ?? clientId,
    autoOrder: factory.auto_order_enabled,
    cadence: { daily: readSocialAgentSettings(calendar, null).enabled, draft_weekday: cadenceFromConfig(calendar).draftWeekday },
    social: {
      instagram_handle: textOf(data.instagram_handle),
      facebook_page_url: textOf(data.facebook_page_url),
      tiktok_handle: textOf(data.tiktok_handle),
      youtubeChannelId: textOf(data.youtube_channel_id),
      facebookPublishPageId: factory.publish_target?.platform === 'facebook' ? factory.publish_target.page_id : null,
    },
  }
}

async function readPlans(db: SupabaseClient, clientId: string, since: string) {
  const res = await db
    .from('social_plans')
    .select('id, created_at, plan_data')
    .eq('client_id', clientId)
    .eq('platform', 'facebook')
    .eq('plan_data->>planKind', WEEKLY_SLOT_PLAN_KIND)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(PLAN_READ_CAP)
  return rowsOf('plans', res).map(parsePlan).filter(p => p !== null)
}

async function readOrders(db: SupabaseClient, clientId: string, since: string): Promise<{ orders: OrderFact[]; truncated: boolean }> {
  const res = await db
    .from('content_work_orders')
    .select(ORDER_COLUMNS)
    .eq('client_id', clientId)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(ORDER_READ_CAP + 1)
  const rows = rowsOf('orders', res)
  return { orders: rows.slice(0, ORDER_READ_CAP).map(parseOrder).filter(o => o !== null), truncated: rows.length > ORDER_READ_CAP }
}

async function readPublicOrders(db: SupabaseClient, clientId: string): Promise<OrderFact[]> {
  const res = await db
    .from('content_work_orders')
    .select(ORDER_COLUMNS)
    .eq('client_id', clientId)
    .eq('published_ref->>video_state', 'PUBLISHED')
    .order('updated_at', { ascending: false })
    .limit(PUBLIC_ORDER_READ_CAP)
  return rowsOf('public_orders', res).map(parseOrder).filter(o => o !== null)
}

async function readMeasurements(db: SupabaseClient, clientId: string, since: string) {
  const res = await db
    .from('social_post_measurement_receipts')
    .select('post_id, status, measured_at')
    .eq('client_id', clientId)
    .eq('window_hours', MEASURE_WINDOW_HOURS)
    .gte('created_at', since)
    .limit(MEASUREMENT_READ_CAP)
  return rowsOf('measurements', res).map(parseMeasurement).filter(m => m !== null)
}

async function readStories(db: SupabaseClient, clientId: string, since: string) {
  const res = await db
    .from('story_items')
    .select('channel, sent_at')
    .eq('client_id', clientId)
    .eq('status', 'SENT')
    .order('sent_at', { ascending: false })
    .limit(STORY_READ_CAP)
  const sent = rowsOf('stories', res)
    .map(r => (isRecord(r) && textOf(r.channel)?.startsWith('facebook') ? textOf(r.sent_at) : null))
    .filter((at): at is string => at !== null)
  return { sent_in_window: sent.filter(at => Date.parse(at) >= Date.parse(since)).length, last_sent_at: sent[0] ?? null }
}

/**
 * 某张表里这个客户最近一次的时间。只认「现在以前」的：排到将来的（还没到点的排期）和空值都不算「最近一次真发出去」。
 * （SQL 里空值跟任何时间比较都不成立，lte 一并把空值排除掉。）
 */
async function readLatest(db: SupabaseClient, label: string, table: string, column: string, filters: Record<string, string | boolean>, clientId: string, now: Date): Promise<string | null> {
  let q = db.from(table).select(column).eq('client_id', clientId)
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v)
  const res = await q.lte(column, now.toISOString()).order(column, { ascending: false }).limit(1)
  const row = rowsOf(label, res)[0]
  return isRecord(row) ? textOf(row[column]) : null
}

/**
 * YouTube 公开回执（status published + no_publish false = 读回是公开，只有公开那一步会写）。
 * 窗口里的条数只认带授权人的（经人点头）；「最近一次」跟其它平台一样只认现在以前的。
 */
const YOUTUBE_READ_CAP = 200

async function readYouTube(db: SupabaseClient, clientId: string, since: string, now: Date): Promise<LineFacts['youtube']> {
  const res = await db
    .from('youtube_publish_receipts')
    .select('created_at, authorized_by')
    .eq('client_id', clientId)
    .eq('status', 'published')
    .eq('no_publish', false)
    .lte('created_at', now.toISOString())
    .order('created_at', { ascending: false })
    .limit(YOUTUBE_READ_CAP)
  const rows = rowsOf('youtube_receipts', res).filter(isRecord)
  const inWindow = rows.filter(r => textOf(r.authorized_by) && Date.parse(textOf(r.created_at) ?? '') >= Date.parse(since))
  return { last_published_at: textOf(rows[0]?.created_at) ?? null, published_in_window: inWindow.length }
}

/** 一个客户的全部事实。任何一张表读不到就抛（自测这一步重跑），不当成「没有记录」。 */
export async function loadLineFacts(db: SupabaseClient, clientId: string, now: Date, opts: LoaderOptions): Promise<LineFacts> {
  const since = daysAgo(now, LOOKBACK_DAYS)
  const measureSince = daysAgo(now, LEARNING_LOOKBACK_DAYS)
  const [client, plans, recent, publicOrders, measurements, stories, dailyPlanLast, youtubeLast, connections] = await Promise.all([
    readClient(db, clientId),
    readPlans(db, clientId, since),
    readOrders(db, clientId, since),
    readPublicOrders(db, clientId),
    readMeasurements(db, clientId, measureSince),
    readStories(db, clientId, since),
    readLatest(db, 'daily_plan_posts', 'daily_plan_auto_publish_attempts', 'scheduled_publish_time', { status: 'published' }, clientId, now),
    readYouTube(db, clientId, since, now),
    opts.loadConnections(clientId),
  ])
  return {
    client_id: clientId,
    client_name: client.name,
    plans,
    orders: recent.orders,
    orders_truncated: recent.truncated,
    public_orders: publicOrders,
    measurements,
    factory_auto_order: client.autoOrder,
    stories,
    daily_plan_posts: { last_published_at: dailyPlanLast },
    youtube: youtubeLast,
    social_facts: client.social,
    connections,
    instagram_available: opts.instagramAvailable,
    plan_cadence: client.cadence,
  }
}
