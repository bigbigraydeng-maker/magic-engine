/**
 * Builds the seven YouTube publish gate results for ONE factory work order and ONE uploaded
 * video, from what the factory review already recorded. Pure: the caller loads the facts.
 *
 * A gate is `pass` only with concrete evidence that names where it came from. A missing or
 * unreadable fact is `unknown`, never `pass` — evaluatePublishGates then blocks going public.
 * Nothing client-specific lives here: hosts, titles and music ids all arrive as facts.
 */

import type { DocumentaryMatch } from './documentary'
import { PUBLISH_GATE_IDS, type GateResult, type GateStatus, type PublishGateId } from './gates'

export interface CheckItemFact {
  key: string
  outcome: string
  source_ref?: string | null
}

export interface ShotFact {
  t_start: number
  t_end: number
  shown: string
  text_seen: string
}

export interface RecentYouTubeMusic {
  videoId: string
  musicId: string | null
  publishedAt: string
}

export type LinkReadbackMethod = 'studio_reload' | 'shorts_page'

/** What the person who set the related video in YouTube Studio recorded through ME (long-video-link.ts). */
export interface LongVideoLink {
  /** The documentary episode key and its canonical watch URL that were linked. */
  episodeKey: string
  url: string
  /** Who set it in Studio and when. */
  linkedBy: string
  linkedAt: string
  /** The ME admin session that recorded it, and when the server stored it. */
  recordedBy: string
  recordedAt: string
  /** What was read back after saving: the related video Studio (or the Short's page) showed after a reload. */
  readback: { method: LinkReadbackMethod; observedText: string; observedAt: string }
  screenshotUrl?: string
}

export interface GateFacts {
  videoId: string
  /** The exact title sent to YouTube. */
  title: string
  /** output.quality_checklist_auto — machine checks written by the factory worker. */
  autoChecks: CheckItemFact[]
  /** review_ref.checklist_human — the reviewer's ticks. */
  humanChecks: CheckItemFact[]
  /** output.maliang_check.shots — the machine reviewer's shot-by-shot description; null if absent. */
  shots: ShotFact[] | null
  /** output.maliang_check.audio.transcript — what is said in the film; null if not transcribed. */
  transcript: string | null
  /** output.maliang_check.audio.music_present; null if unknown. */
  musicPresent: boolean | null
  /** On-screen template text the factory rendered (output.caption). */
  overlayText: string
  /** Background track id recorded on the work order; null if none recorded. */
  musicId: string | null
  /** This client's YouTube videos made public in the last 7 days (excluding this one is the caller's job too). */
  recentMusic: RecentYouTubeMusic[]
  /** Thumbnail URL YouTube reports for the uploaded video. */
  thumbnailUrl: string | null
  /** The client's own website domain (e.g. example.com); null if not configured. */
  clientDomain: string | null
  /** Who linked which long video to this Short in YouTube Studio; null until someone does. */
  longVideo: LongVideoLink | null
  /** The documentary episode this Short's title points to; null when the episodes could not be read. */
  documentary: DocumentaryMatch | null
  now: Date
}

type Verdict = { status: GateStatus; evidence?: string; note?: string }

const PRICE_ON_SCREEN =
  /(?:NZ\$|AU\$|US\$|NZD|AUD|USD|RMB|CNY|[$¥€£])\s?\d|\d[\d,.]*\s?(?:NZD|AUD|USD|RMB|CNY|dollars?)\b/i

/** Price-like text (the same pattern the on-screen price gate uses). */
export function hasPriceText(text: string): boolean {
  return PRICE_ON_SCREEN.test(text)
}

const TITLE_STOPWORDS = new Set([
  'with', 'from', 'that', 'this', 'your', 'into', 'over', 'what', 'when', 'where', 'here', 'there',
  'they', 'them', 'have', 'just', 'than', 'then', 'about', 'more', 'most', 'only', 'also', 'shorts',
])

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

function passed(items: CheckItemFact[], key: string): CheckItemFact | null {
  const hit = items.find((i) => i.key === key)
  return hit && hit.outcome === 'PASS' ? hit : null
}

function thumbnailGate(f: GateFacts): Verdict {
  const aspect = passed(f.autoChecks, 'resolution_aspect_ratio_correct')
  const cover = passed(f.autoChecks, 'cover_frame_not_blank_or_placeholder')
  if (!aspect || !cover) return { status: 'unknown', note: 'machine 9:16 / cover-frame check not PASS' }
  if (!f.thumbnailUrl) return { status: 'unknown', note: 'YouTube reports no thumbnail yet' }
  return {
    status: 'pass',
    evidence: `auto:resolution_aspect_ratio_correct=PASS; auto:cover_frame_not_blank_or_placeholder=PASS; youtube_thumbnail=${f.thumbnailUrl}`,
  }
}

export function titleKeywords(title: string): string[] {
  const words = title.toLowerCase().match(/[\p{L}]{4,}/gu) ?? []
  return [...new Set(words.filter((w) => !TITLE_STOPWORDS.has(w)))]
}

function titleGate(f: GateFacts): Verdict {
  if (!f.shots || f.shots.length === 0) return { status: 'unknown', note: 'no shot-by-shot machine review' }
  const keywords = titleKeywords(f.title)
  if (keywords.length === 0) return { status: 'unknown', note: 'title has no checkable words' }
  const seen = [...f.shots.map((s) => `${s.shown}\n${s.text_seen}`), f.transcript ?? ''].join('\n').toLowerCase()
  const missing = keywords.filter((k) => !seen.includes(k))
  if (missing.length > 0) return { status: 'fail', note: `title words not seen or heard in footage: ${missing.join(', ')}` }
  const heard = f.transcript ? ' + audio transcript' : ''
  return { status: 'pass', evidence: `maliang_check.shots (${f.shots.length})${heard} contain title words: ${keywords.join(', ')}` }
}

function firstSecondGate(f: GateFacts): Verdict {
  const hook = passed(f.humanChecks, 'viral_recipe_hook_matched')
  const cover = passed(f.autoChecks, 'cover_frame_not_blank_or_placeholder')
  const first = f.shots?.[0]
  if (!hook || !cover || !first) return { status: 'unknown', note: 'hook tick, cover-frame check or first shot missing' }
  if (first.t_start > 0.05) return { status: 'fail', note: `first reviewed shot starts at ${first.t_start}s` }
  return {
    status: 'pass',
    evidence: `human:viral_recipe_hook_matched=PASS; auto:cover_frame_not_blank_or_placeholder=PASS; maliang shot 0 @0s: ${first.shown.slice(0, 120)}`,
  }
}

function longVideoGate(f: GateFacts): Verdict {
  const d = f.documentary
  if (!d) return { status: 'unknown', note: 'documentary episodes could not be read' }
  if (d.kind === 'none') {
    return { status: 'fail', note: `no documentary episode matches this title (${d.reason}; places with an episode: ${d.places.join(', ') || 'none'})` }
  }
  const link = f.longVideo
  if (!link) return { status: 'unknown', note: `not linked yet: set ${d.episode.url} (${d.episode.key}) as the related video in YouTube Studio` }
  if (link.url !== d.episode.url || link.episodeKey !== d.episode.key) {
    return { status: 'fail', note: `linked ${link.url} (${link.episodeKey}) but this title matches ${d.episode.url} (${d.episode.key})` }
  }
  const seen = link.readback.observedText.trim()
  if (!seen) return { status: 'unknown', note: 'the link was recorded without a read-back' }
  return {
    status: 'pass',
    evidence: `${link.url} (${link.episodeKey}) set in YouTube Studio by ${link.linkedBy} at ${link.linkedAt}; `
      + `read back (${link.readback.method}) at ${link.readback.observedAt}: "${seen.slice(0, 160)}"; recorded by ${link.recordedBy} at ${link.recordedAt}`,
  }
}

function bgmGate(f: GateFacts): Verdict {
  if (f.musicPresent === false) return { status: 'pass', evidence: 'maliang_check.audio.music_present=false (no background music)' }
  if (!f.musicId) return { status: 'unknown', note: 'background track not recorded on the work order' }
  const since = f.now.getTime() - SEVEN_DAYS_MS
  const recent = f.recentMusic.filter((r) => r.videoId !== f.videoId && Date.parse(r.publishedAt) >= since)
  const clash = recent.find((r) => r.musicId === f.musicId)
  if (clash) return { status: 'fail', note: `${f.musicId} already on YouTube video ${clash.videoId} at ${clash.publishedAt}` }
  return {
    status: 'pass',
    evidence: `music=${f.musicId}; ${recent.length} YouTube publish(es) since ${new Date(since).toISOString()} checked, none reuse it`,
  }
}

function priceGate(f: GateFacts): Verdict {
  if (!f.shots || f.shots.length === 0) return { status: 'unknown', note: 'no shot-by-shot machine review' }
  const texts = [...f.shots.map((s, i) => [`shot ${i}`, s.text_seen] as const), ['overlay', f.overlayText] as const]
  const hit = texts.find(([, t]) => PRICE_ON_SCREEN.test(t))
  if (hit) return { status: 'fail', note: `price-like text on screen (${hit[0]}): ${hit[1].slice(0, 80)}` }
  return { status: 'pass', evidence: `maliang text_seen in ${f.shots.length} shots + overlay text: no price` }
}

function onClientSite(url: string | null | undefined, domain: string | null): boolean {
  if (!url || !domain) return false
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase().replace(/^www\./, '')
    const want = domain.toLowerCase().replace(/^www\./, '')
    return u.protocol === 'https:' && (host === want || host.endsWith(`.${want}`))
  } catch {
    return false
  }
}

function factsGate(f: GateFacts): Verdict {
  const has = passed(f.humanChecks, 'factual_claims_have_source')
  const verified = passed(f.humanChecks, 'factual_claims_source_verified')
  if (!has || !verified) return { status: 'unknown', note: 'fact source ticks not PASS' }
  const refs = [has.source_ref, verified.source_ref].filter((r): r is string => typeof r === 'string' && r.length > 0)
  if (refs.length === 0 || !refs.every((r) => onClientSite(r, f.clientDomain))) {
    return { status: 'fail', note: 'fact source is not a page on the client website' }
  }
  return { status: 'pass', evidence: `human:factual_claims_have_source+source_verified=PASS; ${[...new Set(refs)].join(' ')}` }
}

const BUILDERS: Record<PublishGateId, (f: GateFacts) => Verdict> = {
  thumbnail_9x16_verified: thumbnailGate,
  title_matches_footage: titleGate,
  best_frame_in_first_second: firstSecondGate,
  linked_long_video_saved: longVideoGate,
  bgm_not_repeated_in_7_days: bgmGate,
  no_price_on_screen: priceGate,
  facts_have_website_evidence: factsGate,
}

export interface GateWithNote extends GateResult {
  note?: string
}

export function buildGateResults(f: GateFacts): GateWithNote[] {
  return PUBLISH_GATE_IDS.map((id) => {
    const v = BUILDERS[id](f)
    return { id, videoId: f.videoId, status: v.status, ...(v.evidence ? { evidence: v.evidence } : {}), ...(v.note ? { note: v.note } : {}) }
  })
}
