/**
 * Loads the facts for the seven publish gates of one staged video and builds the results.
 * Computed fresh at public-step time (not copied from staging), so the evidence matches the
 * video as YouTube holds it right now. Read-only: database reads plus one YouTube read-back.
 */

import { readBackVideo } from './client'
import { buildGateResults, type GateWithNote, type LongVideoLink } from './gate-evidence'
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
