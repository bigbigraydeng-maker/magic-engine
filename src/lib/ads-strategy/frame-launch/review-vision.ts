/**
 * Look at the ad's actual pictures: logo in every frame, client visual rules, no other brands.
 *
 * Frames: a video's Meta thumbnails (sampled across the video) plus its cover; an image ad's image.
 * The model only reports what it sees per frame; the verdict is decided here in code.
 * Anything it cannot see clearly ("unsure"), any frame it skipped, or any fetch error = not pass.
 * The SDK client is created inside the call (CLAUDE.md §7).
 */
import type Anthropic from '@anthropic-ai/sdk'
import { getAnthropicClient, parseJsonResponse } from '@/lib/anthropic/client'
import { GRAPH_BASE } from '@/lib/meta/graph-base'
import type { AdDraft } from '../ad-draft'
import type { ReviewCheck } from './review-checks'
import type { FrameReviewProfile } from './review-profile'

export const VISION_MODEL = 'claude-haiku-5-5'
const MAX_FRAMES = 12
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
const TIMEOUT_MS = 20_000

type MediaType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
export interface FrameImage {
  label: string
  data: string
  mediaType: MediaType
}

export interface FrameAnswer {
  index: number
  logo_visible: 'yes' | 'no' | 'unsure'
  rule_breaks: string[]
  other_brands_or_watermarks: string[]
  unsure_about: string[]
}

export interface FrameRef {
  creative: number
  label: string
  url: string
}

export interface VisionDeps {
  /** Frame image URLs for one draft, tagged with the creative index. Throws when any lookup fails. */
  frameUrls: (draft: AdDraft) => Promise<FrameRef[]>
  fetchImage: (url: string) => Promise<FrameImage | null>
  ask: (frames: FrameImage[], prompt: string) => Promise<string>
}

function mediaTypeOf(ct: string | null): MediaType {
  const c = (ct ?? '').toLowerCase()
  if (c.includes('png')) return 'image/png'
  if (c.includes('webp')) return 'image/webp'
  if (c.includes('gif')) return 'image/gif'
  return 'image/jpeg'
}

/** Throws on any HTTP or shape error: a lookup that failed must never look like "no frames". */
async function graphJson(url: string): Promise<Record<string, unknown>> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`graph ${res.status}`)
  const body: unknown = await res.json()
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('graph shape')
  return body as Record<string, unknown>
}

function uris(body: Record<string, unknown>, field: string): string[] {
  const data = body.data
  if (!Array.isArray(data)) return []
  return data
    .map((row) => (row && typeof row === 'object' ? (row as Record<string, unknown>)[field] : null))
    .filter((u): u is string => typeof u === 'string' && u.startsWith('https://'))
}

/** Live frame lookup on Meta. Read-only. */
export function metaFrameUrls(token: string, adAccountId: string): VisionDeps['frameUrls'] {
  return async (draft) => {
    const out: FrameRef[] = []
    for (const [i, c] of draft.creatives.entries()) {
      if (c.videoId) {
        const q = new URLSearchParams({ fields: 'uri', access_token: token })
        const thumbs = uris(await graphJson(`${GRAPH_BASE}/${c.videoId}/thumbnails?${q}`), 'uri')
        thumbs.forEach((url, n) => out.push({ creative: i, label: `创意${i + 1} 视频截帧${n + 1}`, url }))
      }
      const hashes = [c.imageHash, c.thumbnailImageHash].filter((h): h is string => !!h)
      if (hashes.length > 0) {
        const q = new URLSearchParams({ hashes: JSON.stringify(hashes), fields: 'url,hash', access_token: token })
        const urls = uris(await graphJson(`${GRAPH_BASE}/${adAccountId}/adimages?${q}`), 'url')
        urls.forEach((url, n) => out.push({ creative: i, label: `创意${i + 1} 图片${n + 1}`, url }))
      } else if (c.thumbnailUrl?.startsWith('https://')) {
        out.push({ creative: i, label: `创意${i + 1} 封面`, url: c.thumbnailUrl })
      }
    }
    return out
  }
}

export async function fetchFrameImage(url: string): Promise<FrameImage | null> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) return null
  const bytes = Buffer.from(await res.arrayBuffer())
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return null
  return { label: url, data: bytes.toString('base64'), mediaType: mediaTypeOf(res.headers.get('content-type')) }
}

export async function askHaiku(frames: FrameImage[], prompt: string): Promise<string> {
  const client = getAnthropicClient()
  const content: Anthropic.MessageParam['content'] = []
  frames.forEach((f, i) => {
    content.push({ type: 'text', text: `Frame ${i}` })
    content.push({ type: 'image', source: { type: 'base64', media_type: f.mediaType, data: f.data } })
  })
  content.push({ type: 'text', text: prompt })
  const msg = await client.messages.create({
    model: VISION_MODEL,
    max_tokens: 1500,
    temperature: 0,
    messages: [{ role: 'user', content }],
  })
  return msg.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('\n')
}

export function visionPrompt(profile: FrameReviewProfile, frameCount: number): string {
  return [
    `You are checking ${frameCount} frames (Frame 0 to Frame ${frameCount - 1}) of one paid social ad before it goes live.`,
    'Report only what you can see. Do not guess. If something is too small, blurred or cropped to judge, list it under unsure_about.',
    `Brand logo to look for: ${profile.logoDescription}`,
    'Rules every frame must follow:',
    ...profile.visualRules.map((r) => `- ${r}`),
    'Also list any other company logo, travel agency sign or flag, watermark, or prominent alcohol brand you see.',
    'Answer with JSON only, one entry per frame, in this exact shape:',
    '{"frames":[{"index":0,"logo_visible":"yes|no|unsure","rule_breaks":["..."],"other_brands_or_watermarks":["..."],"unsure_about":["..."]}]}',
  ].join('\n')
}

function asList(v: unknown): string[] | null {
  return Array.isArray(v) && v.every((s) => typeof s === 'string') ? (v as string[]) : null
}

/** Pure: validate the model's answer. Null = unusable answer. */
export function parseFrameAnswers(text: string, frameCount: number): FrameAnswer[] | null {
  let parsed: unknown
  try {
    parsed = parseJsonResponse<unknown>(text)
  } catch {
    return null
  }
  const frames = (parsed as { frames?: unknown } | null)?.frames
  if (!Array.isArray(frames) || frames.length !== frameCount) return null
  const out: FrameAnswer[] = []
  for (const [i, f] of frames.entries()) {
    const o = f as Record<string, unknown>
    const logo = o?.logo_visible
    const rule = asList(o?.rule_breaks)
    const brands = asList(o?.other_brands_or_watermarks)
    const unsure = asList(o?.unsure_about)
    if (o?.index !== i || (logo !== 'yes' && logo !== 'no' && logo !== 'unsure') || !rule || !brands || !unsure) return null
    out.push({ index: i, logo_visible: logo, rule_breaks: rule, other_brands_or_watermarks: brands, unsure_about: unsure })
  }
  return out
}

/** Pure: turn per-frame answers into the three image checks. */
export function visionChecks(answers: FrameAnswer[], labels: string[]): ReviewCheck[] {
  const at = (i: number) => labels[i] ?? `第${i + 1}帧`
  const noLogo = answers.filter((a) => a.logo_visible !== 'yes')
  const ruleBreaks = answers.filter((a) => a.rule_breaks.length > 0)
  const brands = answers.filter((a) => a.other_brands_or_watermarks.length > 0)
  const unsure = answers.filter((a) => a.unsure_about.length > 0)
  const logo: ReviewCheck = noLogo.length === 0
    ? { key: 'logo_every_frame', status: 'pass', detail: `${answers.length} 帧都看得到 logo` }
    : { key: 'logo_every_frame', status: noLogo.some((a) => a.logo_visible === 'no') ? 'fail' : 'unreadable', detail: `看不到或看不清 logo：${noLogo.map((a) => at(a.index)).join('、')}` }
  const rules: ReviewCheck = ruleBreaks.length > 0
    ? { key: 'visual_rules', status: 'fail', detail: ruleBreaks.map((a) => `${at(a.index)}：${a.rule_breaks.join('；')}`).join(' | ') }
    : unsure.length > 0
      ? { key: 'visual_rules', status: 'unreadable', detail: unsure.map((a) => `${at(a.index)} 看不清：${a.unsure_about.join('；')}`).join(' | ') }
      : { key: 'visual_rules', status: 'pass', detail: `${answers.length} 帧没有违反画面规则` }
  const other: ReviewCheck = brands.length === 0
    ? { key: 'no_other_brands', status: 'pass', detail: '没有别家牌子、水印或显眼酒类牌子' }
    : { key: 'no_other_brands', status: 'fail', detail: brands.map((a) => `${at(a.index)}：${a.other_brands_or_watermarks.join('；')}`).join(' | ') }
  return [logo, rules, other]
}

function allUnreadable(detail: string): ReviewCheck[] {
  return ['logo_every_frame', 'visual_rules', 'no_other_brands'].map((key) => ({ key, status: 'unreadable' as const, detail }))
}

/**
 * Every creative must contribute at least one frame, and frames are shared out per creative so a
 * long first video can never push a later creative out of the review. Too many creatives = unreadable.
 */
export function pickFrames(refs: readonly FrameRef[], creatives: number): FrameRef[] | string {
  if (creatives < 1 || creatives > MAX_FRAMES) return `创意 ${creatives} 条，超过一次能看的 ${MAX_FRAMES} 张`
  const per = Math.floor(MAX_FRAMES / creatives)
  const picked: FrameRef[] = []
  for (let i = 0; i < creatives; i += 1) {
    const mine = refs.filter((r) => r.creative === i)
    if (mine.length === 0) return `创意${i + 1} 的画面读不到`
    picked.push(...mine.slice(0, per))
  }
  return picked
}

export async function reviewFrames(draft: AdDraft, profile: FrameReviewProfile, deps: VisionDeps): Promise<ReviewCheck[]> {
  let refs: FrameRef[]
  try {
    refs = await deps.frameUrls(draft)
  } catch {
    return allUnreadable('素材画面读不到')
  }
  const picked = pickFrames(refs, draft.creatives.length)
  if (typeof picked === 'string') return allUnreadable(picked)
  const frames: FrameImage[] = []
  for (const ref of picked) {
    const img = await deps.fetchImage(ref.url).catch(() => null)
    if (!img) return allUnreadable(`${ref.label} 下载不到`)
    frames.push({ ...img, label: ref.label })
  }
  let answer: string
  try {
    answer = await deps.ask(frames, visionPrompt(profile, frames.length))
  } catch {
    return allUnreadable('看图模型没回答')
  }
  const parsed = parseFrameAnswers(answer, frames.length)
  if (!parsed) return allUnreadable('看图模型的回答格式不对')
  return visionChecks(parsed, frames.map((f) => f.label))
}
