/**
 * Turns one factory work order's recorded review data into the facts buildGateResults needs.
 * Pure. Anything malformed or missing becomes null / empty, which the gates read as `unknown`.
 * The machine reviewer's shot list only counts when it was taken of this exact video file.
 */

import type { DocumentaryMatch } from './documentary'
import type { CheckItemFact, GateFacts, LongVideoLink, RecentYouTubeMusic, ShotFact } from './gate-evidence'

export interface GateOrderRow {
  output: unknown
  review_ref: unknown
  brief: unknown
}

export interface GateContext {
  videoId: string
  title: string
  thumbnailUrl: string | null
  clientDomain: string | null
  recentMusic: RecentYouTubeMusic[]
  longVideo: LongVideoLink | null
  documentary: DocumentaryMatch | null
  now: Date
}

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null
}

function checkItems(v: unknown): CheckItemFact[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((item) => {
    const r = rec(item)
    const key = str(r['key'])
    const outcome = str(r['outcome'])
    return key && outcome ? [{ key, outcome, source_ref: str(r['source_ref']) }] : []
  })
}

function shotList(v: unknown): ShotFact[] | null {
  if (!Array.isArray(v) || v.length === 0) return null
  const shots = v.map((s) => {
    const r = rec(s)
    return {
      t_start: typeof r['t_start'] === 'number' ? r['t_start'] : Number.NaN,
      t_end: typeof r['t_end'] === 'number' ? r['t_end'] : Number.NaN,
      shown: typeof r['shown'] === 'string' ? r['shown'] : '',
      text_seen: typeof r['text_seen'] === 'string' ? r['text_seen'] : '',
    }
  })
  return shots.every((s) => Number.isFinite(s.t_start)) ? shots : null
}

/** The shot review is evidence only for the file it looked at. */
function checkedThisFile(maliang: Record<string, unknown>, videoPath: string | null): boolean {
  const url = str(maliang['video_url'])
  return Boolean(url && videoPath && url.split('?')[0].endsWith(`/${videoPath}`))
}

export function musicIdOf(brief: unknown): string | null {
  return str(rec(rec(rec(brief)['remotion'])['props'])['musicFile'])
}

export function gateFactsFromOrder(row: GateOrderRow, ctx: GateContext): GateFacts {
  const output = rec(row.output)
  const maliang = rec(output['maliang_check'])
  const sameFile = checkedThisFile(maliang, str(output['video_path']))
  const audio = rec(maliang['audio'])
  return {
    videoId: ctx.videoId,
    title: ctx.title,
    autoChecks: checkItems(output['quality_checklist_auto']),
    humanChecks: checkItems(rec(row.review_ref)['checklist_human']),
    shots: sameFile ? shotList(maliang['shots']) : null,
    transcript: sameFile ? str(audio['transcript']) : null,
    musicPresent: sameFile && typeof audio['music_present'] === 'boolean' ? audio['music_present'] : null,
    overlayText: typeof output['caption'] === 'string' ? output['caption'] : '',
    musicId: musicIdOf(row.brief),
    recentMusic: ctx.recentMusic,
    thumbnailUrl: ctx.thumbnailUrl,
    clientDomain: ctx.clientDomain,
    longVideo: ctx.longVideo,
    documentary: ctx.documentary,
    now: ctx.now,
  }
}
