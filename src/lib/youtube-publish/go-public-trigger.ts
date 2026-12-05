/**
 * Called right after a person's go-public confirmation for a factory Reel has been claimed.
 * Queues the YouTube Shorts side of the same click. Never throws and never delays or changes the
 * Facebook side: whatever happens here, the caller carries on and only the YouTube receipt says why.
 *
 * Only clients with a YouTube channel bound get the event (the binding is that client's opt-in);
 * everyone else is a silent no-op.
 */

import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { getClientChannelId } from './store'
import { YOUTUBE_GO_PUBLIC_REQUESTED_EVENT, type GoPublicEventData } from './workflow'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type GoPublicTriggerResult = 'queued' | 'no_channel' | 'invalid' | 'queue_failed'

export interface GoPublicTriggerDeps {
  getChannelId: (clientId: string) => Promise<string | null>
  send: typeof sendInngestEvent
}

const productionDeps: GoPublicTriggerDeps = { getChannelId: getClientChannelId, send: sendInngestEvent }

export async function requestYouTubeGoPublic(
  click: GoPublicEventData,
  deps: GoPublicTriggerDeps = productionDeps,
): Promise<GoPublicTriggerResult> {
  if (!UUID.test(click.nonce) || !UUID.test(click.workOrderId) || !click.clickedBy || !Number.isFinite(Date.parse(click.clickedAt))) {
    return 'invalid'
  }
  try {
    if (!(await deps.getChannelId(click.clientId))) return 'no_channel'
    // The event id is the click id: the same click can never queue two runs.
    await deps.send({ id: `youtube-go-public:${click.nonce}`, name: YOUTUBE_GO_PUBLIC_REQUESTED_EVENT, data: { ...click } })
    return 'queued'
  } catch {
    return 'queue_failed'
  }
}
