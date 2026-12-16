/**
 * Loads the facts for the seven publish gates of one staged video and builds the results.
 * Computed fresh at public-step time (not copied from staging), so the evidence matches the
 * video as YouTube holds it right now. Read-only: database reads plus one YouTube read-back.
 */

import { readBackVideo } from './client'
import { matchDocumentary, type DocumentaryEpisode, type DocumentaryMatch } from './documentary'
import { buildGateResults, type GateWithNote, type LongVideoLink } from './gate-evidence'
import type { PublishGateId } from './gates'
import { gateFactsFromOrder, type GateOrderRow } from './gate-facts'
import { getDocumentaryEpisodes, getLongVideoLink } from './long-video-link'
import { getClientDomain, getGateOrderRow, recentYouTubeMusic, type StagedVideo } from './store'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const EMPTY_ROW: GateOrderRow = { output: null, review_ref: null, brief: null }

export interface GateLoaderDeps {
  getOrderRow: typeof getGateOrderRow
  getDomain: typeof getClientDomain
  getRecentMusic: typeof recentYouTubeMusic
  /** Who linked which long video to this Short in YouTube Studio (the API cannot set or read it). */
  getLongVideo: (clientId: string, videoId: string) => Promise<LongVideoLink | null>
  /** The client's own documentary episodes; a Short may only link the one its title matches. */
  getDocumentaries: (clientId: string) => Promise<DocumentaryEpisode[]>
  readBack: typeof readBackVideo
  now: () => Date
  fetchImpl?: typeof fetch
}

/** Stand-in for a long-video source that records nothing: with it, that gate stays `unknown` for every film. */
export const noLongVideoRecord = async (): Promise<LongVideoLink | null> => null

export const productionGateLoaderDeps: GateLoaderDeps = {
  getOrderRow: getGateOrderRow,
  getDomain: getClientDomain,
  getRecentMusic: recentYouTubeMusic,
  getLongVideo: getLongVideoLink,
  getDocumentaries: getDocumentaryEpisodes,
  readBack: readBackVideo,
  now: () => new Date(),
}

/**
 * Whether anything records the Studio-only long-video link. While nothing does, that gate is `unknown` for every
 * film, so no click can make a Short public; the week card then says so instead of promising YouTube.
 */
export function longVideoRecordReady(deps: GateLoaderDeps = productionGateLoaderDeps): boolean {
  return deps.getLongVideo !== noLongVideoRecord
}

export async function loadGateResults(
  clientId: string,
  staged: StagedVideo,
  accessToken: string,
  deps: GateLoaderDeps = productionGateLoaderDeps,
): Promise<GateWithNote[]> {
  const now = deps.now()
  const [row, back, clientDomain, recentMusic, longVideo, episodes] = await Promise.all([
    staged.workOrderId ? deps.getOrderRow(clientId, staged.workOrderId) : Promise.resolve(null),
    deps.readBack(accessToken, staged.videoId, deps.fetchImpl),
    deps.getDomain(clientId),
    deps.getRecentMusic(clientId, new Date(now.getTime() - SEVEN_DAYS_MS).toISOString()),
    deps.getLongVideo(clientId, staged.videoId),
    deps.getDocumentaries(clientId),
  ])
  const title = back?.title ?? ''
  return buildGateResults(gateFactsFromOrder(row ?? EMPTY_ROW, {
    videoId: staged.videoId,
    title,
    thumbnailUrl: back?.thumbnailUrl ?? null,
    clientDomain,
    recentMusic,
    longVideo,
    // Matched on the title YouTube holds now: a title changed in Studio must still point to the linked episode.
    documentary: matchDocumentary(title, episodes),
    now,
  }))
}

/**
 * The gates a film must pass before its private copy is uploaded (at review approval, not at the go-public click).
 * Each is a fixed property of the film itself, so a film failing one could never go public and must not leave a
 * private copy on the client's channel. Left to the public step: the thumbnail (YouTube makes it after the upload),
 * the long-video link (only possible in Studio on a copy already uploaded) and the 7-day music rule (it changes
 * with time, so a private copy may wait until it clears).
 */
export const STAGING_GATE_IDS: readonly PublishGateId[] = [
  'title_matches_footage',
  'best_frame_in_first_second',
  'no_price_on_screen',
  'facts_have_website_evidence',
]

export interface StagingChecks {
  gates: GateWithNote[]
  /** The documentary episode this film must link; a film matching none is not uploaded. */
  documentary: DocumentaryMatch
}

/**
 * Same builders and facts as loadGateResults, before any upload: `title` is the one staging would send and there is
 * no copy yet. On the gates above it gives the same answer as the public step. Read-only (database reads).
 */
export async function loadStagingChecks(
  clientId: string,
  workOrderId: string,
  title: string,
  deps: GateLoaderDeps = productionGateLoaderDeps,
): Promise<StagingChecks> {
  const now = deps.now()
  const [row, clientDomain, recentMusic, episodes] = await Promise.all([
    deps.getOrderRow(clientId, workOrderId),
    deps.getDomain(clientId),
    deps.getRecentMusic(clientId, new Date(now.getTime() - SEVEN_DAYS_MS).toISOString()),
    deps.getDocumentaries(clientId),
  ])
  const documentary = matchDocumentary(title, episodes)
  const all = buildGateResults(gateFactsFromOrder(row ?? EMPTY_ROW, {
    videoId: '', title, thumbnailUrl: null, clientDomain, recentMusic, longVideo: null, documentary, now,
  }))
  return { gates: all.filter((g) => STAGING_GATE_IDS.includes(g.id)), documentary }
}
