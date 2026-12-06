/**
 * Is this client's YouTube Shorts outlet truly connected?
 * = a target channel is bound on the client AND there is an active YouTube authorization for exactly that channel.
 *
 * Reads configuration only (the bound channel id; each active authorization's id and channel), never the
 * authorization contents. The same answer drives the week-card button wording and whether a go-public click
 * is queued for YouTube, so the page never promises YouTube for a client the click would not reach.
 * Platform-shared: no client is named here; a client opts in by having its channel bound and authorized.
 */

import { getClientChannelId } from './store'
import { listActive, type ActiveYouTubeConnection } from './token'

export interface YouTubeOutlet {
  connected: boolean
  /** The bound target channel, or null when none is bound (that client has not opted into YouTube). */
  channelId: string | null
}

export interface YouTubeOutletDeps {
  getChannelId: (clientId: string) => Promise<string | null>
  listActive: (clientId: string) => Promise<ActiveYouTubeConnection[]>
}

const productionDeps: YouTubeOutletDeps = { getChannelId: getClientChannelId, listActive }

/** Throws when the configuration cannot be read; callers decide what "unknown" means for them. */
export async function readYouTubeOutlet(clientId: string, deps: YouTubeOutletDeps = productionDeps): Promise<YouTubeOutlet> {
  const channelId = await deps.getChannelId(clientId)
  if (!channelId) return { connected: false, channelId: null }
  const rows = await deps.listActive(clientId)
  return { connected: rows.some((row) => row.account_id === channelId), channelId }
}
