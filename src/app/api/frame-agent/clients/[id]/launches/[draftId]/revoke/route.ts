/**
 * POST /api/frame-agent/clients/[id]/launches/[draftId]/revoke
 * 撤: pause one ad that the frame auto-launch line put live. Key scope exactly `ads:frame-launch`.
 * Called by the PM-side watcher when the PM replies「撤」. Pausing only lowers spend.
 * draftId = the draft's id, or `latest` = the most recent ad this line put live in the last 7 days.
 */
import { NextRequest, NextResponse } from 'next/server'
import { finishAgentAdsAudit } from '@/lib/auth/agent-ads-audit'
import { agentJson } from '@/lib/auth/agent-ads-call'
import { openFrameAgentCall } from '@/lib/auth/agent-frame-call'
import { latestLiveLaunch, revokeFrameLaunch } from '@/lib/ads-strategy/frame-launch/revoke'
import { pausePublished } from '@/lib/meta/ad-publisher'
import { fetchCampaignStatus } from '@/lib/meta/readback'
import { getMetaTokenForClient } from '@/lib/meta/token-manager'
import { supabaseAdmin } from '@/lib/supabase'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { id: string; draftId: string } }) {
  const opened = await openFrameAgentCall({
    request: req, clientId: params.id, action: 'frame_launch_revoke', resourceId: params.draftId,
  })
  if (!opened.ok) return opened.response
  const finish = async (code: string | null, res: NextResponse) =>
    (await finishAgentAdsAudit(opened.auditId, code)) ? res : agentJson(503, 'audit_unavailable')
  if (params.draftId !== 'latest' && !isUuid(params.draftId)) return finish('invalid_draft', agentJson(400, 'invalid_draft'))
  try {
    const now = new Date()
    const draftActionId = params.draftId === 'latest' ? await latestLiveLaunch(supabaseAdmin, params.id, now) : params.draftId
    if (!draftActionId) return finish('nothing_live', agentJson(404, 'nothing_live', { reason: '最近 7 天没有还在投的自动开投广告。' }))
    const result = await revokeFrameLaunch({
      sb: supabaseAdmin,
      clientId: params.id,
      draftActionId,
      requestedBy: `agent_key:${opened.keyId}`,
      now,
      deps: { token: getMetaTokenForClient, pause: (ids, token) => pausePublished(ids, token), readStatus: fetchCampaignStatus },
    })
    if (!result.ok) return finish('revoke_failed', agentJson(result.status, 'revoke_failed', { reason: result.reason }))
    return finish(null, NextResponse.json(
      { success: true, draft_action_id: result.draftActionId, campaign_name: result.campaignName, readback: result.readback, receipt_id: result.receiptId },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    ))
  } catch {
    return finish('unexpected', agentJson(500, 'revoke_failed'))
  }
}
