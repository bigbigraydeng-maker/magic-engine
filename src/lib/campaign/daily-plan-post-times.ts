/**
 * Image-post send times and spacing (pure; no I/O).
 *
 * Send time of a dated Post — the first one written:
 *   1. the Post's own `publish_time` (part of the reviewed copy);
 *   2. the plan's schedule sheet `plan_data.publish_schedule_meta.times[date]`. The sheet sits outside the reviewed
 *      content: a review is bound to the plan revision (`command_meta.received_at`), which the sheet does not touch,
 *      so a time can be set on an already reviewed plan without voiding its review;
 *   3. none: the caller's default (08:00 NZ).
 * A value that cannot be read comes back as written, or as `UNREADABLE_TIME` — no time parser accepts it, so the
 * caller refuses that date instead of guessing 08:00.
 *
 * Spacing: two image posts of one client never go out closer together than the client's minimum gap
 * (`publishing_calendar_config.image_post_min_gap_minutes`, default 180). The Post that would is refused for that
 * date — never moved to another time, never guessed. Whatever was sent or booked first keeps its slot.
 */

export const PUBLISH_SCHEDULE_META_KEY = 'publish_schedule_meta'
export const UNREADABLE_TIME = 'unreadable'
export const DEFAULT_IMAGE_POST_MIN_GAP_MINUTES = 180
const MIN_GAP_MINUTES = 30
const MAX_GAP_MINUTES = 24 * 60

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asTime(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  return typeof value === 'string' ? value : UNREADABLE_TIME
}

/** The send time written for `date` (see the file header); undefined = none written. */
export function publishTimeFor(planData: unknown, date: string): string | undefined {
  if (!isRecord(planData)) return undefined
  const bundles = Array.isArray(planData.bundles) ? planData.bundles : []
  const bundle = bundles.find(entry => isRecord(entry) && entry.date === date)
  const own = isRecord(bundle) && isRecord(bundle.post) ? asTime(bundle.post.publish_time) : undefined
  if (own !== undefined) return own
  const sheet = planData[PUBLISH_SCHEDULE_META_KEY]
  if (sheet === undefined || sheet === null) return undefined
  if (!isRecord(sheet) || !isRecord(sheet.times)) return UNREADABLE_TIME
  return asTime(sheet.times[date])
}

/** Send times of every dated Post that has one written (absent = the default). */
export function publishTimesFor(planData: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isRecord(planData) || !Array.isArray(planData.bundles)) return out
  for (const bundle of planData.bundles) {
    if (!isRecord(bundle) || typeof bundle.date !== 'string' || !isRecord(bundle.post)) continue
    const time = publishTimeFor(planData, bundle.date)
    if (time !== undefined) out[bundle.date] = time
  }
  return out
}

/** The client's minimum gap between two image posts, in minutes; missing or unusable = the default (3 hours). */
export function readMinGapMinutes(calendarConfig: unknown): number {
  const value = isRecord(calendarConfig) ? calendarConfig.image_post_min_gap_minutes : undefined
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_GAP_MINUTES && value <= MAX_GAP_MINUTES
    ? value
    : DEFAULT_IMAGE_POST_MIN_GAP_MINUTES
}

/** An image post that went out or is booked on the Page: its plan, date and the instant it goes (went) public. */
export interface BookedSlot {
  plan_id: string
  date: string
  at: string
}

/**
 * Every Post a client's plans have sent or booked and not recalled, from each plan's receipt (`publish_meta`).
 * Null when any receipt cannot be read: an unreadable receipt is never "nothing booked".
 */
export function bookedSlots(plans: ReadonlyArray<{ id: string; publishMeta: unknown }>): BookedSlot[] | null {
  const out: BookedSlot[] = []
  for (const plan of plans) {
    if (plan.publishMeta === undefined || plan.publishMeta === null) continue
    if (!isRecord(plan.publishMeta) || !Array.isArray(plan.publishMeta.published)) return null
    const recalled = Array.isArray(plan.publishMeta.recalled) ? plan.publishMeta.recalled : []
    const gone = new Set(recalled.map(entry => (isRecord(entry) ? entry.post_id : undefined)))
    for (const entry of plan.publishMeta.published) {
      if (!isRecord(entry) || typeof entry.date !== 'string' || typeof entry.post_id !== 'string') return null
      const at = typeof entry.scheduled_publish_time === 'string' ? entry.scheduled_publish_time : entry.published_at
      if (typeof at !== 'string' || Number.isNaN(Date.parse(at))) return null
      if (!gone.has(entry.post_id)) out.push({ plan_id: plan.id, date: entry.date, at })
    }
  }
  return out
}

export interface SpacingClash {
  date: string
  at: string
  with_plan_id: string
  with_date: string
  with_at: string
}

/**
 * Candidates of one plan, in order, against what is already booked. A candidate closer than the gap to a booked
 * Post is a clash (not sent that date); one that passes is booked for the next candidate.
 */
export function findSpacingClashes(
  planId: string,
  candidates: ReadonlyArray<{ date: string; at: Date }>,
  booked: readonly BookedSlot[],
  gapMinutes: number,
): SpacingClash[] {
  const gapMs = gapMinutes * 60_000
  const taken = [...booked]
  const clashes: SpacingClash[] = []
  for (const candidate of candidates) {
    const at = candidate.at.getTime()
    const hit = taken.find(slot =>
      !(slot.plan_id === planId && slot.date === candidate.date) && Math.abs(Date.parse(slot.at) - at) < gapMs)
    if (hit) {
      clashes.push({ date: candidate.date, at: candidate.at.toISOString(), with_plan_id: hit.plan_id, with_date: hit.date, with_at: hit.at })
      continue
    }
    taken.push({ plan_id: planId, date: candidate.date, at: candidate.at.toISOString() })
  }
  return clashes
}
