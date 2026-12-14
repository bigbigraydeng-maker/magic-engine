// Reel scheduled go-public — the executor side. Design: docs/specs/2026-11-04-reel-scheduled-go-public-design-v0.2.md §8.2.
// A person approved this reel on the week card (scheduled-grant.ts); on its day this runs the same go-public
// pipeline as a person-confirmed promote, after re-running every gate. Not reachable from any web route.

import { buildContext, type PromoteContext } from './context'
import { executeClaimed } from './action'
import { computeFingerprint } from './guards'
import { mutatePayload, readAuth, withAuth } from './payload-lock'
import {
  EXCLUDED_BY_CARD, FIRST_COMMENT_FAILED, checkGrant, claimedGrant, grantWithStatus, isExcludedByCard, isLeaseExpired, nzToday,
  readGrant, withGrant,
  withFaceWaiver, type FaceWaiver, type ScheduledGrant, type ScheduledGrantStatus,
} from './scheduled-grant'
import { REEL_STANDING_AUTHORIZER, standingFaceCheck } from './standing-reel-grant'
import { readPublishOn } from '@/lib/social/week-pack/manifest'
import { CLAIM_LEASE_MS, type PromoteDeps, type PromoteOrder, type TrafficRow } from './types'

export type ScheduledOutcome =
  | 'published' | 'synced' | 'dry_run_ok' | 'not_due'
  | 'consumed_manual' | 'stale' | 'missed' | 'unknown' | 'failed' | 'blocked_retry' | 'no_grant'

export interface ScheduledResult {
  order_id: string
  outcome: ScheduledOutcome
  reason: string
  /** true when a person must act (the to-do reader shows these). */
  needs_person: boolean
  /** Set when a system grant went public (or, in a practice run, would) only because the client switched the face rule off. */
  face_waiver?: FaceWaiver
}

export interface ScheduledInput {
  orderId: string
  /** e.g. system:week-card:<run id>; recorded next to the approver, never replaces them. */
  executedBy: string
  isApprover: (email: string) => boolean
  dryRun: boolean
  /** Practice runs only: check as if today were this NZ date (YYYY-MM-DD). Ignored for real runs. */
  asOf?: string
  /** The basis on which this client's face rule is off right now (readFaceCheckWaiver); absent or null = enforced. */
  faceWaiver?: string | null
}

const result = (order_id: string, outcome: ScheduledOutcome, reason: string, needs_person: boolean): ScheduledResult =>
  ({ order_id, outcome, reason, needs_person })

/** Content fingerprint without the catalog version: a catalog edit alone must not void an approval (the fact re-check still runs). */
export function grantFingerprint(ctx: PromoteContext): string {
  return computeFingerprint({ videoId: ctx.videoId, description: ctx.view.description, firstComment: ctx.firstComment, approvedAt: ctx.approvedAt })
}

/** `from` / `by`: only move a grant that is (still) in one of these states / given by this authoriser, judged on the latest payload. */
async function setGrant(
  deps: PromoteDeps, row: TrafficRow, status: ScheduledGrantStatus, reason: string, from?: readonly ScheduledGrantStatus[], by?: string,
): Promise<void> {
  await mutatePayload(deps, row, (cur) => {
    const g = readGrant(cur)
    if (!g) return 'no_grant'
    if (from && !from.includes(g.status)) return 'grant_moved_meanwhile'
    if (by && g.authorized_by !== by) return 'grant_moved_meanwhile'
    return withGrant(cur, grantWithStatus(g, status, reason, deps.now()))
  }, 3)
}

/** Runs one approved reel on its day. Every failure leaves the reel unpublished and says why. */
export async function runScheduledPromote(deps: PromoteDeps, input: ScheduledInput): Promise<ScheduledResult> {
  const order = await deps.store.loadOrder(input.orderId)
  if (!order) return result(input.orderId, 'failed', 'order_missing', true)
  const rows = await deps.store.loadTrafficRows(order.id, order.client_id)
  if (rows.length !== 1) return result(order.id, 'failed', `traffic_rows_${rows.length}`, true)
  const row = rows[0]
  const grant = readGrant(rows[0].payload)
  const early = await settleWithoutClaim(deps, order, row, grant, input)
  if (early) return early
  return claimAndRun(deps, order, row, input)
}

/** Cases decided before touching the platform: no grant, manual go-public, an interrupted earlier attempt. */
async function settleWithoutClaim(
  deps: PromoteDeps, order: PromoteOrder, row: TrafficRow, grant: ScheduledGrant | null, input: ScheduledInput,
): Promise<ScheduledResult | null> {
  if (!grant) return result(order.id, 'no_grant', 'no_grant', false)
  if (grant.status === 'armed' && readAuth(row.payload).status === 'consumed') {
    if (!input.dryRun) await setGrant(deps, row, 'consumed_manual', 'promoted_by_a_person')
    return result(order.id, 'consumed_manual', 'promoted_by_a_person', false)
  }
  if (isLeaseExpired(grant, deps.now()) && !input.dryRun) {
    const finished = finishedBeforeInterrupt(order, row)
    if (finished) {
      // The earlier attempt got past going public and died before marking the grant: settle, never re-run.
      await setGrant(deps, row, finished, `${finished}_before_interrupt`)
      return result(order.id, finished === 'consumed' ? 'synced' : 'unknown', `${finished}_before_interrupt`, finished !== 'consumed')
    }
    // An earlier attempt died part-way. Re-arm and carry on: the run reads Facebook first, so a reel that did go
    // public is only synced (never published twice), and one that did not is promoted now.
    await setGrant(deps, row, 'armed', 'rearmed_after_interrupt', ['claimed'])
  }
  return null
}

/** consumed = the go-public fully finished; unknown = the reel is public but its bookkeeping did not finish. */
function finishedBeforeInterrupt(order: PromoteOrder, row: TrafficRow): 'consumed' | 'unknown' | null {
  if (readAuth(row.payload).status === 'consumed') return 'consumed'
  const ref = order.published_ref
  return typeof ref === 'object' && ref !== null && ref['video_state'] === 'PUBLISHED' ? 'unknown' : null
}

async function claimAndRun(deps: PromoteDeps, order: PromoteOrder, row: TrafficRow, input: ScheduledInput): Promise<ScheduledResult> {
  const ctx = await buildContext(deps, order)
  const grant = readGrant(row.payload)
  if ('ok' in ctx) {
    // The exclusion mark outranks whatever other gate failed: the person reading this must not be told to approve it again.
    if (systemGrantExcluded(order, grant)) {
      return contextFailed(deps, order, row, ctx.status, EXCLUDED_BY_CARD, input.dryRun, REEL_STANDING_AUTHORIZER)
    }
    return contextFailed(deps, order, row, ctx.status, ctx.error, input.dryRun)
  }
  const { held, waiver } = systemGrantCheck(order, grant, input.faceWaiver ?? null)
  if (held && !ctx.view.published) {
    // Taken off, consent withdrawn, faces found, or the face rule switched back on after the system armed it: back to a person.
    // A person who approved it in the meantime keeps their grant (the next wake-up acts on it).
    if (!input.dryRun) await setGrant(deps, row, 'stale', held, ['armed'], REEL_STANDING_AUTHORIZER)
    return result(order.id, 'stale', held, true)
  }
  const done = await claimAndPublish(deps, order, row, ctx, input, waiver)
  // Already public on Facebook: nothing left to hold, so the bookkeeping is finished, but a person is still told.
  return held && done.outcome === 'synced' ? { ...done, reason: held, needs_person: true } : done
}

/** The result with the waiver that stands behind it, when there is one. */
const noted = (r: ScheduledResult, waiver: FaceWaiver | null | undefined): ScheduledResult => (waiver ? { ...r, face_waiver: waiver } : r)

/** Every gate has passed: check the grant, claim it and go public (a practice run stops after checking the grant). */
async function claimAndPublish(
  deps: PromoteDeps, order: PromoteOrder, row: TrafficRow, ctx: PromoteContext, input: ScheduledInput, faceWaiver: FaceWaiver | null,
): Promise<ScheduledResult> {
  const today = input.dryRun && input.asOf ? input.asOf : nzToday(deps.now())
  const publishOn = readPublishOn(order.brief)
  const current = {
    today,
    currentPublishOn: typeof publishOn === 'string' ? publishOn : null,
    // Already public on Facebook (a person did it there): only sync, the draft copy can legitimately differ.
    currentFingerprint: ctx.view.published ? (readGrant(row.payload)?.fingerprint ?? '') : grantFingerprint(ctx),
    isApprover: input.isApprover,
  }
  if (input.dryRun) {
    const chk = checkGrant({ grant: readGrant(row.payload), ...current })
    return chk.ok ? noted(result(order.id, 'dry_run_ok', 'all_gates_pass', false), faceWaiver) : result(order.id, 'not_due', chk.reason, false)
  }
  const requestId = deps.uuid()
  const claimed = await claimUnderGrant(deps, ctx, row, { ...current, faceWaiver }, requestId, input.executedBy)
  if (claimed.kind !== 'claimed') return claimed.result
  // What the claimed grant says, not what was worked out before: a person may have approved it in between.
  const recorded = readGrant(claimed.payload)?.face_waiver
  const done = await executeClaimed(deps, ctx, claimed.payload, requestId)
  if (!done.ok) {
    // Facebook already called = it may be public now: say "unknown", never "still a draft".
    const called = ctx.view.published || (await platformWasCalled(deps, row))
    const status: ScheduledGrantStatus = called ? 'unknown' : 'failed'
    await setGrant(deps, row, status, done.error.slice(0, 200))
    return noted(result(order.id, status, done.error.slice(0, 200), true), called ? recorded : null)
  }
  // Public, but the first comment (the booking link) did not post: a person has to add it.
  const commentFailed = 'first_comment_status' in done.data && done.data.first_comment_status === 'failed'
  await setGrant(deps, row, 'consumed', commentFailed ? FIRST_COMMENT_FAILED : done.kind)
  const outcome: ScheduledOutcome = done.kind === 'synced' ? 'synced' : 'published'
  return noted(result(order.id, outcome, commentFailed ? FIRST_COMMENT_FAILED : done.kind, commentFailed), recorded)
}

/** A Reel the system authorised that a person has since taken off. A person's own grant is not bound by the mark. */
function systemGrantExcluded(order: PromoteOrder, grant: ScheduledGrant | null): boolean {
  return grant?.authorized_by === REEL_STANDING_AUTHORIZER && isExcludedByCard(order.brief)
}

/**
 * Checks that bind system grants only; a person's grant is the person's call (standing-reel-grant.ts). The exclusion mark
 * comes first: with the face rule off it is how a guest who changes their mind is kept off the page (2026-12-13).
 */
function systemGrantCheck(
  order: PromoteOrder, grant: ScheduledGrant | null, waiverBasis: string | null,
): { held: string | null; waiver: FaceWaiver | null } {
  if (grant?.authorized_by !== REEL_STANDING_AUTHORIZER) return { held: null, waiver: null }
  if (systemGrantExcluded(order, grant)) return { held: EXCLUDED_BY_CARD, waiver: null }
  const { hold, waiver } = standingFaceCheck(order, waiverBasis)
  return { held: hold ? `face_hold:${hold}` : null, waiver }
}

async function platformWasCalled(deps: PromoteDeps, row: TrafficRow): Promise<boolean> {
  const fresh = await deps.store.loadTrafficRow(row.id, row.client_id).catch(() => null)
  // Cannot tell = assume it was called (report "unknown", the safe side). An error Facebook answered with is read back
  // first (publish-steps.ts): still a draft clears both marks, not settled leaves outcome_unknown. A public video whose
  // bookkeeping failed is left as meta_published_db_pending.
  if (fresh === null) return true
  const auth = readAuth(fresh.payload)
  return auth.outcome_unknown === true || typeof auth.promote_called_at === 'string' || typeof auth.published_at === 'string'
    || auth.status === 'meta_published_db_pending' || fresh.payload['video_state'] === 'PUBLISHED'
}

/** A gate failed before claiming. Unreadable catalog = try again at the next wake-up; anything else needs a person. */
async function contextFailed(
  deps: PromoteDeps, order: PromoteOrder, row: TrafficRow, status: number, error: string, dryRun: boolean, by?: string,
): Promise<ScheduledResult> {
  // Unreadable catalog (503) or a passing Facebook read error (502): try again at the next wake-up; past the day it becomes "missed".
  if (status === 503 || status === 502) return result(order.id, 'blocked_retry', error.slice(0, 200), false)
  const next: ScheduledGrantStatus = status === 422 || status === 409 ? 'stale' : 'failed'
  // Only an armed grant becomes stale / failed: one a person revoked meanwhile stays revoked (never re-armed).
  if (!dryRun) await setGrant(deps, row, next, error.slice(0, 200), ['armed'], by)
  return result(order.id, next, error.slice(0, 200), true)
}

type Claimed =
  | { kind: 'claimed'; payload: Record<string, unknown> }
  | { kind: 'done'; result: ScheduledResult }

/** Grant check, grant claim and promote-authorization claim in ONE optimistic write on the latest payload. */
async function claimUnderGrant(
  deps: PromoteDeps,
  ctx: PromoteContext,
  row: TrafficRow,
  current: {
    today: string; currentPublishOn: string | null; currentFingerprint: string; isApprover: (e: string) => boolean
    faceWaiver: FaceWaiver | null
  },
  requestId: string,
  executedBy: string,
): Promise<Claimed> {
  let settled: ScheduledResult | null = null
  const res = await mutatePayload(deps, row, (cur) => {
    const grant = readGrant(cur)
    const chk = checkGrant({ grant, ...current })
    if (!chk.ok) {
      const outcome: ScheduledOutcome = chk.next === 'stale' ? 'stale' : chk.next === 'missed' ? 'missed' : 'not_due'
      settled = result(ctx.order.id, outcome, chk.reason, outcome !== 'not_due')
      return grant && chk.next ? withGrant(cur, grantWithStatus(grant, chk.next, chk.reason, deps.now())) : chk.reason
    }
    if (!grant) return 'no_grant'
    const prior = readAuth(cur)
    const leaseLive = prior.status === 'claimed' && Date.parse(prior.claimed_at ?? '') + CLAIM_LEASE_MS > deps.now().getTime()
    if (leaseLive || prior.status === 'consumed') return `promote_${prior.status}`
    const nowIso = deps.now().toISOString()
    const claimedNow = claimedGrant(grant, requestId, executedBy, deps.now())
    // A Reel already public keeps what was recorded when it went out; a person's grant never carries a waiver.
    const restamp = grant.authorized_by === REEL_STANDING_AUTHORIZER && !ctx.view.published
    const withClaim = withGrant(cur, restamp ? withFaceWaiver(claimedNow, current.faceWaiver) : claimedNow)
    return withAuth(withClaim, {
      authorized_by: grant.authorized_by, authorized_at: grant.authorized_at, work_order_id: ctx.order.id,
      video_id: ctx.videoId, page_id: ctx.pageId, fingerprint: ctx.fingerprint, request_id: requestId,
      attempt_id: requestId, status: 'claimed', claimed_at: nowIso, promote_called_at: prior.promote_called_at,
    })
  }, 1)
  if (settled) return { kind: 'done', result: settled }
  // Lost the write race or another request holds the reel: try again at the next wake-up, but let a person see it.
  if (!res.ok) return { kind: 'done', result: result(ctx.order.id, 'not_due', res.message, res.message !== 'not_today') }
  return { kind: 'claimed', payload: res.payload }
}
