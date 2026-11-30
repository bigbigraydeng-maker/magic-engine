/**
 * Settings snapshots run every 6 hours. What ME itself changed and read back since the last one is
 * already known from the kernel's own run, so the cap check should count it.
 *
 * 2026-11-30: a budget went 200 -> 160 and the next draft card still counted 200 and could not be
 * pressed. Re-capturing right after the write was tried and dropped: the new capture breaks the
 * kernel's same-round evidence for other pending actions (see the ledger card).
 *
 * Pure: no database, no Meta, nothing written. Once a complete capture is newer than the write, the
 * capture wins, so a later change made in Ads Manager is never hidden by an old run.
 */

export interface OwnWriteRun {
  action_key: unknown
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
}

/** null = a run could not be understood. The caller must treat the total as unread, not as unchanged. */
export function applyOwnWrites<T extends OverlayRow>(
  rows: readonly T[],
  captures: readonly CaptureRow[],
  runs: readonly OwnWriteRun[],
  adAccountId: string,
): T[] | null {
  const writes: Write[] = []
  for (const run of runs) {
    const write = parseWrite(run, adAccountId)
    if (write === 'bad') return null
    if (write !== 'other_account') writes.push(write)
  }
  const capturedAt = { adset: latestComplete(captures, 'adset'), campaign: latestComplete(captures, 'campaign') }
  const out = rows.map((row) => ({ ...row }))
  for (const write of writes.sort((a, b) => a.at - b.at)) {
    if (write.at <= capturedAt[write.level]) continue
    const target = newestRow(out, write)
    // ME changed something no snapshot has ever seen: the total is not known.
    if (!target) return null
    target.daily_budget_minor = write.budgetMinor
  }
  return out
}

function parseWrite(run: OwnWriteRun, adAccountId: string): Write | 'bad' | 'other_account' {
  const input = run.input as Record<string, unknown> | null
  if (!input || typeof input !== 'object' || typeof input.ad_account_id !== 'string') return 'bad'
  if (bare(input.ad_account_id) !== bare(adAccountId)) return 'other_account'
  const at = typeof run.finished_at === 'string' ? Date.parse(run.finished_at) : Number.NaN
  if (!Number.isFinite(at)) return 'bad'
  const onCampaign = run.action_key === 'ads.cut_campaign_budget'
    || (run.action_key === 'ads.scale_unit_budget' && typeof input.campaign_id === 'string' && input.campaign_id !== '')
  const entityId = onCampaign ? input.campaign_id : input.adset_id
  if (typeof entityId !== 'string' || !entityId) return 'bad'
  const level = onCampaign ? 'campaign' : 'adset'
  const after = input.after_cents
  if (typeof after !== 'number' || !Number.isSafeInteger(after) || after <= 0) return 'bad'
  return { level, entityId, at, budgetMinor: after }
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
