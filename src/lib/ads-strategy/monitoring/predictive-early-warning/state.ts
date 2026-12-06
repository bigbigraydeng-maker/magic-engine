/**
 * What was already alerted today, per client and account day.
 *
 * Lives in the cron's own run log (cron_run_logs.summary.earlyWarning.state), NOT in clients.leads_config:
 * that column also holds settings people edit, and a read-modify-write every 10 minutes could silently
 * put an old copy back over a change saved in between (2026-11-30).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { shiftDay } from '@/lib/ads-strategy/intraday-spend/sample'
import { objectOf } from './switch'

export const EARLY_WARNING_JOB = 'ad-intraday-spend-sample'
const KEEP_DAYS = 2

export interface AlertReceipt {
  /** spend / max(results, 1) when last alerted. */
  cost: number
  times: number
}

export interface DayState {
  receipts: Record<string, AlertReceipt>
  /** Alert key -> the plain line shown in the to-do list and the patrol. One per key, so a retry never repeats itself. */
  lines: Record<string, string>
  skipNote: string | null
}

/** clientId -> accountDay -> state */
export type EarlyWarningState = Record<string, Record<string, DayState>>

export function emptyDay(): DayState {
  return { receipts: {}, lines: {}, skipNote: null }
}

/** Throws when the log cannot be read: without it every round would alert again. */
export async function loadEarlyWarningState(sb: SupabaseClient): Promise<EarlyWarningState> {
  const { data, error } = await sb
    .from('cron_run_logs')
    .select('summary')
    .eq('job_name', EARLY_WARNING_JOB)
    .not('summary->earlyWarning->state', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(error.message)
  const summary = objectOf((data?.[0] as { summary?: unknown } | undefined)?.summary)
  return parseState(objectOf(summary?.earlyWarning)?.state)
}

export function parseState(raw: unknown): EarlyWarningState {
  const out: EarlyWarningState = {}
  for (const [clientId, days] of Object.entries(objectOf(raw) ?? {})) {
    for (const [day, value] of Object.entries(objectOf(days) ?? {})) {
      const parsed = parseDay(value)
      if (parsed) (out[clientId] ??= {})[day] = parsed
    }
  }
  return out
}

/** Drops days older than yesterday, so the log row stays small. */
export function pruneState(state: EarlyWarningState, today: string): EarlyWarningState {
  const oldest = shiftDay(today, -(KEEP_DAYS - 1))
  const out: EarlyWarningState = {}
  for (const [clientId, days] of Object.entries(state)) {
    const kept = Object.entries(days).filter(([day]) => day >= oldest)
    if (kept.length > 0) out[clientId] = Object.fromEntries(kept)
  }
  return out
}

function parseDay(value: unknown): DayState | null {
  const o = objectOf(value)
  if (!o) return null
  const receipts: Record<string, AlertReceipt> = {}
  for (const [key, row] of Object.entries(objectOf(o.receipts) ?? {})) {
    const r = objectOf(row)
    if (r && typeof r.cost === 'number' && typeof r.times === 'number') receipts[key] = { cost: r.cost, times: r.times }
  }
  const lines: Record<string, string> = {}
  for (const [key, line] of Object.entries(objectOf(o.lines) ?? {})) {
    if (typeof line === 'string') lines[key] = line
  }
  return { receipts, lines, skipNote: typeof o.skipNote === 'string' ? o.skipNote : null }
}

/** Everything a person should see for that day, in plain words. */
export function dayMessages(day: DayState | undefined): string[] {
  if (!day) return []
  return [...(day.skipNote ? [day.skipNote] : []), ...Object.values(day.lines)]
}
