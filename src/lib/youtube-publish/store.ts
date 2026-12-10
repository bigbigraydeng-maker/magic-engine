/**
 * Database access for the YouTube publishing workflow: client channel config,
 * approved factory work orders (read-only), receipts, and one-time grants.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { isAssetOnly } from '@/lib/factory/deliverable'
import { isValidChannelId } from './oauth'
import type { GateResult } from './gates'
import { checkTopicAlignment } from '@/lib/factory/topic-alignment-store'
import { factoryVideoUrl } from '@/lib/factory/outlets'
import { shortsDescription, shortsTitle } from './shorts-copy'
import { musicIdOf, type GateOrderRow } from './gate-facts'
import type { RecentYouTubeMusic } from './gate-evidence'
import { TRAFFIC_ACTION_TYPE } from '@/lib/factory/publish/promote/types'
import { SCHEDULED_GRANT_KEY } from '@/lib/factory/publish/promote/scheduled-grant'

export type ReceiptStage = 'staging' | 'public_step'
export type ReceiptStatus = 'pending' | 'blocked' | 'staged' | 'dry_run_ok' | 'published' | 'failed'

export interface ReceiptRow {
  requestId: string
  clientId: string
  channelId: string
  stage: ReceiptStage
  status: ReceiptStatus
  reason?: string
  workOrderId?: string
  contentPostId?: string
  videoId?: string
  noPublish: boolean
  authorizationNonce?: string
  authorizedBy?: string
  detail?: Record<string, unknown>
}

export interface ApprovedWorkOrder {
  id: string
  videoUrl: string
  title: string
  description: string
}

export async function getClientChannelId(clientId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('youtube_channel_id')
    .eq('id', clientId)
    .maybeSingle()
  if (error) throw error
  const value = (data as { youtube_channel_id?: string | null } | null)?.youtube_channel_id
  return isValidChannelId(value) ? value : null
}

/** Raw onboarding target: null is the only state eligible for first-time binding. */
export async function readClientChannelTarget(clientId: string): Promise<
  { kind: 'missing' } | { kind: 'empty' } | { kind: 'configured'; channelId: string } | { kind: 'invalid' }
> {
  const { data, error } = await supabaseAdmin.from('clients').select('youtube_channel_id')
    .eq('id', clientId).maybeSingle()
  if (error) throw new Error('YouTube target lookup failed')
  if (!data) return { kind: 'missing' }
  if (data.youtube_channel_id === null) return { kind: 'empty' }
  return isValidChannelId(data.youtube_channel_id)
    ? { kind: 'configured', channelId: data.youtube_channel_id } : { kind: 'invalid' }
}

/** First-time binding only. A concurrent callback or administrator wins instead of being overwritten. */
export async function claimClientChannelTarget(clientId: string, channelId: string): Promise<boolean> {
  if (!isValidChannelId(channelId)) return false
  const { data, error } = await supabaseAdmin.from('clients')
    .update({ youtube_channel_id: channelId }).eq('id', clientId)
    .is('youtube_channel_id', null).select('id')
  if (error) throw new Error('YouTube target binding failed')
  return Array.isArray(data) && data.length === 1 && data[0]?.id === clientId
}

/** Work orders past review: approved, or already handed to the Facebook publisher (draft or public). */
export const REVIEWED_ORDER_STATUSES: ReadonlySet<string> = new Set(['approved', 'published'])

/**
 * Factory output only: a reviewed work order of this client whose video sits in the factory's own
 * storage (template renders and uploaded films alike). Read-only. Title and description come from
 * what the viewer sees, never from the internal `angle` note.
 */
export async function getApprovedWorkOrder(
  clientId: string,
  workOrderId: string,
): Promise<ApprovedWorkOrder | null> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, status, output, brief')
    .eq('id', workOrderId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  return data ? reviewedOrderForUpload(data as ReviewedOrderRow, process.env.NEXT_PUBLIC_SUPABASE_URL) : null
}

export interface ReviewedOrderRow {
  id: string
  status: string
  output: Record<string, unknown> | null
  brief: unknown
}

/** Pure: what may be uploaded for this work order, or null. */
export function reviewedOrderForUpload(row: ReviewedOrderRow, supabaseUrl: string | undefined): ApprovedWorkOrder | null {
  if (!REVIEWED_ORDER_STATUSES.has(row.status)) return null
  // asset_only material must never leave the factory, even if it was somehow marked approved.
  if (isAssetOnly(row.brief)) return null
  const videoUrl = factoryVideoUrlOf(row.output?.['video_path'], supabaseUrl)
  const title = shortsTitle(row.brief)
  if (!videoUrl || !title) return null
  return { id: row.id, videoUrl, title, description: shortsDescription(row.brief) }
}

/** Storage-relative factory path -> public URL. Full URLs pass through; the downloader enforces the host. */
function factoryVideoUrlOf(path: unknown, supabaseUrl: string | undefined): string | null {
  if (typeof path !== 'string' || !path.trim()) return null
  if (path.startsWith('https://')) return path
  if (path.includes('..') || path.startsWith('/') || /^[a-z]+:/i.test(path)) return null
  return supabaseUrl ? factoryVideoUrl(path, supabaseUrl) : null
}

/** Organic factory output only: a scheduled YouTube post with an https final video. Read-only. */
export async function getApprovedContentPost(
  clientId: string,
  contentPostId: string,
): Promise<ApprovedWorkOrder | null> {
  const { data, error } = await supabaseAdmin
    .from('content_posts')
    .select('id, status, title, caption, source_video_url, platforms')
    .eq('id', contentPostId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  if (!data || data.status !== 'scheduled') return null
  const row = data as { id: string; title: string | null; caption: string | null; source_video_url: string | null; platforms: string[] | null }
  const hasYouTubePlatform = (row.platforms ?? []).some((p) => ['youtube', 'youtube_shorts', 'youtube-shorts'].includes(p.toLowerCase()))
  if (!hasYouTubePlatform || !row.source_video_url?.startsWith('https://') || !row.title?.trim()) return null
  const alignment = await checkTopicAlignment(clientId, contentPostId)
  if (!alignment.ready) return null
  return { id: row.id, videoUrl: row.source_video_url, title: row.title.slice(0, 100), description: row.caption ?? '' }
}

export async function insertReceipt(r: ReceiptRow): Promise<void> {
  const { error } = await supabaseAdmin.from('youtube_publish_receipts').insert({
    request_id: r.requestId,
    client_id: r.clientId,
    channel_id: r.channelId,
    stage: r.stage,
    status: r.status,
    reason: r.reason ?? null,
    work_order_id: r.workOrderId ?? null,
    content_post_id: r.contentPostId ?? null,
    video_id: r.videoId ?? null,
    no_publish: r.noPublish,
    authorization_nonce: r.authorizationNonce ?? null,
    authorized_by: r.authorizedBy ?? null,
    detail: r.detail ?? {},
  })
  if (error) throw error
}

export interface StagedVideo {
  videoId: string
  channelId: string
  workOrderId: string | null
  thumbnailUrl: string | null
  gates: GateResult[]
}

export async function findStagedReceipt(
  clientId: string,
  match: { workOrderId: string } | { contentPostId: string } | { videoId: string },
): Promise<StagedVideo | null> {
  let q = supabaseAdmin
    .from('youtube_publish_receipts')
    .select('video_id, channel_id, work_order_id, detail')
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .eq('status', 'staged')
  q = 'workOrderId' in match
    ? q.eq('work_order_id', match.workOrderId)
    : 'contentPostId' in match
      ? q.eq('content_post_id', match.contentPostId)
      : q.eq('video_id', match.videoId)
  const { data, error } = await q.order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (error) throw error
  if (!data) return null
  const row = data as {
    video_id: string; channel_id: string; work_order_id: string | null
    detail: { gates?: GateResult[]; thumbnailUrl?: string | null } | null
  }
  return {
    videoId: row.video_id,
    channelId: row.channel_id,
    workOrderId: row.work_order_id,
    thumbnailUrl: row.detail?.thumbnailUrl ?? null,
    gates: row.detail?.gates ?? [],
  }
}

/** The Facebook promote record of one film, read back by name: the click claim and any week-card schedule claim. */
export interface PromoteClickRecord {
  auth: Record<string, unknown> | null
  scheduled: Record<string, unknown> | null
}

const objOrNull = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/**
 * Where the Facebook go-public action keeps a click's claim and a week-card schedule's grant in the promote record.
 * The cross-module test runs the real Facebook action and reads its stored record through these same keys.
 */
export const PROMOTE_AUTH_KEY = 'promote_authorization'
export const SCHEDULED_GO_PUBLIC_KEY = SCHEDULED_GRANT_KEY

/** Read-only; selects only those two JSON fields of the film's promote record(s). */
export async function readPromoteClickRecords(clientId: string, workOrderId: string): Promise<PromoteClickRecord[]> {
  const { data, error } = await supabaseAdmin
    .from('flywheel_actions')
    .select(`auth:payload->${PROMOTE_AUTH_KEY}, scheduled:payload->${SCHEDULED_GO_PUBLIC_KEY}`)
    .eq('client_id', clientId)
    .eq('action_type', TRAFFIC_ACTION_TYPE)
    .eq('payload->>work_order_id', workOrderId)
  if (error) throw error
  const rows = Array.isArray(data) ? (data as unknown[]) : []
  return rows.map((r) => ({ auth: objOrNull(objOrNull(r)?.['auth']), scheduled: objOrNull(objOrNull(r)?.['scheduled']) }))
}

/** The review data the seven gates are built from. Read-only; null if not this client's order. */
export async function getGateOrderRow(clientId: string, workOrderId: string): Promise<GateOrderRow | null> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .select('output, review_ref, brief')
    .eq('id', workOrderId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  return data ? (data as GateOrderRow) : null
}

/** The client's own website domain (fact-source gate). */
export async function getClientDomain(clientId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('clients').select('domain').eq('id', clientId).maybeSingle()
  if (error) throw error
  const domain = (data as { domain?: string | null } | null)?.domain
  return typeof domain === 'string' && domain.trim() ? domain.trim() : null
}

/** Background tracks of this client's videos made public on YouTube since `sinceIso`. */
export async function recentYouTubeMusic(clientId: string, sinceIso: string): Promise<RecentYouTubeMusic[]> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select('video_id, work_order_id, created_at')
    .eq('client_id', clientId)
    .eq('stage', 'public_step')
    .eq('status', 'published')
    .gte('created_at', sinceIso)
  if (error) throw error
  const rows = (data ?? []) as Array<{ video_id: string | null; work_order_id: string | null; created_at: string }>
  const orderIds = [...new Set(rows.map((r) => r.work_order_id).filter((id): id is string => Boolean(id)))]
  const music = new Map<string, string | null>()
  if (orderIds.length > 0) {
    const res = await supabaseAdmin.from('content_work_orders').select('id, brief').eq('client_id', clientId).in('id', orderIds)
    if (res.error) throw res.error
    for (const o of (res.data ?? []) as Array<{ id: string; brief: unknown }>) music.set(o.id, musicIdOf(o.brief))
  }
  return rows.map((r) => ({
    videoId: r.video_id ?? 'unknown',
    musicId: r.work_order_id ? music.get(r.work_order_id) ?? null : null,
    publishedAt: r.created_at,
  }))
}

/**
 * True if another upload for this work order must not start: something is staged, a failed attempt
 * left a video on the channel, or the newest attempt is still `pending` (crashed or in flight).
 * A definite failure with no video (e.g. quota) is superseded by its `failed` row, so a retry works.
 */
export async function hasStagingAttempt(
  clientId: string,
  source: { workOrderId: string } | { contentPostId: string },
): Promise<boolean> {
  const base = supabaseAdmin
    .from('youtube_publish_receipts')
    .select('status, video_id, created_at')
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .in('status', ['pending', 'staged', 'failed'])
    .order('created_at', { ascending: false })
  const { data, error } = await ('workOrderId' in source
    ? base.eq('work_order_id', source.workOrderId)
    : base.eq('content_post_id', source.contentPostId))
  if (error) throw error
  const rows = (data ?? []) as Array<{ status: string; video_id: string | null }>
  if (rows.some((r) => r.status === 'staged' || (r.status === 'failed' && r.video_id))) return true
  return rows[0]?.status === 'pending'
}

export interface StagingOutcome {
  status: string
  reason: string | null
  detail: Record<string, unknown> | null
}

/** The newest private-upload attempt of this work order, whatever its outcome, or null if none. Read-only. */
export async function latestStagingReceipt(clientId: string, workOrderId: string): Promise<StagingOutcome | null> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select('status, reason, detail')
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .eq('work_order_id', workOrderId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  const r = data as { status?: unknown; reason?: unknown; detail?: unknown } | null
  if (!r || typeof r.status !== 'string') return null
  const detail = r.detail && typeof r.detail === 'object' && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : null
  return { status: r.status, reason: typeof r.reason === 'string' ? r.reason : null, detail }
}

export async function insertAuthorization(a: {
  nonce: string
  clientId: string
  channelId: string
  videoId: string
  grantedBy: string
  grantedAt: string
}): Promise<void> {
  const { error } = await supabaseAdmin.from('youtube_publish_authorizations').insert({
    nonce: a.nonce,
    client_id: a.clientId,
    channel_id: a.channelId,
    video_id: a.videoId,
    granted_by: a.grantedBy,
    granted_at: a.grantedAt,
  })
  if (error) throw error
}

/** Atomic one-time consume: returns the grant only for the first caller. */
export async function consumeAuthorization(
  nonce: string,
  clientId: string,
): Promise<{ clientId: string; channelId: string; videoId: string; grantedBy: string; grantedAt: string } | null> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_authorizations')
    .update({ consumed_at: new Date().toISOString() })
    .eq('nonce', nonce)
    .eq('client_id', clientId)
    .is('consumed_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('client_id, channel_id, video_id, granted_by, granted_at')
    .maybeSingle()
  if (error) throw error
  if (!data) return null
  const r = data as { client_id: string; channel_id: string; video_id: string; granted_by: string; granted_at: string }
  return { clientId: r.client_id, channelId: r.channel_id, videoId: r.video_id, grantedBy: r.granted_by, grantedAt: r.granted_at }
}

export interface LatestYouTubeResult {
  workOrderId: string
  stage: string
  status: string
  reason: string | null
  videoId: string | null
  detail: Record<string, unknown> | null
  createdAt: string
}

/** Newest YouTube receipt per work order (for the person who clicked go-public). Read-only. */
export async function latestYouTubeResults(clientId: string, workOrderIds: string[]): Promise<LatestYouTubeResult[]> {
  if (workOrderIds.length === 0) return []
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select('work_order_id, stage, status, reason, video_id, detail, created_at')
    .eq('client_id', clientId)
    .in('work_order_id', workOrderIds)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw error
  return newestPerWorkOrder(data)
}

type ReceiptReadRow = { work_order_id: string; stage: string; status: string; reason: string | null; video_id: string | null; detail: Record<string, unknown> | null; created_at: string }

/** Rows ordered newest first -> the first (newest) one per work order. */
function newestPerWorkOrder(data: unknown): LatestYouTubeResult[] {
  const seen = new Set<string>()
  const out: LatestYouTubeResult[] = []
  for (const r of (Array.isArray(data) ? data : []) as ReceiptReadRow[]) {
    if (!r.work_order_id || seen.has(r.work_order_id)) continue
    seen.add(r.work_order_id)
    out.push({ workOrderId: r.work_order_id, stage: r.stage, status: r.status, reason: r.reason, videoId: r.video_id, detail: r.detail, createdAt: r.created_at })
  }
  return out
}

export interface RecentYouTubeResult extends LatestYouTubeResult {
  /** The film's Shorts title, or null when it cannot be read. */
  title: string | null
}

/**
 * Newest YouTube receipt per work order of this client since `sinceIso`, newest first, with each film's Shorts
 * title — so the go-public result stays visible after the film has left the week card's list. Read-only.
 */
export async function recentYouTubeResults(clientId: string, sinceIso: string, max = 20): Promise<RecentYouTubeResult[]> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select('work_order_id, stage, status, reason, video_id, detail, created_at')
    .eq('client_id', clientId)
    .gte('created_at', sinceIso)
    .not('work_order_id', 'is', null)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw error
  const newest = newestPerWorkOrder(data).slice(0, max)
  if (newest.length === 0) return []
  const { data: orders, error: orderError } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, brief')
    .eq('client_id', clientId)
    .in('id', newest.map((r) => r.workOrderId))
  if (orderError) throw orderError
  const titles = new Map(((orders ?? []) as Array<{ id: string; brief: unknown }>).map((o) => [o.id, shortsTitle(o.brief)]))
  return newest.map((r) => ({ ...r, title: titles.get(r.workOrderId) ?? null }))
}

/**
 * Every YouTube receipt of these films (both stages), newest first, as the morning auto-stage needs them to tell
 * "has a private copy / upload running / can try again". Narrow columns, read-only.
 */
export async function receiptFactsFor(
  clientId: string,
  workOrderIds: string[],
): Promise<Array<{ workOrderId: string; stage: string; status: string; videoId: string | null; createdAt: string }>> {
  if (workOrderIds.length === 0) return []
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select('work_order_id, stage, status, video_id, created_at')
    .eq('client_id', clientId)
    .in('work_order_id', workOrderIds)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw error
  return ((data ?? []) as Array<{ work_order_id: string | null; stage: string; status: string; video_id: string | null; created_at: string }>)
    .flatMap((r) => (r.work_order_id ? [{ workOrderId: r.work_order_id, stage: r.stage, status: r.status, videoId: r.video_id, createdAt: r.created_at }] : []))
}
