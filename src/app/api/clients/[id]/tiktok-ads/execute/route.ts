/**
 * POST /api/clients/[id]/tiktok-ads/execute
 *
 * P18.C.2+3: Execute a TikTok Ads action (pause campaign, lower budget).
 *
 * Internal operators only, and only changes that cannot add spend. Every
 * client shares one TikTok access token, so the advertiser must be proven to
 * be this client's before anything is touched. Reactivating a campaign and
 * raising a budget stay with the PM in TikTok Ads Manager itself (403
 * `pm_only`), the same line the Google and Meta paths hold.
 *
 * Body JSON:
 *   action_type             — 'ads.pause_campaign' | 'ads.adjust_bid'
 *   campaign_id             — TikTok campaign ID string
 *   tiktok_advertiser_id    — TikTok advertiser account ID (overrides env)
 *   params?                 — extra params:
 *     new_daily_budget        (adjust_bid only) — new budget in whole currency units
 *                             (AUD/NZD); must be lower than today's, by at most 20%
 *     execution_item_id       — optional link to flywheel execution item
 *
 * Responses:
 *   200  { success, actionId, campaignId, before, after }
 *   400  missing required fields
 *   403  not an internal operator, advertiser not proven to be this client's
 *        (code advertiser_not_registered), or a change that could add spend
 *        (reactivate / budget increase → code pm_only)
 *   422  unsupported action_type / budget out of ±20% safe range
 *   424  TIKTOK_ADS_ACCESS_TOKEN not configured
 *   502  TikTok Marketing API call failed
 */

import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import {
  getCampaign,
  setCampaignStatus,
  setCampaignBudget,
  loadTikTokAdsCreds,
} from '@/lib/tiktok-ads/client'
import { checkBudgetWithinSafeRange } from '@/lib/tiktok-ads/guardrails'
import { clientOwnsTikTokAdvertiser } from '@/lib/tiktok-ads/ownership'
import { ADS_ACTION_TYPE } from '@/lib/flywheel/vocabulary'
import { resolveAndLogAdsExpectedMetric } from '@/lib/flywheel/ads-expected-metric'

// Supported action types — none of them can add spend.
const SUPPORTED_ACTION_TYPES: ReadonlySet<string> = new Set([
  ADS_ACTION_TYPE.PAUSE_CAMPAIGN,
  ADS_ACTION_TYPE.ADJUST_BID,
])

// Known actions that would add spend: refused here, left to the PM.
const PM_ONLY_ACTION_TYPES: ReadonlySet<string> = new Set([
  ADS_ACTION_TYPE.REACTIVATE_CAMPAIGN,
])

const PM_ONLY_MESSAGE =
  'This change could add spend, so ME does not make it. ' +
  'The PM makes it in TikTok Ads Manager directly.'

interface RouteParams {
  params: { id: string }
}

interface ExecuteBody {
  action_type:           string
  campaign_id:           string
  tiktok_advertiser_id?: string
  params?: {
    new_daily_budget?:   unknown
    execution_item_id?:  string
  }
}

export async function POST(req: NextRequest, { params }: RouteParams): Promise<NextResponse> {
  const clientId = params.id

  // ── Auth ─────────────────────────────────────────────────────────────────
  // Internal operators only: a paid client's own staff must not be able to
  // change ads through the shared access token.
  const access = await requireOperatorAccess(clientId)
  if (!access.ok) {
    return NextResponse.json({ error: access.error }, { status: access.status })
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let body: ExecuteBody
  try {
    body = await req.json() as ExecuteBody
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const { action_type, campaign_id, tiktok_advertiser_id, params: actionParams = {} } = body

  if (!action_type || !campaign_id) {
    return NextResponse.json(
      { error: 'action_type and campaign_id are required' },
      { status: 400 },
    )
  }

  if (PM_ONLY_ACTION_TYPES.has(action_type)) {
    return NextResponse.json({ error: PM_ONLY_MESSAGE, code: 'pm_only' }, { status: 403 })
  }

  if (!SUPPORTED_ACTION_TYPES.has(action_type)) {
    return NextResponse.json(
      {
        error: `Unsupported action_type: "${action_type}". ` +
               `Supported: ${Array.from(SUPPORTED_ACTION_TYPES).join(', ')}`,
      },
      { status: 422 },
    )
  }

  // ── Credentials ───────────────────────────────────────────────────────────
  const creds = loadTikTokAdsCreds(tiktok_advertiser_id)
  if (!creds) {
    const missing: string[] = []
    if (!process.env.TIKTOK_ADS_ACCESS_TOKEN) missing.push('TIKTOK_ADS_ACCESS_TOKEN')
    if (!tiktok_advertiser_id && !process.env.TIKTOK_ADS_ADVERTISER_ID) {
      missing.push('tiktok_advertiser_id (body) or TIKTOK_ADS_ADVERTISER_ID (env)')
    }
    return NextResponse.json(
      { error: `TikTok Ads not configured. Missing: ${missing.join(', ')}` },
      { status: 424 },
    )
  }

  // ── Advertiser ownership ──────────────────────────────────────────────────
  // Checked on the advertiser actually used (body value or env fallback): the
  // shared token reaches every advertiser it was granted on.
  if (!(await clientOwnsTikTokAdvertiser(clientId, creds.advertiserId))) {
    return NextResponse.json(
      {
        error: 'This TikTok advertiser is not registered to this client, so ME will not change it.',
        code:  'advertiser_not_registered',
      },
      { status: 403 },
    )
  }

  // ── Fetch before-state ────────────────────────────────────────────────────
  let beforeDetails: Awaited<ReturnType<typeof getCampaign>>
  try {
    beforeDetails = await getCampaign(creds, campaign_id)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: `TikTok API error: ${msg}` }, { status: 502 })
  }
  if (!beforeDetails) {
    return NextResponse.json(
      { error: 'Failed to fetch campaign details from TikTok. Check campaign_id and access token.' },
      { status: 502 },
    )
  }

  const before = {
    campaign_id:   beforeDetails.campaign_id,
    campaign_name: beforeDetails.campaign_name,
    status:        beforeDetails.status,
    budget:        beforeDetails.budget,
    budget_mode:   beforeDetails.budget_mode,
  }

  // Outcome metric from the campaign's own objective, resolved before the API
  // call so the audit row can never be written against an unmeasurable metric.
  const expectedMetric = resolveAndLogAdsExpectedMetric(
    { objective: beforeDetails.objective_type },
    'tiktok-ads/execute',
  )

  // ── Execute action ────────────────────────────────────────────────────────
  let after: typeof before
  let actionSuccess: boolean

  try {
    if (action_type === ADS_ACTION_TYPE.PAUSE_CAMPAIGN) {
      actionSuccess = await setCampaignStatus(creds, campaign_id, 'DISABLE')
      after = { ...before, status: 'DISABLE' }

    } else if (action_type === ADS_ACTION_TYPE.ADJUST_BID) {
      const newBudget = actionParams.new_daily_budget
      if (typeof newBudget !== 'number' || !Number.isSafeInteger(newBudget) || newBudget <= 0) {
        return NextResponse.json(
          { error: 'params.new_daily_budget (positive whole number) is required for ads.adjust_bid' },
          { status: 400 },
        )
      }

      if (before.budget_mode === 'BUDGET_MODE_INFINITE') {
        return NextResponse.json(
          { error: 'Cannot adjust budget: campaign uses BUDGET_MODE_INFINITE (no daily budget)' },
          { status: 422 },
        )
      }

      // Only lowering is allowed. Fails closed when today's budget is unreadable.
      const currentBudget = before.budget
      if (typeof currentBudget !== 'number' || !Number.isFinite(currentBudget) || newBudget >= currentBudget) {
        return NextResponse.json(
          {
            error: PM_ONLY_MESSAGE,
            code:  'pm_only',
            current_budget: typeof currentBudget === 'number' && Number.isFinite(currentBudget) ? currentBudget : null,
          },
          { status: 403 },
        )
      }

      // Safety guardrail: at most 20% lower
      const guardrail = checkBudgetWithinSafeRange(before.budget, newBudget)
      if (!guardrail.ok) {
        return NextResponse.json(
          { error: guardrail.reason, minBudget: guardrail.minBudget, maxBudget: guardrail.maxBudget },
          { status: 422 },
        )
      }

      actionSuccess = await setCampaignBudget(creds, campaign_id, newBudget)
      after = { ...before, budget: newBudget }

    } else {
      // Should never reach here — SUPPORTED_ACTION_TYPES guard above
      return NextResponse.json({ error: 'Internal: unhandled action_type' }, { status: 500 })
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return NextResponse.json({ error: `TikTok API error: ${msg}` }, { status: 502 })
  }

  if (!actionSuccess) {
    return NextResponse.json(
      { error: 'TikTok Marketing API returned an error for this operation. Check campaign status and permissions.' },
      { status: 502 },
    )
  }

  // ── Record in flywheel_actions ────────────────────────────────────────────
  const { data: actionRow, error: insertErr } = await supabaseAdmin
    .from('flywheel_actions')
    .insert({
      client_id:         clientId,
      execution_item_id: actionParams.execution_item_id ?? null,
      flywheel:          'ads',
      action_type,
      execution_mode:    'third_party',
      vendor:            'tiktok_ads',
      payload:           {
        before,
        after,
        advertiser_id:  creds.advertiserId,
        // Who made the change: this is an internal-only write path.
        operator_email: access.user.email ?? null,
      },
      expected_metric:   expectedMetric,
    })
    .select('id')
    .single()

  if (insertErr) {
    // Non-fatal: the action succeeded, only the audit log failed
    console.error('[tiktok-ads/execute] flywheel_actions insert error:', insertErr.message)
  }

  return NextResponse.json({
    success:    true,
    actionId:   actionRow?.id ?? null,
    campaignId: campaign_id,
    before,
    after,
  })
}
