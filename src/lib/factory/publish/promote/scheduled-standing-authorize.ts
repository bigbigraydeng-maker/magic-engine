// Reel scheduled go-public — the standing-authorisation side (rules: standing-reel-grant.ts).
// For a client whose standing authorisation is on, arms the same grant the week card arms, after running the same
// gates the week card relies on (buildContext: order approved + review checklist + on-camera consent + one draft only
// + draft content red lines + tour catalog re-check), plus the face rule that only system grants carry (a Reel showing
// an identifiable person needs recorded consent, unless the client switched that rule off; see standing-reel-grant.ts).
// Nothing is published here: the executor (scheduled-action.ts) re-runs every gate at the client's publish hour.

import { buildContext } from './context'
import { mutatePayload } from './payload-lock'
import { grantFingerprint } from './scheduled-action'
import { isExcludedByCard } from './scheduled-authorize-list'
import { readGrant, withGrant, type FaceWaiver } from './scheduled-grant'
import { isFaceHold, standingArmDecision, standingFaceCheck, standingGrant } from './standing-reel-grant'
import { readPublishOn } from '@/lib/social/week-pack/manifest'
import type { PromoteDeps } from './types'

export type StandingArmOutcome = 'armed' | 'would_arm' | 'skipped' | 'blocked' | 'failed'

export interface StandingArmResult {
  order_id: string
  outcome: StandingArmOutcome
  reason: string
  publish_on: string | null
  /** true when a person must look: a gate refused a Reel that was due to go public. */
  needs_person: boolean
  /** Set when it was armed only because the client switched the face rule off. */
  face_waiver?: FaceWaiver
}

const out = (order_id: string, outcome: StandingArmOutcome, reason: string, publish_on: string | null, needs_person: boolean): StandingArmResult =>
  ({ order_id, outcome, reason: reason.slice(0, 200), publish_on, needs_person })

/** Arms (or, in a dry run, reports it would arm) one Reel under the client's standing authorisation. */
export async function armStandingReel(
  deps: PromoteDeps,
  /** faceWaiver: the basis on which this client's face rule is off (readFaceCheckWaiver); absent or null = enforced. */
  input: { orderId: string; today: string; dryRun: boolean; faceWaiver?: string | null },
): Promise<StandingArmResult> {
  const order = await deps.store.loadOrder(input.orderId)
  if (!order) return out(input.orderId, 'failed', 'order_missing', null, true)
  const publishOn = readPublishOn(order.brief)
  const day = typeof publishOn === 'string' ? publishOn : null
  const rows = await deps.store.loadTrafficRows(order.id, order.client_id)
  const face = standingFaceCheck(order, input.faceWaiver ?? null)
  const base = { publishOn, today: input.today, excluded: isExcludedByCard(order.brief), faceHold: face.hold }
  const armedWith = face.waiver ? { face_waiver: face.waiver } : {}
  // Cheap pre-check before reading Facebook: most hourly visits end here (already armed, not due yet).
  const pre = standingArmDecision({ ...base, prior: rows.length === 1 ? readGrant(rows[0].payload) : null, fingerprint: null })
  // A face hold is a gate, not routine: it stays on the daily list for a person, who must look once it is due today.
  if (!pre.arm && isFaceHold(pre.reason)) return out(order.id, 'blocked', `face_hold:${pre.reason}`, day, day === input.today)
  if (!pre.arm) return out(order.id, 'skipped', pre.reason, day, false)

  const ctx = await buildContext(deps, order)
  // Not armed: it stays on the daily list for a person, and the next hour tries again. It needs a person once it is
  // due today (tomorrow's is retried quietly, so one blocked Reel does not mark every hourly run failed).
  if ('ok' in ctx) return out(order.id, 'blocked', ctx.error, day, day === input.today)
  if (ctx.view.published) return out(order.id, 'skipped', 'already_public', day, false)
  const fingerprint = grantFingerprint(ctx)
  const settled = standingArmDecision({ ...base, prior: readGrant(ctx.row.payload), fingerprint })
  if (!settled.arm) return out(order.id, 'skipped', settled.reason, day, false)
  if (input.dryRun) return { ...out(order.id, 'would_arm', 'all_gates_pass', day, false), ...armedWith }

  const grant = standingGrant({
    orderId: order.id, publishOn: day as string, fingerprint, catalogVersion: ctx.factCheck.catalog_version,
    faceWaiver: face.waiver, now: deps.now(),
  })
  // Decide again on the latest payload inside the write: a person who armed or revoked meanwhile wins.
  const res = await mutatePayload(deps, ctx.row, (cur) => {
    const latest = standingArmDecision({ ...base, prior: readGrant(cur), fingerprint })
    return latest.arm ? withGrant(cur, grant) : latest.reason
  }, 1)
  return res.ok
    ? { ...out(order.id, 'armed', 'all_gates_pass', day, false), ...armedWith }
    : out(order.id, 'skipped', res.message, day, false)
}
