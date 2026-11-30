/**
 * Settings snapshots run every 6 hours. What ME itself changed and read back since the last one is
 * already known from the kernel's own run, so the cap check should count it.
 *
 * 2026-11-30: a budget went 200 -> 160 and the next draft card still counted 200 and could not be
 * pressed. Re-capturing right after the write was tried and dropped: the new capture breaks the
 * kernel's same-round evidence for other pending actions (see the ledger card).
 *
 * Pure: no database, no Meta, nothing written. Anything captured after the write wins - a complete
 * capture, or just a newer row for that entity (rows are stored before the capture's receipt) - so a
 * change captured later is not hidden by an old run. A raise that reached Meta may end as running,
 * failed or dead_letter (a rolled-back run is dead_letter): it counts as the higher of the two
 * amounts until the next capture. An unfinished cut is never credited.
 */

export interface OwnWriteRun {
  action_key: unknown
  status: unknown
  input: unknown
  finished_at: unknown
}

interface OverlayRow {
  ad_account_id: unknown
  level: unknown
  entity_id: unknown
  daily_budget_minor: unknown
  captured_at: unknown
}

interface CaptureRow {
  level: unknown
  complete: unknown
  skipped_shared?: unknown
  error?: unknown
  captured_at: unknown
}

/**
 * Budgets only. Pauses are left to the next capture: something paused here can be switched back on
 * by paths that leave no kernel run, and counting it as off would understate the spend.
 */
export const OWN_WRITE_ACTIONS = ['ads.cut_unit_budget', 'ads.scale_unit_budget', 'ads.cut_campaign_budget'] as const

interface Write {
  level: 'adset' | 'campaign'
  entityId: string
  at: number
  budgetMinor: number
  /** Not confirmed: may be live or not, so it can only raise the count. */
  maybe: boolean
}

/** null = a run could not be understood. The caller must treat the total as unread, not as unchanged. */
export function applyOwnWrites<T extends OverlayRow>(
  rows: readonly T[],
  captures: readonly CaptureRow[],
  runs: readonly OwnWriteRun[],
  adAccountId: string,
): T[] | null {
  const capturedAt = { adset: latestComplete(captures, 'adset'), campaign: latestComplete(captures, 'campaign') }
  const allCapturedAt = Math.min(capturedAt.adset, capturedAt.campaign)
  const writes: Write[] = []
  for (const run of runs) {
    const write = parseWrite(run, adAccountId, allCapturedAt)
    if (write === 'bad') return null
    if (write !== 'skip') writes.push(write)
  }
  const out = rows.map((row) => ({ ...row }))
  for (const write of writes.sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0))) {
    if (write.at <= capturedAt[write.level]) continue
    const target = newestRow(out, write)
    // ME changed something no snapshot has ever seen: the total is not known.
    if (!target) return null
    if (Date.parse(String(target.captured_at)) >= write.at) continue
    if (write.maybe) {
      const known = target.daily_budget_minor === null ? Number.NaN : Number(target.daily_budget_minor)
      // An unconfirmed raise must not turn an unread budget into a number.
      if (!Number.isSafeInteger(known) || known <= 0) return null
      target.daily_budget_minor = Math.max(known, write.budgetMinor)
    } else {
      target.daily_budget_minor = write.budgetMinor
    }
  }
  return out
}

function parseWrite(run: OwnWriteRun, adAccountId: string, allCapturedAt: number): Write | 'bad' | 'skip' {
  const confirmed = run.status === 'succeeded'
  if (!confirmed && run.action_key !== 'ads.scale_unit_budget') return 'skip'
  // Still running: it may reach Meta at any moment, so no capture is newer than it.
  const at = run.status === 'running' ? Number.POSITIVE_INFINITY
    : typeof run.finished_at === 'string' ? Date.parse(run.finished_at) : Number.NaN
  if (Number.isNaN(at)) return 'bad'
  if (at <= allCapturedAt) return 'skip'
  const input = run.input as Record<string, unknown> | null
  if (!input || typeof input !== 'object' || typeof input.ad_account_id !== 'string') return 'bad'
  if (bare(input.ad_account_id) !== bare(adAccountId)) return 'skip'
  const onCampaign = run.action_key === 'ads.cut_campaign_budget'
    || (run.action_key === 'ads.scale_unit_budget' && typeof input.campaign_id === 'string' && input.campaign_id !== '')
  const entityId = onCampaign ? input.campaign_id : input.adset_id
  if (typeof entityId !== 'string' || !entityId) return 'bad'
  const after = typeof input.after_cents === 'number' ? Math.round(input.after_cents) : Number.NaN
  if (!Number.isSafeInteger(after) || after <= 0) return 'bad'
  return { level: onCampaign ? 'campaign' : 'adset', entityId, at, budgetMinor: after, maybe: !confirmed }
}

function latestComplete(captures: readonly CaptureRow[], level: Write['level']): number {
  let best = Number.NEGATIVE_INFINITY
  for (const c of captures) {
    if (c.level !== level || c.complete !== true || c.skipped_shared === true || typeof c.captured_at !== 'string') continue
    if (typeof c.error === 'string' && c.error.trim()) continue
    const at = Date.parse(c.captured_at)
    if (Number.isFinite(at) && at > best) best = at
  }
  return best
}

function newestRow<T extends OverlayRow>(rows: readonly T[], write: Write): T | null {
  let best: T | null = null
  let bestAt = Number.NEGATIVE_INFINITY
  for (const row of rows) {
    if (row.level !== write.level || row.entity_id !== write.entityId || typeof row.captured_at !== 'string') continue
    const at = Date.parse(row.captured_at)
    if (at > bestAt) { best = row; bestAt = at }
  }
  return best
}

function bare(id: string): string {
  return id.replace(/^act_/, '')
}
