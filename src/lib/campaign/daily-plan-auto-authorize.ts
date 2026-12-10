/**
 * Image posts (Daily Plan) — the client-level standing authorisation, one pass. Runs at the start of every hourly
 * auto-publish sweep (src/lib/inngest/functions/daily-plan-auto-publish.ts), before the sweep itself.
 *
 * For each client that switched it on (daily-plan-auto-authorize-rules.ts): look at the newest plan of each of its
 * campaigns that still has a Post to send; when every Post passed review, write the "ready" receipt exactly as the
 * person's route does (daily-plan-publish-queue.ts); then hand the plan to the unattended publisher with a grant
 * recorded under the system's identity. Writing a grant sends nothing: the sweep that follows publishes only due
 * dates, through every publish gate, and re-checks this switch before each send.
 *
 * Never: overwrite a person's ready receipt (a stale one the system wrote is replaced only while nothing of the plan
 * went out), re-grant a plan a person ever revoked, or touch a client whose switch is off. Unlike a person's
 * authorisation, a system grant never clears earlier attempts: a date that already failed or missed its window stays
 * stopped; only a person authorising again starts it clean. Every
 * dependency is injected (tests run without a database); `buildAutoAuthorizeDeps` in daily-plan-auto-publish-deps.ts
 * wires the real ones.
 */
import { randomUUID } from 'node:crypto'

import { CampaignDailyPublishMetaSchema } from './daily-plan-publish'
import { CampaignDailyPublishQueueMetaSchema, type CampaignDailyPlanData, type CampaignDailyPublishQueueCommand } from './daily-plan'
import {
  DAILY_PLAN_AUTO_PUBLISH_AUTHORIZED_EVENT,
  DAILY_PLAN_AUTO_PUBLISH_REVOKED_EVENT,
  computeExpiry,
  type AutoPublishAuthorization,
} from './daily-plan-auto-publish'
import {
  IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL,
  IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID,
  decideAutoGrant,
  hasFinalRevocation,
  readImagePostAutoAuthorize,
  type PlanFacts,
} from './daily-plan-auto-authorize-rules'
import { nzDateString } from './daily-plan-auto-publish-decide'
import type { PublishQueueOutcome } from './daily-plan-publish-queue'
import type { InsertAuthorizationResult, NewAutoPublishAuthorization } from './daily-plan-auto-publish-store'

export interface StandingClient {
  id: string
  calendarConfig: unknown
  clientStatus: string | null
  facebookPageId: string | null
}

export interface PlanRowLike {
  id: string
  campaign_id: string | null
  plan_data: unknown
}

export interface ImagePostAutoAuthorizeDeps {
  now: Date
  killed: boolean
  /** Clients that may have the switch on (the switch itself is read here, from `calendarConfig`). */
  listClients(): Promise<StandingClient[]>
  /** The newest plan row of each of the client's campaigns. */
  listNewestPlans(clientId: string): Promise<PlanRowLike[]>
  /** Every grant row of a plan, newest first, revoked or not. */
  grantHistory(planId: string, clientId: string): Promise<AutoPublishAuthorization[]>
  /** Dates with a recall tombstone in the attempts table. */
  tombstonedDates(planId: string, clientId: string, dates: string[]): Promise<string[]>
  writeQueue(input: {
    clientId: string
    command: CampaignDailyPublishQueueCommand
    createdByUserId: string
    /** Replace the system's own stale receipt with this request id (compare-and-set); null = the slot must be empty. */
    replaceRequestId: string | null
  }): Promise<PublishQueueOutcome>
  insertGrant(row: NewAutoPublishAuthorization): Promise<InsertAuthorizationResult>
  activateGrant(input: { authId: string; clientId: string; now?: Date }): Promise<AutoPublishAuthorization | null>
  /** Returns the revoked row, or null when it was not open any more (someone else changed it). */
  revokeGrant(input: { planId: string; authId?: string; clientId: string; byEmail: string; reason: string }): Promise<AutoPublishAuthorization | null>
  emit(event: { id: string; name: string; data: Record<string, unknown> }): Promise<void>
}

export interface AutoAuthorizePlanRecord {
  client_id: string
  plan_id: string
  /** queued = ready receipt written; authorized = grant armed; skipped / error = nothing changed (reason says why). */
  result: 'queued' | 'authorized' | 'skipped' | 'error'
  reason?: string
  dates?: string[]
}

export interface AutoAuthorizeSummary {
  killed: boolean
  clients: number
  /** What changed, and every skip a person may need to look at. */
  records: AutoAuthorizePlanRecord[]
  /** Routine skips, counted by reason only (already granted, revoked by a person, being armed): not news every hour. */
  quiet: Record<string, number>
}

/** Skips that are the expected state of a plan, not a problem: counted, not listed. */
const QUIET_SKIPS: ReadonlySet<string> = new Set(['NOTHING_TO_SEND', 'ALREADY_AUTHORIZED', 'REVOKED', 'GRANT_BEING_ARMED'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function datesOf(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return list.map(entry => (isRecord(entry) ? entry.date : undefined)).filter((date): date is string => typeof date === 'string')
}

/** Dates of the plan's Posts (a bundle with a Post), whatever state the plan is in. */
function postDatesOf(planData: Partial<CampaignDailyPlanData>): string[] {
  return (Array.isArray(planData.bundles) ? planData.bundles : [])
    .filter(bundle => isRecord(bundle) && isRecord(bundle.post) && typeof bundle.date === 'string')
    .map(bundle => bundle.date)
}

/**
 * Why a row with Posts still to come is not a plan the system can grant (planFactsFromRow gave null), or null when
 * it has no Post to come. Lets the daily digest show a plan nobody has reviewed instead of passing over it in silence.
 */
export function unreviewableReason(row: PlanRowLike, today: string): { reason: string; dates: string[] } | null {
  if (!isRecord(row.plan_data)) return null
  const planData = row.plan_data as Partial<CampaignDailyPlanData>
  const dates = postDatesOf(planData).filter(date => date >= today)
  if (dates.length === 0) return null
  const reviewRevision = planData.review_meta?.revision
  return { reason: typeof reviewRevision === 'string' && reviewRevision ? 'PLAN_UNREADABLE' : 'PLAN_NOT_REVIEWED', dates }
}

/** What the system needs to know about one plan row; null when it is not a reviewed daily plan. */
export function planFactsFromRow(row: PlanRowLike): PlanFacts | null {
  if (!isRecord(row.plan_data) || typeof row.campaign_id !== 'string') return null
  const planData = row.plan_data as Partial<CampaignDailyPlanData>
  const planRevision = planData.command_meta?.received_at
  const reviewRevision = planData.review_meta?.revision
  if (typeof planRevision !== 'string' || !planRevision || typeof reviewRevision !== 'string' || !reviewRevision) return null
  const postDates = postDatesOf(planData)
  let queueReceipt: PlanFacts['queueReceipt'] = 'none'
  let systemReceiptRequestId: string | null = null
  if (planData.publish_queue_meta !== undefined) {
    const parsed = CampaignDailyPublishQueueMetaSchema.safeParse(planData.publish_queue_meta)
    if (!parsed.success) queueReceipt = 'invalid'
    else {
      queueReceipt = parsed.data.plan_revision === planRevision && parsed.data.review_revision === reviewRevision ? 'current' : 'stale'
      if (parsed.data.created_by_user_id === IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID) systemReceiptRequestId = parsed.data.request_id
    }
  }
  // A publish receipt that cannot be read must not look like "nothing published yet".
  const publish = planData.publish_meta === undefined ? null : CampaignDailyPublishMetaSchema.safeParse(planData.publish_meta)
  if (publish && !publish.success) return null
  return {
    planId: row.id,
    campaignId: row.campaign_id,
    planRevision,
    reviewRevision,
    postDates,
    queueReceipt,
    systemReceiptRequestId,
    publishedDates: datesOf(publish?.data?.published),
    recalledDates: datesOf(publish?.data?.recalled),
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 200) : 'UNKNOWN_ERROR'
}

/** Write (or replace the system's own stale) ready receipt; on success the plan's facts say "current". */
async function queuePlan(
  deps: ImagePostAutoAuthorizeDeps,
  clientId: string,
  facts: PlanFacts,
  replaceRequestId: string | null,
): Promise<AutoAuthorizePlanRecord | PlanFacts> {
  const outcome = await deps.writeQueue({
    clientId,
    createdByUserId: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID,
    replaceRequestId,
    command: {
      campaign_id: facts.campaignId,
      plan_id: facts.planId,
      expected_plan_revision: facts.planRevision,
      expected_review_revision: facts.reviewRevision,
      no_publish: true,
    },
  })
  if (!outcome.ok) return { client_id: clientId, plan_id: facts.planId, result: 'skipped', reason: outcome.error }
  return { ...facts, queueReceipt: 'current', systemReceiptRequestId: outcome.receipt.request_id }
}

/** Revoke the grant the system replaces, and leave the same trace the person's route leaves. False = it changed under us. */
async function supersede(deps: ImagePostAutoAuthorizeDeps, clientId: string, facts: PlanFacts, authId: string): Promise<boolean> {
  const revoked = await deps.revokeGrant({
    planId: facts.planId, authId, clientId, byEmail: 'system:superseded', reason: 'superseded by the client standing authorisation',
  })
  if (revoked === null) return false
  await deps.emit({
    id: `${revoked.request_id}:superseded`,
    name: DAILY_PLAN_AUTO_PUBLISH_REVOKED_EVENT,
    data: {
      request_id: revoked.request_id, client_id: clientId, campaign_id: revoked.campaign_id, plan_id: facts.planId,
      revoked_by_email: 'system:superseded', reason: 'superseded by the client standing authorisation',
      authorization: 'REVOKED', provider_impact: 'NONE',
    },
  }).catch(() => undefined) // a trace, never a gate (same as the person's route)
  return true
}

/** Insert, announce, then arm a system grant. Any failure after the insert revokes exactly that grant. */
async function grantPlan(
  deps: ImagePostAutoAuthorizeDeps,
  client: StandingClient & { basis: string; pageId: string },
  facts: PlanFacts,
  step: { dates: string[]; expiresInDays: number; supersedeAuthId: string | null },
): Promise<AutoAuthorizePlanRecord> {
  const base = { client_id: client.id, plan_id: facts.planId }
  // Someone revoked or replaced that grant since it was read: decide again next hour, from the new history.
  if (step.supersedeAuthId && !(await supersede(deps, client.id, facts, step.supersedeAuthId))) {
    return { ...base, result: 'skipped', reason: 'GRANT_CHANGED_MEANWHILE' }
  }
  const requestId = randomUUID()
  const expiresAt = computeExpiry(deps.now, step.expiresInDays).toISOString()
  const inserted = await deps.insertGrant({
    request_id: requestId, client_id: client.id, campaign_id: facts.campaignId, plan_id: facts.planId,
    plan_revision: facts.planRevision, review_revision: facts.reviewRevision, page_id: client.pageId,
    dates: step.dates, lifted_dates: [], max_per_day: 1,
    authorized_by_email: IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL, authorized_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID,
    authorized_at: deps.now.toISOString(), expires_at: expiresAt,
  })
  if (!inserted.ok) return { ...base, result: 'skipped', reason: inserted.error }
  const grant = inserted.authorization
  /** Revoke exactly the grant just written; the answer says whether that worked (a failure is put in the record). */
  const rollBack = async (reason: string): Promise<string> => {
    const done = await deps
      .revokeGrant({ planId: facts.planId, authId: grant.id, clientId: client.id, byEmail: 'system:authorize-failed', reason })
      .then(() => true, () => false)
    return done ? '' : ' (ROLLBACK_FAILED)'
  }
  // A person (or a recall) revoked the plan while the grant was being written: theirs wins.
  if (hasFinalRevocation(await deps.grantHistory(facts.planId, client.id))) {
    return { ...base, result: 'skipped', reason: `REVOKED_MEANWHILE${await rollBack('revoked by a person while being written')}` }
  }
  try {
    await deps.emit({
      id: requestId,
      name: DAILY_PLAN_AUTO_PUBLISH_AUTHORIZED_EVENT,
      data: {
        request_id: requestId, client_id: client.id, campaign_id: facts.campaignId, plan_id: facts.planId,
        plan_revision: facts.planRevision, review_revision: facts.reviewRevision, page_id: client.pageId,
        dates: step.dates, max_per_day: 1, authorized_by_email: IMAGE_POST_SYSTEM_AUTHORIZER_EMAIL,
        authorized_by_user_id: IMAGE_POST_SYSTEM_AUTHORIZER_USER_ID, basis: client.basis, expires_at: expiresAt,
        authorization: 'AUTHORIZED', provider_impact: 'NONE', created_at: deps.now.toISOString(),
      },
    })
  } catch (error: unknown) {
    const rolled = await rollBack('authorization event could not be sent')
    return { ...base, result: 'error', reason: `AUTHORIZATION_EVENT_NOT_SENT${rolled}: ${messageOf(error)}` }
  }
  const armed = await deps.activateGrant({ authId: grant.id, clientId: client.id, now: deps.now }).catch(async (error: unknown) => {
    await rollBack('authorization could not be activated')
    throw error
  })
  if (armed === null) return { ...base, result: 'skipped', reason: 'REVOKED_DURING_ARMING' }
  return { ...base, result: 'authorized', dates: step.dates }
}

/** One plan: queue if needed, then grant if allowed. Returns every record it produced. */
async function handlePlan(
  deps: ImagePostAutoAuthorizeDeps,
  client: StandingClient & { basis: string; pageId: string },
  initial: PlanFacts,
  today: string,
): Promise<AutoAuthorizePlanRecord[]> {
  const records: AutoAuthorizePlanRecord[] = []
  const tombstones = await deps.tombstonedDates(initial.planId, client.id, initial.postDates)
  let facts: PlanFacts = { ...initial, recalledDates: [...new Set([...initial.recalledDates, ...tombstones])] }
  let step = decideAutoGrant({ facts, grants: await deps.grantHistory(facts.planId, client.id), today, now: deps.now })
  if (step.action === 'queue') {
    const queued = await queuePlan(deps, client.id, facts, step.replaceRequestId)
    if ('result' in queued) return [queued]
    records.push({ client_id: client.id, plan_id: facts.planId, result: 'queued', ...(step.replaceRequestId ? { reason: 'REPLACED_STALE_RECEIPT' } : {}) })
    facts = queued
    step = decideAutoGrant({ facts, grants: await deps.grantHistory(facts.planId, client.id), today, now: deps.now })
  }
  if (step.action === 'skip') {
    records.push({ client_id: client.id, plan_id: facts.planId, result: 'skipped', reason: step.reason })
    return records
  }
  if (step.action === 'queue') return records
  records.push(await grantPlan(deps, client, facts, step))
  return records
}

/** Clients whose switch is on, active, with a registered Page; the switch's basis travels with them. */
function eligible(client: StandingClient): (StandingClient & { basis: string; pageId: string }) | null {
  const settings = readImagePostAutoAuthorize(client.calendarConfig)
  if (!settings.enabled || settings.basis === null) return null
  if (client.clientStatus !== 'active' || !client.facebookPageId) return null
  return { ...client, basis: settings.basis, pageId: client.facebookPageId }
}

/** One pass over every client with the switch on. Never throws for one plan's problem. */
export async function runImagePostAutoAuthorize(deps: ImagePostAutoAuthorizeDeps): Promise<AutoAuthorizeSummary> {
  if (deps.killed) return { killed: true, clients: 0, records: [], quiet: {} }
  const today = nzDateString(deps.now)
  const clients = (await deps.listClients()).map(eligible).filter((client): client is NonNullable<typeof client> => client !== null)
  const records: AutoAuthorizePlanRecord[] = []
  for (const client of clients) {
    let rows: PlanRowLike[]
    try {
      rows = await deps.listNewestPlans(client.id)
    } catch (error: unknown) {
      records.push({ client_id: client.id, plan_id: '*', result: 'error', reason: messageOf(error) })
      continue
    }
    for (const row of rows) {
      const facts = planFactsFromRow(row)
      if (facts === null) {
        const why = unreviewableReason(row, today)
        if (why) records.push({ client_id: client.id, plan_id: row.id, result: 'skipped', reason: why.reason, dates: why.dates })
        continue
      }
      const upcoming = facts.postDates.filter(date => date >= today)
      if (upcoming.length === 0) continue
      try {
        records.push(...(await handlePlan(deps, client, facts, today)).map(rec => withUpcoming(rec, upcoming)))
      } catch (error: unknown) {
        records.push({ client_id: client.id, plan_id: row.id, result: 'error', reason: messageOf(error), dates: upcoming })
      }
    }
  }
  return { killed: false, clients: clients.length, ...splitQuiet(records) }
}

/** A skip or error names the plan's dates still to come, so a person can tell which plan it is. */
function withUpcoming(rec: AutoAuthorizePlanRecord, upcoming: string[]): AutoAuthorizePlanRecord {
  return (rec.result === 'skipped' || rec.result === 'error') && rec.dates === undefined ? { ...rec, dates: upcoming } : rec
}

/** Routine skips become counts; everything else stays a record. */
function splitQuiet(all: AutoAuthorizePlanRecord[]): Pick<AutoAuthorizeSummary, 'records' | 'quiet'> {
  const quiet: Record<string, number> = {}
  const records: AutoAuthorizePlanRecord[] = []
  for (const rec of all) {
    if (rec.result === 'skipped' && rec.reason !== undefined && QUIET_SKIPS.has(rec.reason)) quiet[rec.reason] = (quiet[rec.reason] ?? 0) + 1
    else records.push(rec)
  }
  return { records, quiet }
}
