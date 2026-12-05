/**
 * YouTube publishing workflow (design: CLAUDE.md §3 Inngest rule).
 *
 *   youtube.staging.requested   -> private upload of a reviewed factory video + read-back receipt
 *   youtube.public.authorized   -> admin tool: one-time grant consumed -> public step, DRY RUN
 *   youtube.go_public.requested -> a person confirmed going public for this film: the click is re-read
 *                                  from the Facebook record and must be under 30 minutes old, then reuse
 *                                  the private upload (or check the gates that need no copy — the
 *                                  long-video link never passes there — and only then make it) -> one-time
 *                                  grant dated at the click -> public step
 *                                  in EXECUTE mode (still blocked unless all seven gates pass with
 *                                  evidence and YouTube reads back the right channel; `published`
 *                                  only after the read-back says public)
 *
 * retries: 0 on purpose — an upload retried blindly is a duplicate video on the client's channel.
 * All events are cloud-owned (not in WORKER_OWNED_EVENTS).
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { getYouTubePublishToken } from '@/lib/youtube-publish/token'
import {
  runGoPublic,
  runPublicStep,
  runStaging,
  YOUTUBE_GO_PUBLIC_REQUESTED_EVENT,
  YOUTUBE_PUBLIC_AUTHORIZED_EVENT,
  YOUTUBE_STAGING_REQUESTED_EVENT,
  type GoPublicEventData,
  type PublicAuthorizedEventData,
  type PublicStepDeps,
  type PublicStepMode,
  type StagingDeps,
  type StagingEventData,
} from '@/lib/youtube-publish/workflow'
import {
  consumeAuthorization,
  findStagedReceipt,
  getApprovedContentPost,
  getApprovedWorkOrder,
  hasStagingAttempt,
  getClientChannelId,
  insertAuthorization,
  insertReceipt,
} from '@/lib/youtube-publish/store'
import { loadGateResults, loadPreUploadGates } from '@/lib/youtube-publish/gates-loader'
import { verifyRecordedClick } from '@/lib/youtube-publish/click-check'

const getToken = (clientId: string) => getYouTubePublishToken(clientId)

/** The factory's own storage bucket (see src/lib/factory/evaluate.ts). */
const FACTORY_PATH_PREFIX = '/storage/v1/object/public/content-factory/'
const MAX_VIDEO_BYTES = 512 * 1024 * 1024

/** Only the factory's own storage host, no redirects, bounded size and time, video content only. */
export async function fetchFactoryVideo(url: string, fetchImpl: typeof fetch = fetch): Promise<Blob> {
  const allowedHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'https://invalid.invalid').hostname
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.hostname !== allowedHost || u.port !== '' || u.username || u.password || !u.pathname.startsWith(FACTORY_PATH_PREFIX)) {
    throw new Error('video host not allowed')
  }
  const res = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) })
  if (!res.ok) throw new Error(`video download failed (${res.status})`)
  if (!(res.headers.get('content-type') ?? '').startsWith('video/')) throw new Error('not a video')
  if (Number(res.headers.get('content-length') ?? '0') > MAX_VIDEO_BYTES) throw new Error('video too large')
  // Stream with a byte cap: content-length may be absent (chunked) or wrong.
  const reader = res.body?.getReader()
  if (!reader) throw new Error('empty video body')
  const parts: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_VIDEO_BYTES) {
      await reader.cancel()
      throw new Error('video too large')
    }
    parts.push(value)
  }
  return new Blob(parts as BlobPart[], { type: res.headers.get('content-type') ?? 'video/mp4' })
}

const stagingDeps: StagingDeps = {
  getChannelId: getClientChannelId,
  getWorkOrder: getApprovedWorkOrder,
  getContentPost: getApprovedContentPost,
  alreadyStaged: hasStagingAttempt,
  getToken,
  fetchVideo: fetchFactoryVideo,
  saveReceipt: insertReceipt,
}

const publicStepDeps: PublicStepDeps = {
  consume: (nonce, clientId) => consumeAuthorization(nonce, clientId),
  getStaged: (c, v) => findStagedReceipt(c, { videoId: v }),
  getChannelId: getClientChannelId,
  getToken,
  buildGates: (clientId, staged, token) => loadGateResults(clientId, staged, token),
  saveReceipt: insertReceipt,
}

export const youtubeStaging = inngest.createFunction(
  {
    id: `${CLOUD_FN_PREFIX}youtube-staging`,
    name: 'YouTube — stage approved factory video (private)',
    retries: 0,
    concurrency: { limit: 1 },
  },
  { event: YOUTUBE_STAGING_REQUESTED_EVENT },
  async ({ event, step }) => {
    const data = event.data as StagingEventData
    return step.run('stage', () => runStaging(data, stagingDeps))
  },
)

/** Shares the staging function's single lane in spirit: one public step at a time, never retried. */
export const youtubePublicStep = inngest.createFunction(
  {
    id: `${CLOUD_FN_PREFIX}youtube-public-step`,
    name: 'YouTube — public step (admin dry run / confirmed click)',
    retries: 0,
    concurrency: { limit: 1 },
    // Each grant (admin tool) or click (go-public) carries its own uuid; a re-delivered event is dropped.
    idempotency: 'event.data.nonce',
  },
  [{ event: YOUTUBE_PUBLIC_AUTHORIZED_EVENT }, { event: YOUTUBE_GO_PUBLIC_REQUESTED_EVENT }],
  async ({ event, step }) => {
    if (event.name === YOUTUBE_GO_PUBLIC_REQUESTED_EVENT) {
      const data = event.data as GoPublicEventData
      return step.run('go-public', () => runGoPublic(data, {
        verifyClick: (ev) => verifyRecordedClick(ev),
        now: () => new Date(),
        getChannelId: getClientChannelId,
        findStaged: (c, w) => findStagedReceipt(c, { workOrderId: w }),
        preUploadGates: async (c, w) => {
          const order = await getApprovedWorkOrder(c, w)
          return order ? loadPreUploadGates(c, w, order.title) : null
        },
        stage: (ev) => runStaging(ev, stagingDeps),
        grant: insertAuthorization,
        publicStep: (ev) => runPublicStep(ev, publicStepDeps, 'execute'),
        saveReceipt: insertReceipt,
      }))
    }
    const data = event.data as PublicAuthorizedEventData
    const mode: PublicStepMode = 'dry_run' // the admin tool never publishes
    return step.run('public-step', () => runPublicStep(data, publicStepDeps, mode))
  },
)
