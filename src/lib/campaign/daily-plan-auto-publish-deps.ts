/**
 * Production wiring for the auto-publish sweep: reads the plan and scope from
 * the database and hands the sweep the real runner and stores. Kept apart from
 * the sweep itself so the sweep stays testable without a database.
 */
import { supabaseAdmin } from '@/lib/supabase'
import { publishTimesFor } from './daily-plan-post-times'
import { isGlobalAdminEmail } from '@/lib/auth/whitelist'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { runDailyPlanPublish } from './daily-plan-publish-runner'
import {
  activateAuthorization,
  findRecalledDates,
  getActiveAuthorization,
  listPlanAuthorizations,
  insertAuthorization,
  revokeAuthorization,
} from './daily-plan-auto-publish-store'
import { claimAttempt, finishAttempt, listAttempts, listLiveAuthorizations } from './daily-plan-auto-publish-worker-store'
import { readAutoPublishSwitches } from './daily-plan-auto-publish-decide'
import type { AutoPublishWorkerDeps, PlanState, ScopeState } from './daily-plan-auto-publish-worker'
import { lookupWeekPackApproval } from '@/lib/social/weekly-plan/publish-gate'
import { CAMPAIGN_DAILY_PLAN_KIND } from './daily-plan'
import { writePublishQueueReceipt } from './daily-plan-publish-queue'
import {
  IMAGE_POST_AUTO_AUTHORIZE_KILL_ENV,
  isImagePostAutoAuthorizeKilled,
  readImagePostAutoAuthorize,
  readImagePostLivePublish,
} from './daily-plan-auto-authorize-rules'
import type { ImagePostAutoAuthorizeDeps, PlanRowLike, StandingClient } from './daily-plan-auto-authorize'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Latest `recalled_at` per date from a receipt's `recalled[]`. */
function latestRecalledAt(list: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!Array.isArray(list)) return out
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.date !== 'string' || typeof entry.recalled_at !== 'string') continue
    const previous = out[entry.date]
    if (previous === undefined || Date.parse(entry.recalled_at) > Date.parse(previous)) out[entry.date] = entry.recalled_at
  }
  return out
}

/** Dates of `failed[]` entries whose certainty is not a definite refusal (unknown or missing). */
function unknownFailedDates(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  const out: string[] = []
  for (const entry of list) {
    if (!isRecord(entry) || typeof entry.date !== 'string') continue
    const certainty = entry.certainty
    if (certainty !== 'rejected' && certainty !== 'rate_limited') out.push(entry.date)
  }
  return Array.from(new Set(out))
}

/** Post id per published date from `published[]`. */
function postIdsOf(list: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!Array.isArray(list)) return out
  for (const entry of list) {
    if (isRecord(entry) && typeof entry.date === 'string' && typeof entry.post_id === 'string') out[entry.date] = entry.post_id
  }
  return out
}

function datesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return list
    .map(entry => (isRecord(entry) ? entry.date : undefined))
    .filter((date): date is string => typeof date === 'string')
}

/** The plan's current revisions and receipt facts; null when the plan row is gone. Throws on a read error. */
export async function loadPlanState(planId: string, clientId: string): Promise<PlanState | null> {
  const { data, error } = await supabaseAdmin
    .from('social_plans')
    .select('plan_data')
    .eq('id', planId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  const planData = (data as { plan_data?: unknown } | null)?.plan_data
  if (!isRecord(planData)) return null

  const commandMeta = isRecord(planData.command_meta) ? planData.command_meta : {}
  const reviewMeta = isRecord(planData.review_meta) ? planData.review_meta : {}
  const publishMeta = isRecord(planData.publish_meta) ? planData.publish_meta : {}
  const planRevision = typeof commandMeta.received_at === 'string' ? commandMeta.received_at : ''
  const reviewRevision = typeof reviewMeta.revision === 'string' ? reviewMeta.revision : ''
  // A plan without both revisions can never match a grant: fail closed.
  if (!planRevision || !reviewRevision) return null

  return {
    planRevision,
    reviewRevision,
    publishedDates: datesOf(publishMeta.published),
    receiptRecalledDates: datesOf(publishMeta.recalled),
    receiptRecalledAt: latestRecalledAt(publishMeta.recalled),
    receiptUnknownFailedDates: unknownFailedDates(publishMeta.failed),
    publishedPostIds: postIdsOf(publishMeta.published),
    publishTimes: publishTimesFor(planData),
  }
}

/**
 * Is the client's standing authorisation for image posts on right now (switch on with a basis, kill switch off)?
 * A failed read is "off": the publisher must never act on a switch it could not see.
 */
export async function readStandingAuthorization(clientId: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (isImagePostAutoAuthorizeKilled(env[IMAGE_POST_AUTO_AUTHORIZE_KILL_ENV])) return false
  const { data, error } = await supabaseAdmin.from('clients').select('publishing_calendar_config').eq('id', clientId).maybeSingle()
  if (error) return false
  return readImagePostAutoAuthorize((data as { publishing_calendar_config?: unknown } | null)?.publishing_calendar_config).enabled
}

/**
 * Is the client's own live switch for image posts on right now (switch on with a basis, kill switch off)?
 * A failed read is "off", same as the standing switch.
 */
export async function readClientLivePublish(clientId: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
  if (isImagePostAutoAuthorizeKilled(env[IMAGE_POST_AUTO_AUTHORIZE_KILL_ENV])) return false
  const { data, error } = await supabaseAdmin.from('clients').select('publishing_calendar_config').eq('id', clientId).maybeSingle()
  if (error) return false
  return readImagePostLivePublish((data as { publishing_calendar_config?: unknown } | null)?.publishing_calendar_config).enabled
}

/** How far back the standing authorisation looks for plans (a plan older than this has nothing left to send). */
const PLAN_LOOKBACK_DAYS = 60

/** Clients that carry an image-post standing authorisation section (whether on is decided from the config). */
async function listStandingClients(): Promise<StandingClient[]> {
  const { data, error } = await supabaseAdmin
    .from('clients')
    .select('id, publishing_calendar_config, client_status, facebook_page_id')
    .not('publishing_calendar_config->image_post_auto_authorize', 'is', null)
  if (error) throw error
  return ((data ?? []) as Array<Record<string, unknown>>).map(row => ({
    id: String(row.id),
    calendarConfig: row.publishing_calendar_config,
    clientStatus: typeof row.client_status === 'string' ? row.client_status : null,
    facebookPageId: typeof row.facebook_page_id === 'string' ? row.facebook_page_id : null,
  }))
}

/** The newest daily plan of each of the client's campaigns (only the newest is ever publishable). */
async function listNewestPlans(clientId: string, now: Date): Promise<PlanRowLike[]> {
  const since = new Date(now.getTime() - PLAN_LOOKBACK_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabaseAdmin
    .from('social_plans')
    .select('id, campaign_id, plan_data, created_at')
    .eq('client_id', clientId)
    .contains('plan_data', { plan_kind: CAMPAIGN_DAILY_PLAN_KIND })
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(500)
  if (error) throw error
  const seen = new Set<string>()
  const newest: PlanRowLike[] = []
  for (const row of (data ?? []) as PlanRowLike[]) {
    if (typeof row.campaign_id !== 'string' || seen.has(row.campaign_id)) continue
    seen.add(row.campaign_id)
    newest.push(row)
  }
  const active = await activeCampaignIds(clientId, [...seen])
  return newest.filter(row => active.has(row.campaign_id as string))
}

/** Which of these campaigns are active (a paused or ended campaign is never granted, nor listed as stuck). */
async function activeCampaignIds(clientId: string, campaignIds: string[]): Promise<Set<string>> {
  if (campaignIds.length === 0) return new Set()
  const { data, error } = await supabaseAdmin
    .from('campaign_briefs')
    .select('id')
    .eq('client_id', clientId)
    .eq('status', 'active')
    .in('id', campaignIds)
  if (error) throw error
  return new Set(((data ?? []) as Array<{ id: unknown }>).map(row => String(row.id)))
}

/** Real dependencies for one standing-authorisation pass. */
export function buildAutoAuthorizeDeps(now: Date, env: NodeJS.ProcessEnv = process.env): ImagePostAutoAuthorizeDeps {
  return {
    now,
    killed: isImagePostAutoAuthorizeKilled(env[IMAGE_POST_AUTO_AUTHORIZE_KILL_ENV]),
    listClients: listStandingClients,
    listNewestPlans: clientId => listNewestPlans(clientId, now),
    grantHistory: listPlanAuthorizations,
    tombstonedDates: findRecalledDates,
    writeQueue: input => writePublishQueueReceipt(input),
    insertGrant: insertAuthorization,
    activateGrant: activateAuthorization,
    revokeGrant: revokeAuthorization,
    emit: async event => {
      await sendInngestEvent(event)
    },
  }
}

/** Client and campaign status. Throws on a read error (a failed read must never look like "active"). */
export async function loadScope(clientId: string, campaignId: string): Promise<ScopeState> {
  const [client, campaign] = await Promise.all([
    supabaseAdmin.from('clients').select('client_status').eq('id', clientId).maybeSingle(),
    supabaseAdmin.from('campaign_briefs').select('status').eq('id', campaignId).eq('client_id', clientId).maybeSingle(),
  ])
  if (client.error) throw client.error
  if (campaign.error) throw campaign.error
  return {
    clientStatus: (client.data as { client_status?: string | null } | null)?.client_status ?? null,
    campaignStatus: (campaign.data as { status?: string | null } | null)?.status ?? null,
  }
}

/** Real dependencies for one sweep. */
export function buildProductionDeps(now: Date, env: NodeJS.ProcessEnv = process.env): AutoPublishWorkerDeps {
  return {
    now,
    switches: readAutoPublishSwitches({
      DAILY_PLAN_AUTO_PUBLISH_LIVE: env.DAILY_PLAN_AUTO_PUBLISH_LIVE,
      DAILY_PLAN_AUTO_PUBLISH_CLIENTS: env.DAILY_PLAN_AUTO_PUBLISH_CLIENTS,
    }),
    listLiveAuthorizations,
    isGlobalAdmin: email => isGlobalAdminEmail(email),
    readStandingAuthorization: clientId => readStandingAuthorization(clientId, env),
    readClientLivePublish: clientId => readClientLivePublish(clientId, env),
    getActiveAuthorization,
    loadPlanState,
    loadScope,
    listAttempts,
    claimAttempt,
    finishAttempt,
    runPublish: input => runDailyPlanPublish(input),
    readWeekPackApproval: (clientId, scheduledDate) => lookupWeekPackApproval(supabaseAdmin, clientId, scheduledDate),
    emit: async event => {
      await sendInngestEvent(event)
    },
  }
}
