/**
 * POST /api/frame-agent/clients/[id]/drafts
 * Frame agent entry (PM 2026-12-10「直接投」): ask for one brand-new PAUSED draft inside the
 * client's frame. Key scope exactly `ads:frame-launch`. Zero spend here: the draft is built PAUSED
 * under the existing standing rule. Whether it ever goes live is decided by the separate review agent.
 * Body: { draft: AdDraft, dry_run?: boolean }. dry_run = the review runs but never launches.
 */
import { NextRequest, NextResponse } from 'next/server'
import { finishAgentAdsAudit } from '@/lib/auth/agent-ads-audit'
import { agentJson } from '@/lib/auth/agent-ads-call'
import { openFrameAgentCall } from '@/lib/auth/agent-frame-call'
import { publicError } from '@/lib/confirmation-card/http'
import type { AdDraft } from '@/lib/ads-strategy/ad-draft'
import { draftStampedWithIdentity } from '@/lib/ads-strategy/partner-page'
import { issuePausedDraftCardOrBuild } from '@/lib/ads-strategy/paused-draft-submit'
import { frameDraftRefusal } from '@/lib/ads-strategy/frame-launch/entry'
import { inngest } from '@/lib/inngest/client'
import { ADS_FRAME_DRAFT_BUILT } from '@/lib/inngest/ads-events'
import { supabaseAdmin } from '@/lib/supabase'
import { cardContext, clientAds, draftBuildDeps, kernel } from '@/app/api/clients/[id]/meta-ads/paused-draft-card/access'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const clientId = params.id
  const opened = await openFrameAgentCall({ request: req, clientId, action: 'frame_draft_issue', resourceId: null })
  if (!opened.ok) return opened.response
  const finish = async (code: string | null, res: NextResponse) =>
    (await finishAgentAdsAudit(opened.auditId, code)) ? res : agentJson(503, 'audit_unavailable')
  try {
    const body = await readJson(req)
    const raw = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
    if (!raw?.draft || typeof raw.draft !== 'object' || Array.isArray(raw.draft)) {
      return finish('invalid_body', agentJson(400, 'invalid_body'))
    }
    const ads = await clientAds(clientId)
    if (!ads.ok) return finish('client_ads_missing', ads.response)
    const incoming = { ...(raw.draft as AdDraft), clientId }
    delete (incoming as { accessToken?: unknown }).accessToken
    const stamped = draftStampedWithIdentity(incoming, ads.pageId, ads.leadsConfig)
    if (!stamped.ok) return finish('identity', agentJson(409, 'identity', { reason: stamped.reason }))
    const refusal = await frameDraftRefusal(supabaseAdmin, clientId, stamped.draft, new Date())
    if (refusal) return finish('outside_frame', agentJson(409, 'outside_frame', { reason: refusal }))
    const context = await cardContext(clientId, ads.adAccountId)
    const asked = await issuePausedDraftCardOrBuild({
      kernel: kernel(),
      clientId,
      clicker: { kind: 'agent', email: null },
      draft: stamped.draft,
      accountLabel: context.accountLabel,
      review: context.review,
      askerIsOperator: false,
      origin: { kind: 'frame_agent', producer: `agent_key:${opened.keyId}` },
      resolveDeps: () => draftBuildDeps(clientId, ads),
    })
    const draftActionId = asked.built?.draftActionId ?? null
    if (draftActionId) {
      await inngest.send({
        id: `frame_draft_built:${draftActionId}`,
        name: ADS_FRAME_DRAFT_BUILT,
        data: { client_id: clientId, draft_action_id: draftActionId, dry_run: raw.dry_run === true },
      })
    }
    const res = NextResponse.json(
      {
        success: draftActionId !== null,
        draft_action_id: draftActionId,
        card_run_id: asked.card.runId,
        status_line: asked.built?.resultLine ?? asked.waitingReason ?? asked.card.statusLine,
        review_queued: draftActionId !== null,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    )
    return finish(draftActionId ? null : 'not_built', res)
  } catch (error) {
    const mapped = publicError(error)
    return finish('unexpected', agentJson(mapped.status === 500 ? 500 : mapped.status, 'refused', { reason: mapped.message }))
  }
}

async function readJson(req: NextRequest): Promise<unknown> {
  try {
    return await req.json()
  } catch {
    return null
  }
}
