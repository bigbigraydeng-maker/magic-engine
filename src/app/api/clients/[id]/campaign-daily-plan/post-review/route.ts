/**
 * PATCH /api/clients/[id]/campaign-daily-plan/post-review
 *
 * Records the review of one Facebook Post inside the existing seven-day
 * plan: a person's decision, or (`action: 'approve_ai'`) an agent's approval,
 * which is stored as an agent's and never as a person's. This route never creates content_posts, calls a provider, schedules,
 * or publishes. Review is bound to the exact client, campaign, latest plan,
 * content revision and review revision supplied by the loaded UI.
 */
import { randomUUID } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { supabaseAdmin } from '@/lib/supabase'
import {
  CAMPAIGN_DAILY_PLAN_KIND,
  CampaignDailyPostReviewCommandSchema,
  CampaignDailyPostReviewMetaSchema,
  isReviewablePostDate,
  type CampaignDailyPlanData,
  type CampaignDailyPostReviewCommand,
  type CampaignDailyPostReviewMeta,
} from '@/lib/campaign/daily-plan'
import {
  aiPostReviewDecision,
  aiPostReviewRefusal,
  isAiReviewRequest,
  postReviewPasses,
  readAiPostReview,
  type AiPostReview,
  type Refusal,
} from '@/lib/campaign/daily-plan-ai-review'
import { buildDailyPlanAutoChecks } from '@/lib/campaign/daily-plan-first-comment'
import {
  POST_HUMAN_CHECK_KEYS,
  checklistPasses,
  hasChecklistFailure,
  isValidContentSourceRef,
  validateContentChecklist,
  type ContentCheckItemResult,
} from '@/lib/social/content-review'

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : JSON.stringify(error)
}

function conflict(error: string) {
  return NextResponse.json({ success: false, error }, { status: 409 })
}

function refused(refusal: Refusal) {
  const { status, error, detail } = refusal
  return NextResponse.json({ success: false, error, ...(detail ? { detail } : {}) }, { status })
}

interface ReviewRequest {
  command: Omit<CampaignDailyPostReviewCommand, 'checklist_human'>
  items: ContentCheckItemResult[]
  /** Set only for an agent's approval. */
  ai: AiPostReview | null
}

/** An agent's approval can end in a public post, so only internal staff accounts may send one (same bar as films). */
async function readAiRequest(clientId: string, body: unknown): Promise<ReviewRequest | NextResponse> {
  const staff = await requireGlobalAdmin()
  if (!staff.ok) return NextResponse.json({ success: false, error: 'ADMIN_REVIEW_REQUIRED' }, { status: staff.status })
  const ai = await readAiPostReview(supabaseAdmin, clientId, body)
  return ai.ok ? { command: ai.command, items: ai.items, ai } : refused(ai)
}

function readHumanRequest(body: unknown, role: string): ReviewRequest | NextResponse {
  const parsed = CampaignDailyPostReviewCommandSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'INVALID_REVIEW_COMMAND', details: parsed.error.flatten() },
      { status: 400 }
    )
  }
  const command = parsed.data
  if (command.verdict === 'PASS' && role !== 'admin') {
    return NextResponse.json({ success: false, error: 'ADMIN_REVIEW_REQUIRED' }, { status: 403 })
  }
  const humanChecklist = validateContentChecklist(command.checklist_human, POST_HUMAN_CHECK_KEYS, 'HUMAN')
  if (!humanChecklist.ok) {
    return NextResponse.json({ success: false, error: 'INVALID_CHECKLIST', detail: humanChecklist.error }, { status: 400 })
  }
  if (command.verdict === 'PASS' && !checklistPasses(humanChecklist.items)) {
    return NextResponse.json({ success: false, error: 'HUMAN_CHECKLIST_INCOMPLETE' }, { status: 422 })
  }
  if (command.verdict === 'NEEDS_REVISION' && !hasChecklistFailure(humanChecklist.items)) {
    return NextResponse.json({ success: false, error: 'REVISION_REQUIRES_FAILED_CHECK' }, { status: 400 })
  }
  return { command, items: humanChecklist.items, ai: null }
}

function isHttpsUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

function hasUniqueDates(values: Array<{ date?: string }>): boolean {
  const dates = values.map(value => value?.date)
  return dates.every(date => typeof date === 'string') && new Set(dates).size === dates.length
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const clientId = params.id
  const access = await requirePaidClientAccess(clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }

  const body: unknown = await req.json().catch(() => null)
  const request = isAiReviewRequest(body) ? await readAiRequest(clientId, body) : readHumanRequest(body, access.role)
  if (request instanceof NextResponse) return request
  const { command, items: reviewItems, ai } = request
  const sourceRefs = reviewItems
    .map(item => item.source_ref)
    .filter((sourceRef): sourceRef is string => Boolean(sourceRef))
  if (sourceRefs.some(sourceRef => !isValidContentSourceRef(sourceRef))) {
    return NextResponse.json({ success: false, error: 'INVALID_CHECKLIST_SOURCE_REF' }, { status: 400 })
  }
  const assetRefs = sourceRefs.filter(sourceRef => sourceRef.startsWith('client_asset:'))
  if (assetRefs.length > 0) {
    const assetIds = Array.from(new Set(assetRefs.map(sourceRef => sourceRef.slice('client_asset:'.length))))
    const { data: sourceAssets, error: sourceError } = await supabaseAdmin
      .from('client_assets')
      .select('id')
      .eq('client_id', clientId)
      .in('id', assetIds)
    if (sourceError) return NextResponse.json({ success: false, error: 'CHECKLIST_SOURCE_LOOKUP_FAILED' }, { status: 500 })
    if ((sourceAssets ?? []).length !== assetIds.length) {
      return NextResponse.json({ success: false, error: 'CHECKLIST_SOURCE_NOT_OWNED_BY_CLIENT' }, { status: 400 })
    }
  }

  try {
    // Select the latest plan under this client + campaign. The body plan_id
    // is compared afterwards so an old UI cannot update a superseded row.
    const { data: rows, error: readError } = await supabaseAdmin
      .from('social_plans')
      .select('id, plan_data, created_at')
      .eq('client_id', clientId)
      .eq('campaign_id', command.campaign_id)
      .contains('plan_data', { plan_kind: CAMPAIGN_DAILY_PLAN_KIND })
      .order('created_at', { ascending: false })
      .limit(1)

    if (readError) throw readError
    const row = rows?.[0] ?? null
    if (!row) {
      return NextResponse.json({ success: false, error: 'PLAN_NOT_FOUND' }, { status: 404 })
    }
    if (row.id !== command.plan_id) return conflict('PLAN_SUPERSEDED')

    const planData = row.plan_data as unknown as CampaignDailyPlanData
    if (
      !planData ||
      planData.plan_kind !== CAMPAIGN_DAILY_PLAN_KIND ||
      planData.campaign_id !== command.campaign_id ||
      !Array.isArray(planData.days) ||
      !Array.isArray(planData.bundles) ||
      !hasUniqueDates(planData.days) ||
      !hasUniqueDates(planData.bundles)
    ) {
      return conflict('PLAN_STATE_INVALID')
    }
    const planRevision = planData.command_meta?.received_at
    if (!planRevision || planRevision !== command.expected_plan_revision) {
      return conflict('PLAN_REVISION_MISMATCH')
    }

    const bundle = planData.bundles.find(item => item.date === command.date)
    if (!isReviewablePostDate(planData, command.date) || !bundle?.post) {
      return NextResponse.json({ success: false, error: 'POST_DATE_NOT_FOUND' }, { status: 404 })
    }

    let currentReview: CampaignDailyPostReviewMeta | null = null
    if (planData.review_meta !== undefined) {
      const reviewParsed = CampaignDailyPostReviewMetaSchema.safeParse(planData.review_meta)
      if (
        !reviewParsed.success ||
        reviewParsed.data.plan_revision !== planRevision ||
        Object.keys(reviewParsed.data.posts).some(date => !isReviewablePostDate(planData, date))
      ) {
        return conflict('REVIEW_STATE_INVALID')
      }
      currentReview = reviewParsed.data
    }

    if ((currentReview?.revision ?? null) !== command.expected_review_revision) {
      return conflict('REVIEW_CONFLICT')
    }

    if (ai) {
      const refusal = aiPostReviewRefusal({
        previous: currentReview?.posts[command.date],
        rejectedPosts: planData.human_rejected_posts,
        planRevision,
        post: bundle.post,
        review: ai,
        now: new Date(),
      })
      if (refusal) return refused(refusal)
    }

    const reason = command.verdict === 'NEEDS_REVISION' ? command.reason!.trim() : null
    // The server computes the first-comment AUTO checks from the stored plan
    // copy, so PASS never depends on client-supplied check results.
    const autoChecks = buildDailyPlanAutoChecks({ post: bundle.post, planId: row.id, date: command.date })
    const previous = currentReview?.posts[command.date]
    const previousHumanChecklist = previous?.checklist.filter(item => item.judge === 'HUMAN') ?? []
    const checklistUnchanged = JSON.stringify(previousHumanChecklist) === JSON.stringify(reviewItems)
    if (
      command.verdict === 'NEEDS_REVISION' &&
      previous?.verdict === command.verdict &&
      previous?.reason === reason &&
      checklistUnchanged
    ) {
      return NextResponse.json({ success: true, changed: false, review_revision: currentReview?.revision ?? null })
    }

    // PASS is allowed only while the Post is still complete and its image is
    // a usable asset owned by this client. NEEDS_REVISION intentionally has
    // no such requirement, otherwise a reviewer could not reject bad input.
    if (command.verdict === 'PASS') {
      const post = bundle.post
      const copyComplete = Boolean(
        post.hook?.trim() &&
        post.body?.trim() &&
        post.cta?.trim() &&
        isHttpsUrl(post.cta_url) &&
        post.image_asset_id
      )
      if (!copyComplete) {
        return NextResponse.json({ success: false, error: 'POST_NOT_READY' }, { status: 422 })
      }

      const { data: asset, error: assetError } = await supabaseAdmin
        .from('client_assets')
        .select('id, storage_url, mime_type, status, archived_at')
        .eq('client_id', clientId)
        .eq('id', post.image_asset_id)
        .maybeSingle()
      if (assetError) throw assetError
      if (
        !asset ||
        asset.archived_at != null ||
        asset.status !== 'analyzed' ||
        typeof asset.storage_url !== 'string' ||
        asset.storage_url.trim().length === 0 ||
        typeof asset.mime_type !== 'string' ||
        !asset.mime_type.startsWith('image/')
      ) {
        return NextResponse.json({ success: false, error: 'POST_IMAGE_NOT_READY' }, { status: 422 })
      }

      const failedAutoChecks = autoChecks.filter(item => item.outcome !== 'PASS')
      if (failedAutoChecks.length > 0) {
        return NextResponse.json({
          success: false,
          error: 'AUTO_CHECKS_FAILED',
          failed_checks: failedAutoChecks.map(item => ({ key: item.key, detail: item.detail })),
        }, { status: 422 })
      }
    }

    // An agent repeating an approval that still counts changes nothing: a new review revision would make the plan's
    // existing queue receipt stale.
    if (ai && postReviewPasses(previous, bundle.post)) {
      return NextResponse.json({ success: true, changed: false, review_revision: currentReview?.revision ?? null })
    }

    const now = new Date().toISOString()
    const nextReview: CampaignDailyPostReviewMeta = {
      schema_version: 1,
      plan_revision: planRevision,
      revision: randomUUID(),
      updated_at: now,
      posts: {
        ...(currentReview?.posts ?? {}),
        [command.date]: ai
          ? aiPostReviewDecision({ review: ai, autoChecks, submittedBy: { id: access.user.id, email: access.user.email ?? 'unknown' }, now })
          : {
              verdict: command.verdict,
              reason,
              reviewed_at: now,
              reviewed_by_user_id: access.user.id,
              reviewer_role: access.role,
              checklist: [...reviewItems, ...autoChecks],
            },
      },
    }
    const nextPlanData: CampaignDailyPlanData = { ...planData, review_meta: nextReview }
    const revisionFilter = {
      plan_kind: CAMPAIGN_DAILY_PLAN_KIND,
      command_meta: { received_at: planRevision },
    }

    // Atomic compare-and-set. The first decision only matches a missing/null
    // review_meta; later decisions must match the exact previous review token.
    // If another reviewer or a new plan wins the race, no row is returned.
    const updateQuery = supabaseAdmin
      .from('social_plans')
      .update({ plan_data: nextPlanData })
      .eq('id', row.id)
      .eq('client_id', clientId)
      .eq('campaign_id', command.campaign_id)
      .contains('plan_data', revisionFilter)

    const { data: updated, error: updateError } = currentReview
      ? await updateQuery
          .contains('plan_data', { review_meta: { revision: currentReview.revision } })
          .select('id')
          .maybeSingle()
      : await updateQuery
          .is('plan_data->review_meta', null)
          .select('id')
          .maybeSingle()

    if (updateError) throw updateError
    if (!updated) return conflict('REVIEW_CONFLICT')

    return NextResponse.json({ success: true, changed: true, review_revision: nextReview.revision })
  } catch (error: unknown) {
    return NextResponse.json({ success: false, error: errorMessage(error) }, { status: 500 })
  }
}
