/**
 * The documentary link of a private Short: the one step between the private upload and going public that only a
 * person can do (YouTube Studio's "related video"; the API can neither set nor read it).
 *
 * - `linkTasks` turns this client's private uploads into manual tasks, each with what / how / href (the Studio
 *   page of that Short), shown on the week card and served to the window that does the linking.
 * - `recordLongVideoLink` stores what that person did — who, when, which episode, what they read back after
 *   saving — on the private upload's own receipt, bound to that YouTube video id. It only accepts the episode the
 *   Short's title matches (documentary.ts), and only once per upload. The public step's long-video gate reads it.
 *
 * Writes go through ME's admin endpoint only (api/clients/[id]/youtube/long-video-link). Nothing here touches
 * YouTube; nothing client-specific lives here.
 */

import { supabaseAdmin } from '@/lib/supabase'
import {
  documentaryEpisodesFrom,
  matchDocumentary,
  studioEditUrl,
  type DocumentaryEpisode,
  type DocumentaryMatch,
} from './documentary'
import type { LinkReadbackMethod, LongVideoLink } from './gate-evidence'

const LINK_KEY = 'long_video_link'
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const CLOCK_SKEW_MS = 2 * 60 * 1000
const METHODS: readonly LinkReadbackMethod[] = ['studio_reload', 'shorts_page']

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

function text(v: unknown, max: number): string | null {
  return typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null
}

function isoTime(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null
  const t = Date.parse(v)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** A stored link record, read strictly: anything malformed reads as "not linked". */
export function longVideoLinkFrom(value: unknown): LongVideoLink | null {
  const r = rec(value)
  const back = rec(r?.['readback'])
  if (!r || !back) return null
  const method = back['method']
  const out = {
    episodeKey: text(r['episodeKey'], 100),
    url: text(r['url'], 200),
    linkedBy: text(r['linkedBy'], 200),
    linkedAt: isoTime(r['linkedAt']),
    recordedBy: text(r['recordedBy'], 200),
    recordedAt: isoTime(r['recordedAt']),
    observedText: text(back['observedText'], 500),
    observedAt: isoTime(back['observedAt']),
  }
  if (Object.values(out).some((v) => v === null) || !METHODS.includes(method as LinkReadbackMethod)) return null
  const screenshotUrl = text(r['screenshotUrl'], 2048)
  return {
    episodeKey: out.episodeKey!, url: out.url!, linkedBy: out.linkedBy!, linkedAt: out.linkedAt!,
    recordedBy: out.recordedBy!, recordedAt: out.recordedAt!,
    readback: { method: method as LinkReadbackMethod, observedText: out.observedText!, observedAt: out.observedAt! },
    ...(screenshotUrl ? { screenshotUrl } : {}),
  }
}

/** What the admin endpoint accepts: the person's own account of the Studio step. */
export interface LinkInput {
  videoId: string
  episodeKey: string
  linkedBy: string
  linkedAt: string
  readback: { method: LinkReadbackMethod; observedText: string; observedAt: string }
  screenshotUrl?: string
}

export function parseLinkInput(body: unknown, now: Date): { ok: true; input: LinkInput } | { ok: false; error: string } {
  const b = rec(body)
  const back = rec(b?.['readback'])
  const videoId = typeof b?.['videoId'] === 'string' && VIDEO_ID.test(b['videoId']) ? b['videoId'] : null
  const episodeKey = text(b?.['episodeKey'], 100)
  const linkedBy = text(b?.['linkedBy'], 200)
  const linkedAt = isoTime(b?.['linkedAt'])
  const method = back?.['method']
  const observedText = text(back?.['observedText'], 500)
  const observedAt = isoTime(back?.['observedAt'])
  if (!videoId || !episodeKey || !linkedBy || !linkedAt || !observedText || !observedAt || !METHODS.includes(method as LinkReadbackMethod)) {
    return { ok: false, error: 'Provide videoId, episodeKey, linkedBy, linkedAt (ISO), readback {method: studio_reload|shorts_page, observedText, observedAt (ISO)}' }
  }
  const latest = now.getTime() + CLOCK_SKEW_MS
  if (Date.parse(linkedAt) > latest || Date.parse(observedAt) > latest) return { ok: false, error: 'linkedAt / observedAt is in the future' }
  if (Date.parse(observedAt) < Date.parse(linkedAt)) return { ok: false, error: 'the read-back must come after the link was saved' }
  let screenshotUrl: string | undefined
  if (b?.['screenshotUrl'] !== undefined) {
    const s = text(b['screenshotUrl'], 2048)
    if (!s || !s.startsWith('https://')) return { ok: false, error: 'screenshotUrl must be an https URL' }
    screenshotUrl = s
  }
  return {
    ok: true,
    input: { videoId, episodeKey, linkedBy, linkedAt, readback: { method: method as LinkReadbackMethod, observedText, observedAt }, ...(screenshotUrl ? { screenshotUrl } : {}) },
  }
}

/** One private upload of this client, as the link step needs it. */
export interface StagedForLink {
  requestId: string
  videoId: string
  workOrderId: string | null
  /** The title that was uploaded (YouTube shows it); null on very old receipts. */
  title: string | null
  stagedAt: string
  detail: Record<string, unknown>
  link: LongVideoLink | null
}

type StagedRow = { request_id: string; video_id: string | null; work_order_id: string | null; detail: unknown; created_at: string }

function stagedFromRow(r: StagedRow): StagedForLink | null {
  if (!r.video_id) return null
  const detail = rec(r.detail) ?? {}
  return {
    requestId: r.request_id,
    videoId: r.video_id,
    workOrderId: r.work_order_id,
    title: typeof detail['title'] === 'string' ? detail['title'] : null,
    stagedAt: r.created_at,
    detail,
    link: longVideoLinkFrom(detail[LINK_KEY]),
  }
}

const STAGED_COLUMNS = 'request_id, video_id, work_order_id, detail, created_at'

/** This client's private uploads, newest first. Read-only. */
export async function listStagedForLink(clientId: string, max = 50): Promise<StagedForLink[]> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select(STAGED_COLUMNS)
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .eq('status', 'staged')
    .order('created_at', { ascending: false })
    .limit(max)
  if (error) throw error
  return ((data ?? []) as StagedRow[]).flatMap((r) => stagedFromRow(r) ?? [])
}

/** The private upload of this exact YouTube video for this client. Read-only. */
export async function readStagedForLink(clientId: string, videoId: string): Promise<StagedForLink | null> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .select(STAGED_COLUMNS)
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .eq('status', 'staged')
    .eq('video_id', videoId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw error
  return data ? stagedFromRow(data as StagedRow) : null
}

/** The long-video gate's source: the recorded link of this private upload, or null. Read-only. */
export async function getLongVideoLink(clientId: string, videoId: string): Promise<LongVideoLink | null> {
  return (await readStagedForLink(clientId, videoId))?.link ?? null
}

/** The client's documentary episodes (configuration). Reads only that one JSON field. */
export async function getDocumentaryEpisodes(clientId: string): Promise<DocumentaryEpisode[]> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('documentary_links:factory_config->documentary_links')
    .eq('id', clientId)
    .maybeSingle()
  if (error) throw error
  return documentaryEpisodesFrom(rec(data)?.['documentary_links'])
}

/**
 * First write wins: the record is added to the receipt only while it has none, so two recorders cannot overwrite
 * each other. Returns false when someone else's record got there first (or the receipt is gone).
 */
export async function saveLongVideoLink(clientId: string, staged: StagedForLink, link: LongVideoLink): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('youtube_publish_receipts')
    .update({ detail: { ...staged.detail, [LINK_KEY]: link } })
    .eq('request_id', staged.requestId)
    .eq('client_id', clientId)
    .eq('stage', 'staging')
    .eq('status', 'staged')
    .is(`detail->${LINK_KEY}`, null)
    .select('request_id')
  if (error) throw error
  return Array.isArray(data) && data.length === 1
}

export interface RecordLinkDeps {
  readStaged: (clientId: string, videoId: string) => Promise<StagedForLink | null>
  getDocumentaries: (clientId: string) => Promise<DocumentaryEpisode[]>
  save: (clientId: string, staged: StagedForLink, link: LongVideoLink) => Promise<boolean>
  now: () => Date
}

export const productionRecordLinkDeps: RecordLinkDeps = {
  readStaged: readStagedForLink,
  getDocumentaries: getDocumentaryEpisodes,
  save: saveLongVideoLink,
  now: () => new Date(),
}

export type RecordLinkResult =
  | { ok: true; link: LongVideoLink }
  | { ok: false; status: 404 | 409 | 422; error: string }

export async function recordLongVideoLink(
  clientId: string,
  input: LinkInput,
  recordedBy: string,
  deps: RecordLinkDeps = productionRecordLinkDeps,
): Promise<RecordLinkResult> {
  const staged = await deps.readStaged(clientId, input.videoId)
  if (!staged) return { ok: false, status: 404, error: 'No private upload of this video for this client' }
  if (staged.link) return { ok: false, status: 409, error: 'A link is already recorded for this upload' }
  const match = matchDocumentary(staged.title ?? '', await deps.getDocumentaries(clientId))
  if (match.kind !== 'match') return { ok: false, status: 422, error: `This Short matches no documentary episode (${match.reason})` }
  if (match.episode.key !== input.episodeKey) {
    return { ok: false, status: 422, error: `This Short must link episode ${match.episode.key} (${match.episode.url}), not ${input.episodeKey}` }
  }
  if (Date.parse(input.linkedAt) < Date.parse(staged.stagedAt)) return { ok: false, status: 422, error: 'linkedAt is before the private upload' }
  const link: LongVideoLink = {
    episodeKey: match.episode.key,
    url: match.episode.url,
    linkedBy: input.linkedBy,
    linkedAt: input.linkedAt,
    recordedBy,
    recordedAt: deps.now().toISOString(),
    readback: input.readback,
    ...(input.screenshotUrl ? { screenshotUrl: input.screenshotUrl } : {}),
  }
  if (!(await deps.save(clientId, staged, link))) return { ok: false, status: 409, error: 'A link is already recorded for this upload' }
  return { ok: true, link }
}

export type LinkTaskState = 'needs_link' | 'linked' | 'no_match'

export interface LinkTask {
  workOrderId: string | null
  videoId: string
  title: string | null
  state: LinkTaskState
  episode: { key: string; place: string; url: string } | null
  /** Manual task three-piece: what is needed and why, how to do it, and the direct link. Null once linked. */
  what: string | null
  how: string | null
  href: string
  linkedAt: string | null
  linkedBy: string | null
}

function taskOf(s: StagedForLink, match: DocumentaryMatch): LinkTask {
  const href = studioEditUrl(s.videoId)
  const name = s.title ? `「${s.title}」` : '这条 Short'
  const base = { workOrderId: s.workOrderId, videoId: s.videoId, title: s.title, href, linkedAt: s.link?.linkedAt ?? null, linkedBy: s.link?.linkedBy ?? null }
  if (match.kind !== 'match') {
    return { ...base, state: s.link ? 'linked' : 'no_match', episode: null, what: null, how: null }
  }
  const episode = { key: match.episode.key, place: match.episode.place, url: match.episode.url }
  if (s.link) return { ...base, state: 'linked', episode, what: null, how: null }
  return {
    ...base,
    state: 'needs_link',
    episode,
    what: `${name}已私享传到 YouTube，还没挂相关视频（纪录片 ${episode.key}）。挂好之前这条在 YouTube 公开不了；Facebook 不受影响。`,
    how: `打开 href（这条 Short 在 YouTube 工作室的详情页）→「相关视频」选 ${episode.url}（只挂这一集，别的设置不动，不点公开）→ 保存 → 刷新页面，读回相关视频那一栏显示的内容 → 用 ME 管理接口 POST /api/clients/<客户>/youtube/long-video-link 记下：谁挂的、几点、挂的哪集（episodeKey=${episode.key}）、读回看到的文字。`,
  }
}

/** Private uploads -> manual link tasks, needs_link first. Pure. */
export function linkTasks(staged: StagedForLink[], episodes: DocumentaryEpisode[]): LinkTask[] {
  const order: Record<LinkTaskState, number> = { needs_link: 0, no_match: 1, linked: 2 }
  return staged
    .map((s) => taskOf(s, matchDocumentary(s.title ?? '', episodes)))
    .sort((a, b) => order[a.state] - order[b.state])
}
