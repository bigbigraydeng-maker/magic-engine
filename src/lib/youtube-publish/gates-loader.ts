/**
 * Loads the facts for the seven publish gates of one staged video and builds the results.
 * Computed fresh at public-step time (not copied from staging), so the evidence matches the
 * video as YouTube holds it right now. Read-only: database reads plus one YouTube read-back.
 */

import { readBackVideo } from './client'
import { buildGateResults, type GateWithNote, type LongVideoLink } from './gate-evidence'
import type { PublishGateId } from './gates'
import { gateFactsFromOrder, type GateOrderRow } from './gate-facts'
import { getClientDomain, getGateOrderRow, recentYouTubeMusic, type StagedVideo } from './store'

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000
const EMPTY_ROW: GateOrderRow = { output: null, review_ref: null, brief: null }

export interface GateLoaderDeps {
  getOrderRow: typeof getGateOrderRow
  getDomain: typeof getClientDomain
  getRecentMusic: typeof recentYouTubeMusic
  /** Who linked which long video to this Short in YouTube Studio (the API cannot set or read it). */
  getLongVideo: (clientId: string, videoId: string) => Promise<LongVideoLink | null>
  readBack: typeof readBackVideo
  now: () => Date
  fetchImpl?: typeof fetch
}

/** No record source for the Studio-only long-video link exists yet, so that gate stays `unknown`. */
const noLongVideoRecord = async (): Promise<LongVideoLink | null> => null

export const productionGateLoaderDeps: GateLoaderDeps = {
  getOrderRow: getGateOrderRow,
  getDomain: getClientDomain,
  getRecentMusic: recentYouTubeMusic,
  getLongVideo: noLongVideoRecord,
  readBack: readBackVideo,
  now: () => new Date(),
}

export async function loadGateResults(
  clientId: string,
  staged: StagedVideo,
  accessToken: string,
  deps: GateLoaderDeps = productionGateLoaderDeps,
): Promise<GateWithNote[]> {
  const now = deps.now()
  const [row, back, clientDomain, recentMusic, longVideo] = await Promise.all([
    staged.workOrderId ? deps.getOrderRow(clientId, staged.workOrderId) : Promise.resolve(null),
    deps.readBack(accessToken, staged.videoId, deps.fetchImpl),
    deps.getDomain(clientId),
    deps.getRecentMusic(clientId, new Date(now.getTime() - SEVEN_DAYS_MS).toISOString()),
    deps.getLongVideo(clientId, staged.videoId),
  ])
  return buildGateResults(gateFactsFromOrder(row ?? EMPTY_ROW, {
    videoId: staged.videoId,
    title: back?.title ?? '',
    thumbnailUrl: back?.thumbnailUrl ?? null,
    clientDomain,
    recentMusic,
    longVideo,
    now,
  }))
}

/**
 * The gates whose facts come only from the work order and the client, not from the copy on YouTube. The other two
 * (YouTube's thumbnail; the long video linked to that copy in Studio) can only be judged after an upload.
 */
export const PRE_UPLOAD_GATE_IDS: readonly PublishGateId[] = [
  'title_matches_footage',
  'best_frame_in_first_second',
  'bgm_not_repeated_in_7_days',
  'no_price_on_screen',
  'facts_have_website_evidence',
]

/**
 * Same builders and facts as loadGateResults, before any upload: `title` is the one staging would send. Never
 * passes what the full check would block; it only stops earlier, so a film that cannot go public leaves no
 * private copy behind. Read-only (database reads only).
 */
export async function loadPreUploadGates(
  clientId: string,
  workOrderId: string,
  title: string,
  deps: GateLoaderDeps = productionGateLoaderDeps,
): Promise<GateWithNote[]> {
  const now = deps.now()
  const [row, clientDomain, recentMusic] = await Promise.all([
    deps.getOrderRow(clientId, workOrderId),
    deps.getDomain(clientId),
    deps.getRecentMusic(clientId, new Date(now.getTime() - SEVEN_DAYS_MS).toISOString()),
  ])
  const all = buildGateResults(gateFactsFromOrder(row ?? EMPTY_ROW, {
    videoId: '', title, thumbnailUrl: null, clientDomain, recentMusic, longVideo: null, now,
  }))
  return all.filter((g) => PRE_UPLOAD_GATE_IDS.includes(g.id))
}
