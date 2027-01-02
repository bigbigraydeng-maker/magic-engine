/**
 * Counts for the google_oauth_tokens → platform_oauth_connections backfill.
 * Answers the question that gates GOOGLE_OAUTH_LEGACY_READ=off: would every
 * client on the legacy table still be served by its encrypted google_gsc grant?
 */

export interface LegacyGrantRow {
  client_id: string
  scopes: string[] | null
  google_email: string | null
}

export interface EncryptedGrantRow {
  client_id: string
  account_id: string
  created_at: string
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
  /** The grant the app would use lacks a scope the legacy grant has — re-authorise. */
  narrower: string[]
  /** The grant the app would use belongs to another Google account than the legacy row. */
  otherAccount: string[]
}

export function buildBackfillReport(
  legacy: LegacyGrantRow[],
  encrypted: EncryptedGrantRow[],
): BackfillReport {
  const report: BackfillReport = { legacy: legacy.length, covered: 0, missing: [], inactive: [], narrower: [], otherAccount: [] }
  for (const row of legacy) {
    const own = encrypted.filter((e) => e.client_id === row.client_id)
    // Judge the one row the app would pick: the newest active one.
    const used = own
      .filter((e) => e.status === 'active')
      .sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0]
    if (own.length === 0) report.missing.push(row.client_id)
    else if (!used) report.inactive.push(row.client_id)
    else if (used.account_id !== (row.google_email ?? row.client_id)) report.otherAccount.push(row.client_id)
    else if (!(row.scopes ?? []).every((s) => (used.scopes ?? []).includes(s))) report.narrower.push(row.client_id)
    else report.covered++
  }
  return report
}
