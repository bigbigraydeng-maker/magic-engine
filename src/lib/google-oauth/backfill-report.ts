/**
 * Counts for the google_oauth_tokens → platform_oauth_connections backfill.
 * Answers the question that gates GOOGLE_OAUTH_LEGACY_READ=off: would every
 * client on the legacy table still be served by its encrypted google_gsc grant?
 */

export interface LegacyGrantRow {
  client_id: string
  scopes: string[] | null
}

export interface EncryptedGrantRow {
  client_id: string
  status: string
  scopes: string[] | null
}

export interface BackfillReport {
  legacy: number
  covered: number
  /** No encrypted row at all — `--live` inserts these. */
  missing: string[]
  /** Only revoked / expired / error rows — the backfill skips them; re-authorise. */
  inactive: string[]
  /** Active, but lacks a scope the legacy grant has — re-authorise. */
  narrower: string[]
}

export function buildBackfillReport(
  legacy: LegacyGrantRow[],
  encrypted: EncryptedGrantRow[],
): BackfillReport {
  const report: BackfillReport = { legacy: legacy.length, covered: 0, missing: [], inactive: [], narrower: [] }
  for (const row of legacy) {
    const own = encrypted.filter((e) => e.client_id === row.client_id)
    const active = own.filter((e) => e.status === 'active')
    if (own.length === 0) report.missing.push(row.client_id)
    else if (active.length === 0) report.inactive.push(row.client_id)
    else if (active.some((e) => (row.scopes ?? []).every((s) => (e.scopes ?? []).includes(s)))) report.covered++
    else report.narrower.push(row.client_id)
  }
  return report
}
