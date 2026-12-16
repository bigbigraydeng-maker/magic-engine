/**
 * Which of a client's own documentary episodes a Short points to as its YouTube "related video".
 * Pure. The episodes come from the client's configuration (`factory_config.documentary_links`: episode key ->
 * links); nothing client-specific lives here.
 *
 * YouTube's API can neither set nor read a Short's related video (only YouTube Studio can), so a person links it
 * in Studio after the private upload and ME records that (long-video-link.ts). This module only decides which
 * episode that must be, the same way every time:
 *
 * An episode key starts with the place it films (`<place>-<rest>`). The Short's title — the one sent to YouTube —
 * is read word by word; the first word that is some linked episode's place decides. No such word, or two linked
 * episodes sharing that place, means no match: the Short then stays off YouTube's public side with that reason
 * and nothing is guessed.
 */

export interface DocumentaryEpisode {
  /** The episode key in the client's configuration. */
  key: string
  /** Lower-case place word the key starts with. */
  place: string
  /** Canonical watch URL of the episode on YouTube. */
  url: string
  videoId: string
}

export type NoDocumentaryReason = 'no_documentaries' | 'no_place_in_title' | 'ambiguous_place'

export type DocumentaryMatch =
  | { kind: 'match'; episode: DocumentaryEpisode }
  | { kind: 'none'; reason: NoDocumentaryReason; places: string[] }

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/
const PLACE = /^\p{Ll}{3,}$/u

function record(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/** A YouTube watch / youtu.be / shorts URL -> its 11-character video id, or null. */
export function youtubeVideoIdOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  let u: URL
  try {
    u = new URL(value.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null
  let id: string | null = null
  if (u.hostname === 'youtu.be') id = u.pathname.slice(1)
  if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(u.hostname)) {
    if (u.pathname === '/watch') id = u.searchParams.get('v')
    else if (/^\/shorts\/[^/]+$/.test(u.pathname)) id = u.pathname.split('/')[2] ?? null
  }
  return id && VIDEO_ID.test(id) ? id : null
}

export const watchUrl = (videoId: string): string => `https://www.youtube.com/watch?v=${videoId}`

/** Direct link to a video's details page in YouTube Studio, where its related video is set. */
export const studioEditUrl = (videoId: string): string => `https://studio.youtube.com/video/${videoId}/edit`

/** The client's `documentary_links` object -> the episodes that have a usable YouTube link, sorted by key. */
export function documentaryEpisodesFrom(links: unknown): DocumentaryEpisode[] {
  const all = record(links)
  if (!all) return []
  const out: DocumentaryEpisode[] = []
  for (const [key, value] of Object.entries(all)) {
    const videoId = youtubeVideoIdOf(record(value)?.['youtube'])
    const place = key.split('-')[0]?.toLowerCase() ?? ''
    if (videoId && PLACE.test(place)) out.push({ key, place, url: watchUrl(videoId), videoId })
  }
  return out.sort((a, b) => a.key.localeCompare(b.key))
}

export function matchDocumentary(title: string, episodes: DocumentaryEpisode[]): DocumentaryMatch {
  const places = [...new Set(episodes.map((e) => e.place))].sort()
  if (episodes.length === 0) return { kind: 'none', reason: 'no_documentaries', places }
  for (const word of title.toLowerCase().match(/\p{L}+/gu) ?? []) {
    const hits = episodes.filter((e) => e.place === word)
    if (hits.length === 1) return { kind: 'match', episode: hits[0] }
    if (hits.length > 1) return { kind: 'none', reason: 'ambiguous_place', places }
  }
  return { kind: 'none', reason: 'no_place_in_title', places }
}
