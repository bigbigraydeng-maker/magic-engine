/**
 * Monthly deck draft generation. Creates DRAFT rows only: it never publishes a link and
 * never contacts a client. FDE must review and publish by hand.
 */
import {
  monthEndAnchor,
  previousMonthKey,
  sanitizeReportForClient,
} from '@/lib/reports/monthly-deck-share'
import type { MonthlyReportData } from '@/lib/reports/monthly-aggregator'

/** Drafts are created on NZ day 1..GENERATION_WINDOW_DAYS so a missed day is caught up. */
export const GENERATION_WINDOW_DAYS = 5
/** Safety cap on clients per run; the rest are picked up on the next daily knock. */
export const MAX_CLIENTS_PER_RUN = 40

export interface DeckCronDeps {
  now: Date
  dryRun: boolean
  listActiveClientIds: () => Promise<string[]>
  hasDraft: (clientId: string, periodKey: string) => Promise<boolean>
  buildReport: (clientId: string, anchor: Date) => Promise<MonthlyReportData>
  insertDraft: (input: { clientId: string; periodKey: string; snapshot: MonthlyReportData }) => Promise<boolean>
}

export interface DeckCronResult {
  status: 'skipped_disabled' | 'skipped_outside_window' | 'ran'
  periodKey: string | null
  created: number
  existing: number
  wouldCreate: number
  failed: number
  errors: string[]
}

/** Calendar day key in Pacific/Auckland. */
export function nzDayKey(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Pacific/Auckland',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
}

export function isDraftGenerationEnabled(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === 'on'
}

export async function runMonthlyDeckDrafts(deps: DeckCronDeps): Promise<DeckCronResult> {
  const result: DeckCronResult = {
    status: 'ran',
    periodKey: null,
    created: 0,
    existing: 0,
    wouldCreate: 0,
    failed: 0,
    errors: [],
  }
  const today = nzDayKey(deps.now)
  const dayOfMonth = Number(today.slice(8, 10))
  if (dayOfMonth > GENERATION_WINDOW_DAYS) {
    result.status = 'skipped_outside_window'
    return result
  }
  const periodKey = previousMonthKey(today)
  result.periodKey = periodKey
  const anchor = monthEndAnchor(periodKey)

  const clientIds = (await deps.listActiveClientIds()).slice(0, MAX_CLIENTS_PER_RUN)
  for (const clientId of clientIds) {
    try {
      if (await deps.hasDraft(clientId, periodKey)) {
        result.existing += 1
        continue
      }
      if (deps.dryRun) {
        result.wouldCreate += 1
        continue
      }
      const report = await deps.buildReport(clientId, anchor)
      const inserted = await deps.insertDraft({
        clientId,
        periodKey,
        snapshot: sanitizeReportForClient(report),
      })
      if (inserted) result.created += 1
      else result.existing += 1
    } catch (err) {
      result.failed += 1
      result.errors.push(`${clientId}: ${err instanceof Error ? err.message : 'unknown error'}`)
    }
  }
  return result
}
