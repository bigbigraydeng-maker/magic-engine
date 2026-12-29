/**
 * A client's own switch for the staff → AI hand-back:
 *   clients.leads_config.ai_handback = { "mode": "dry_run" | "live", "ai_daily_usd": 0.5, "quiet_days": 7, "waiting_hours": 48, "daily_max": 10, "time_zone": "Pacific/Auckland" }
 * No entry, or anything unreadable in it = null = this client is not touched. `ai_daily_usd` and `time_zone` have no
 * default: somebody must have written down how much a day may cost, and whose calendar "later" is measured on.
 */

/** The actor on every mark of this job. */
export const HANDBACK_ACTOR = 'system:ai-handback'

export interface HandbackSettings { mode: 'dry_run' | 'live'; aiDailyUsd: number; quietDays: number; waitingHours: number; dailyMax: number; timeZone: string }

/** The calendar day it is for this client; throws on an unknown zone. */
export function dayIn(timeZone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)
}

function readZone(v: unknown): string | null {
  if (typeof v !== 'string') return null
  try { dayIn(v, new Date(0)); return v } catch { return null }
}

/** Nobody can set more than this by a slip of the decimal point. */
const MAX_DAILY_USD = 5

function wholeNumber(v: unknown, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

export function readHandbackSettings(leadsConfig: unknown): HandbackSettings | null {
  const raw = (leadsConfig as { ai_handback?: unknown } | null)?.ai_handback as Record<string, unknown> | null | undefined
  if (typeof raw !== 'object' || raw === null || (raw.mode !== 'dry_run' && raw.mode !== 'live')) return null
  const usd = raw.ai_daily_usd
  if (typeof usd !== 'number' || !(usd > 0 && usd <= MAX_DAILY_USD)) return null
  const quietDays = wholeNumber(raw.quiet_days, 7, 3, 60)
  const waitingHours = wholeNumber(raw.waiting_hours, 48, 12, 168)
  const dailyMax = wholeNumber(raw.daily_max, 10, 0, 100)
  const timeZone = readZone(raw.time_zone)
  if (quietDays === null || waitingHours === null || dailyMax === null || timeZone === null) return null
  return { mode: raw.mode, aiDailyUsd: usd, quietDays, waitingHours, dailyMax, timeZone }
}

/** Does this client also want "waiting longer than `waiting_hours`" in the PM's daily to-do? Off unless written as true. */
export function reportsWaiting(leadsConfig: unknown): boolean {
  return (leadsConfig as { ai_handback?: { report_waiting?: unknown } | null } | null)?.ai_handback?.report_waiting === true
}
