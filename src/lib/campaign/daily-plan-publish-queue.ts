/**
 * Daily Plan — the no-publish "ready" receipt (`publish_queue_meta`) for a plan whose Posts all passed review.
 *
 * Shared by the person's route (POST /api/clients/[id]/campaign-daily-plan/publish-queue) and the system's standing
 * authorisation (daily-plan-auto-authorize.ts), so both write exactly the same receipt under the same checks. It
 * never schedules, publishes or calls a publishing provider; it emits the `daily_plan.publish_queue.ready` event.
 * Database errors are thrown; refusals come back as `{ ok: false }` with the status the route answers.
 *
 * A receipt is never overwritten, with one exception only the system can ask for (`replaceRequestId`): its own
 * receipt, gone stale because a Post's review changed after it, on a plan that never sent, failed or recalled
 * anything. That one is replaced compare-and-set on its request id, so the plan is not stuck for good.
 */
import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import {
  CAMPAIGN_DAILY_PLAN_KIND,
  CampaignDailyPostReviewMetaSchema,
  CampaignDailyPublishQueueMetaSchema,
  isReviewablePostDate,
  type CampaignDailyPlanData,
  type CampaignDailyPostReviewMeta,
  type CampaignDailyPublishQueueCommand,
  type CampaignDailyPublishQueueMeta,
} from '@/lib/campaign/daily-plan'
import { CampaignDailyPublishMetaSchema } from '@/lib/campaign/daily-plan-publish'
import { postChecklistPasses } from '@/lib/social/content-review'

export const DAILY_PLAN_PUBLISH_QUEUE_READY_EVENT = 'daily_plan.publish_queue.ready' as const

export type PublishQueueOutcome =
  | { ok: true; changed: boolean; receipt: CampaignDailyPublishQueueMeta }
  | { ok: false; status: 404 | 409 | 422; error: string; not_ready?: Array<Record<string, unknown>> }

type Refusal = Extract<PublishQueueOutcome, { ok: false }>

interface LoadedPlan {
  rowId: string
  planData: CampaignDailyPlanData
  planRevision: string
  review: CampaignDailyPostReviewMeta
}

function conflict(error: string): Refusal {
  return { ok: false, status: 409, error }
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

function planShapeOk(planData: CampaignDailyPlanData | null, campaignId: string): planData is CampaignDailyPlanData {
  return Boolean(
    planData &&
    planData.plan_kind === CAMPAIGN_DAILY_PLAN_KIND &&
    planData.campaign_id === campaignId &&
    Array.isArray(planData.days) &&
    Array.isArray(planData.bundles) &&
    hasUniqueDates(planData.days) &&
    hasUniqueDates(planData.bundles),
  )
}

/** The newest plan of the campaign, re-verified against the revisions the caller saw. */
async function loadPlan(clientId: string, command: CampaignDailyPublishQueueCommand): Promise<LoadedPlan | Refusal> {
  const { data: rows, error } = await supabaseAdmin
    .from('social_plans')
    .select('id, plan_data, created_at')
    .eq('client_id', clientId)
    .eq('campaign_id', command.campaign_id)
    .contains('plan_data', { plan_kind: CAMPAIGN_DAILY_PLAN_KIND })
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw error
  const row = rows?.[0] ?? null
  if (!row) return { ok: false, status: 404, error: 'PLAN_NOT_FOUND' }
  if (row.id !== command.plan_id) return conflict('PLAN_SUPERSEDED')

  const planData = (row.plan_data ?? null) as CampaignDailyPlanData | null
  if (!planShapeOk(planData, command.campaign_id)) return conflict('PLAN_STATE_INVALID')
  const planRevision = planData.command_meta?.received_at
  if (!planRevision || planRevision !== command.expected_plan_revision) return conflict('PLAN_REVISION_MISMATCH')

  const parsed = CampaignDailyPostReviewMetaSchema.safeParse(planData.review_meta)
  if (
    !parsed.success ||
    parsed.data.plan_revision !== planRevision ||
    Object.keys(parsed.data.posts).some(date => !isReviewablePostDate(planData, date))
  ) {
    return conflict('REVIEW_STATE_INVALID')
  }
  if (parsed.data.revision !== command.expected_review_revision) return conflict('REVIEW_REVISION_MISMATCH')
  return { rowId: row.id, planData, planRevision, review: parsed.data }
}

/** Every Post must be PASS by an admin with a complete checklist. */
function uncheckedPosts(plan: LoadedPlan): Refusal | null {
  const dates = plan.planData.bundles
    .filter(bundle => !!bundle.post)
    .filter(bundle => {
      const review = plan.review.posts[bundle.date]
      return !review || review.verdict !== 'PASS' || review.reviewer_role !== 'admin' || !postChecklistPasses(review.checklist)
    })
    .map(bundle => bundle.date)
  if (dates.length === 0) return null
  return {
    ok: false,
    status: 422,
    error: 'POSTS_NOT_READY_FOR_PUBLISH_QUEUE',
    not_ready: dates.map(date => ({ date, reason: 'REVIEW_CHECKLIST_INCOMPLETE' })),
  }
}

/** Nothing was ever sent, failed or recalled for this plan (a dry run alone counts as nothing). */
function nothingWentOut(plan: LoadedPlan): boolean {
  if (plan.planData.publish_meta === undefined) return true
  const meta = CampaignDailyPublishMetaSchema.safeParse(plan.planData.publish_meta)
  return meta.success && meta.data.published.length === 0 && meta.data.failed.length === 0 && (meta.data.recalled ?? []).length === 0
}

/**
 * An existing receipt for the same revisions is returned unchanged. A stale receipt is replaceable only when the
 * caller names it (`replaceRequestId`), wrote it (`createdByUserId`) and nothing of the plan went out; the request id
 * to compare-and-set on is then returned. Any other existing receipt is a conflict.
 * "Nothing went out" cannot turn false before the write lands: nothing publishes under a stale receipt (the runner
 * refuses it), so the plan's publish record cannot change between this read and the compare-and-set.
 */
function existingReceipt(
  plan: LoadedPlan,
  input: { replaceRequestId?: string | null; createdByUserId: string },
): PublishQueueOutcome | { replace: string } | null {
  if (plan.planData.publish_queue_meta === undefined) return null
  const existing = CampaignDailyPublishQueueMetaSchema.safeParse(plan.planData.publish_queue_meta)
  if (!existing.success) return conflict('PUBLISH_QUEUE_STATE_INVALID')
  if (
    existing.data.plan_revision === plan.planRevision &&
    existing.data.review_revision === plan.review.revision &&
    existing.data.no_publish === true
  ) {
    return { ok: true, changed: false, receipt: existing.data }
  }
  const replaceable =
    typeof input.replaceRequestId === 'string' &&
    existing.data.request_id === input.replaceRequestId &&
    existing.data.created_by_user_id === input.createdByUserId &&
    nothingWentOut(plan)
  return replaceable ? { replace: existing.data.request_id } : conflict('PUBLISH_QUEUE_CONFLICT')
}

/** Copy, link and the library image must all be usable for every Post. */
async function readyPosts(clientId: string, plan: LoadedPlan): Promise<CampaignDailyPublishQueueMeta['posts'] | Refusal> {
  const postBundles = plan.planData.bundles.filter(bundle => !!bundle.post)
  if (postBundles.length === 0) return { ok: false, status: 422, error: 'NO_POSTS_TO_QUEUE' }
  const assetIds = postBundles
    .map(bundle => bundle.post?.image_asset_id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0)
  const { data: assets, error } = await supabaseAdmin
    .from('client_assets')
    .select('id, storage_url, mime_type, status, archived_at')
    .eq('client_id', clientId)
    .in('id', Array.from(new Set(assetIds)))
  if (error) throw error
  const assetById = new Map((assets ?? []).map(asset => [asset.id, asset]))

  const checked = postBundles.map(bundle => {
    const post = bundle.post!
    const review = plan.review.posts[bundle.date]
    const asset = assetById.get(post.image_asset_id)
    const copyReady = Boolean(post.hook?.trim() && post.body?.trim() && post.cta?.trim() && isHttpsUrl(post.cta_url))
    const assetReady = Boolean(
      asset &&
      asset.archived_at == null &&
      asset.status === 'analyzed' &&
      typeof asset.storage_url === 'string' &&
      asset.storage_url.trim().length > 0 &&
      typeof asset.mime_type === 'string' &&
      asset.mime_type.startsWith('image/'),
    )
    return { ok: review?.verdict === 'PASS' && copyReady && assetReady, date: bundle.date, post, verdict: review?.verdict }
  })
  const notReady = checked.filter(post => !post.ok).map(post => ({ date: post.date, review_verdict: post.verdict ?? null }))
  if (notReady.length > 0) return { ok: false, status: 422, error: 'POSTS_NOT_READY_FOR_PUBLISH_QUEUE', not_ready: notReady }
  return checked.map(({ date, post }) => ({
    date,
    image_asset_id: post.image_asset_id,
    cta_url: post.cta_url,
    review_verdict: 'PASS' as const,
  }))
}

/** Emit the ready event, then store the receipt (compare-and-set on both revisions and an empty slot). */
async function storeReceipt(input: {
  clientId: string
  command: CampaignDailyPublishQueueCommand
  plan: LoadedPlan
  posts: CampaignDailyPublishQueueMeta['posts']
  createdByUserId: string
  /** The stale receipt being replaced (its request id), or null when the slot must be empty. */
  replacing: string | null
}): Promise<PublishQueueOutcome> {
  const { clientId, command, plan } = input
  const requestId = randomUUID()
  const withoutEventId = {
    schema_version: 1 as const,
    event_name: DAILY_PLAN_PUBLISH_QUEUE_READY_EVENT,
    request_id: requestId,
    client_id: clientId,
    campaign_id: command.campaign_id,
    plan_id: command.plan_id,
    plan_revision: plan.planRevision,
    review_revision: plan.review.revision,
    status: 'READY_NO_PUBLISH' as const,
    no_publish: true as const,
    publishing_authorization: 'NOT_AUTHORIZED' as const,
    provider_impact: 'NONE' as const,
    cost_usd: 0 as const,
    created_at: new Date().toISOString(),
    created_by_user_id: input.createdByUserId,
    posts: input.posts,
  }
  const sent = await sendInngestEvent({ id: requestId, name: DAILY_PLAN_PUBLISH_QUEUE_READY_EVENT, data: withoutEventId })
  const eventId = sent.event_ids[0]
  if (!eventId) throw new Error('INNGEST_EVENT_RECEIPT_MISSING')
  const receipt: CampaignDailyPublishQueueMeta = { ...withoutEventId, event_id: eventId }

  const guarded = supabaseAdmin
    .from('social_plans')
    .update({ plan_data: { ...plan.planData, publish_queue_meta: receipt } })
    .eq('id', plan.rowId)
    .eq('client_id', clientId)
    .eq('campaign_id', command.campaign_id)
    .contains('plan_data', {
      plan_kind: CAMPAIGN_DAILY_PLAN_KIND,
      command_meta: { received_at: plan.planRevision },
      review_meta: { revision: plan.review.revision },
      ...(input.replacing !== null ? { publish_queue_meta: { request_id: input.replacing } } : {}),
    })
  const slot = input.replacing !== null ? guarded : guarded.is('plan_data->publish_queue_meta', null)
  const { data: updated, error } = await slot.select('id').maybeSingle()
  if (error) throw error
  if (!updated) return conflict('PUBLISH_QUEUE_CONFLICT')
  return { ok: true, changed: true, receipt }
}

/** Write (or return the existing) ready receipt for a fully reviewed plan. */
export async function writePublishQueueReceipt(input: {
  clientId: string
  command: CampaignDailyPublishQueueCommand
  createdByUserId: string
  /** Only the system passes this: replace its own stale receipt with this request id (see the file header). */
  replaceRequestId?: string | null
}): Promise<PublishQueueOutcome> {
  const plan = await loadPlan(input.clientId, input.command)
  if ('ok' in plan) return plan
  const unchecked = uncheckedPosts(plan)
  if (unchecked) return unchecked
  const existing = existingReceipt(plan, input)
  if (existing !== null && 'ok' in existing) return existing
  const posts = await readyPosts(input.clientId, plan)
  if (!Array.isArray(posts)) return posts
  return storeReceipt({ ...input, plan, posts, replacing: existing?.replace ?? null })
}
