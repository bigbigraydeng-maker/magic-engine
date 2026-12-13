/**
 * Frame auto-launch line (PM 2026-12-10「直接投」), two event-driven functions, no cron:
 *  1. ads.frame_draft.built  → review agent; PASS launches, FAIL/unreadable does not; Telegram one line.
 *  2. ads.frame_launch.live  → data agent reads spend / results at T+1, T+3, T+7 (read-only).
 * 🔴 retries: 0 on the launch step: a retry could re-issue a go-live card. The go-live claim is
 *    conditional (awaiting_approval only), so even a duplicate run cannot launch twice.
 * 🔴 New functions need a manual Sync of /api/inngest in the Inngest dashboard, or they silently never run.
 */
import { z } from 'zod'
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { ADS_FRAME_DRAFT_BUILT, ADS_FRAME_LAUNCH_LIVE } from '../ads-events'
import { supabaseAdmin } from '@/lib/supabase'
import { createKernel } from '@/lib/kernel'
import { executeConfirmedGoLive } from '@/app/api/clients/[id]/go-live-cards/execute'
import { runFrameLaunch, type FrameLaunchDeps } from '@/lib/ads-strategy/frame-launch/launch'
import { fetchLandingText } from '@/lib/ads-strategy/frame-launch/review'
import { askHaiku, fetchFrameImage, metaFrameUrls } from '@/lib/ads-strategy/frame-launch/review-vision'
import { telegramNotify } from '@/lib/ads-strategy/frame-launch/notify'
import { READOUT_DAYS, readOnce, type ReadoutDeps } from '@/lib/ads-strategy/frame-launch/readout'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { fetchAdSetReadback } from '@/lib/meta/readback'
import { getAdsetDailyInsights } from '@/lib/meta/adset-insights'

export const ADS_FRAME_REVIEW_FN_ID = `${CLOUD_FN_PREFIX}ads-frame-review-launch`
export const ADS_FRAME_READOUT_FN_ID = `${CLOUD_FN_PREFIX}ads-frame-launch-readout`
const DAY_MS = 24 * 60 * 60 * 1000

const BuiltPayload = z.object({
  client_id: z.string().uuid(),
  draft_action_id: z.string().uuid(),
  dry_run: z.boolean().optional(),
})
const LivePayload = z.object({
  client_id: z.string().uuid(),
  draft_action_id: z.string().uuid(),
  launched_at: z.string().datetime(),
})

/** The ad account the draft was built in (clients can have several). Null = unknown → frames unreadable. */
async function adAccountOf(clientId: string, draftActionId: string): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('flywheel_actions')
    .select('payload')
    .eq('id', draftActionId)
    .eq('client_id', clientId)
    .maybeSingle()
  const id = (data as { payload?: { adAccountId?: unknown } } | null)?.payload?.adAccountId
  if (typeof id !== 'string' || id.trim() === '') return null
  return id.startsWith('act_') ? id : `act_${id}`
}

/** Production wiring. Meta reads use the client's own token; nothing here writes Meta except the go-live path. */
export async function productionLaunchDeps(clientId: string, draftActionId: string): Promise<FrameLaunchDeps> {
  const token = await getMetaTokenForClient(clientId)
  const account = await adAccountOf(clientId, draftActionId)
  return {
    review: {
      fetchPage: fetchLandingText,
      vision: {
        frameUrls: token && account ? metaFrameUrls(token, account) : async () => [],
        fetchImage: fetchFrameImage,
        ask: askHaiku,
      },
    },
    notify: telegramNotify,
    execute: (a) => executeConfirmedGoLive(a),
  }
}

export function createAdsFrameReviewFunction(
  run: typeof runFrameLaunch = runFrameLaunch,
  depsFor: (clientId: string, draftActionId: string) => Promise<FrameLaunchDeps> = productionLaunchDeps,
) {
  return inngest.createFunction(
    {
      id: ADS_FRAME_REVIEW_FN_ID,
      name: 'Ads: frame auto-launch review (PASS launches, FAIL does not)',
      retries: 0,
      concurrency: { limit: 1, key: 'event.data.client_id' },
    },
    { event: ADS_FRAME_DRAFT_BUILT },
    async ({ event, step }) => {
      const parsed = BuiltPayload.safeParse(event.data)
      if (!parsed.success) return { status: 'invalid_payload' as const }
      const { client_id: clientId, draft_action_id: draftActionId } = parsed.data
      const dryRun = parsed.data.dry_run === true
      const result = await step.run(`review-launch-${draftActionId}`, async () => {
        const r = await run({
          kernel: createKernel(supabaseAdmin),
          clientId,
          draftActionId,
          dryRun,
          now: new Date(),
          deps: await depsFor(clientId, draftActionId),
        })
        return { outcome: r.outcome, reason: r.reason, reviewReceiptId: r.reviewReceiptId, launchReceiptId: r.launchReceiptId, notified: r.notified }
      })
      // error = may be live: still schedule the T+1/3/7 readouts so nothing spends unseen.
      if (result.outcome === 'live' || result.outcome === 'error') {
        await step.sendEvent('frame-launch-live', {
          name: ADS_FRAME_LAUNCH_LIVE,
          data: { client_id: clientId, draft_action_id: draftActionId, launched_at: new Date().toISOString() },
          id: `frame_launch_live:${draftActionId}`,
        })
      }
      return { status: result.outcome, ...result }
    },
  )
}

// Lazy wrappers: other tests mock these modules partially; nothing is read at import time.
export const productionReadoutDeps: ReadoutDeps = {
  token: (clientId) => getMetaTokenForClient(clientId),
  adSet: (id, token) => fetchAdSetReadback(id, token),
  insights: (account, token, since, until) => getAdsetDailyInsights(account, token, since, until),
}

export function createAdsFrameReadoutFunction(deps: ReadoutDeps = productionReadoutDeps) {
  return inngest.createFunction(
    {
      id: ADS_FRAME_READOUT_FN_ID,
      name: 'Ads: frame auto-launch readout T+1/T+3/T+7 (read-only)',
      retries: 2,
    },
    { event: ADS_FRAME_LAUNCH_LIVE },
    async ({ event, step }) => {
      const parsed = LivePayload.safeParse(event.data)
      if (!parsed.success) return { status: 'invalid_payload' as const }
      const { client_id: clientId, draft_action_id: draftActionId } = parsed.data
      const launchedAt = new Date(parsed.data.launched_at)
      const done: { day: number; receiptId: string | null }[] = []
      for (const day of READOUT_DAYS) {
        await step.sleepUntil(`wait-t${day}`, new Date(launchedAt.getTime() + day * DAY_MS))
        const r = await step.run(`readout-t${day}`, async () => {
          const out = await readOnce({ sb: supabaseAdmin, clientId, draftActionId, launchedAt, day, now: new Date(), deps })
          return { receiptId: out.receiptId, reason: out.reason ?? null }
        })
        done.push({ day, receiptId: r.receiptId })
      }
      return { status: 'done' as const, readouts: done }
    },
  )
}

export const adsFrameReviewLaunch = createAdsFrameReviewFunction()
export const adsFrameLaunchReadout = createAdsFrameReadoutFunction()
