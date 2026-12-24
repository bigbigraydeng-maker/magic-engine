/**
 * A client's own switch for the staff → AI hand-back:
 *   clients.leads_config.ai_handback = { "mode": "dry_run" | "live", "quiet_days": 7, "daily_max": 10, "staff_names": ["…"] }
 * No entry, or anything unreadable in it = null = this client is not touched.
 * `staff_names`: the names staff sign with, so "Thanks, <name>" reads as courtesy.
 */

export interface HandbackSettings { mode: 'dry_run' | 'live'; quietDays: number; dailyMax: number; staffNames: string[] }

function wholeNumber(v: unknown, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

export function readHandbackSettings(leadsConfig: unknown): HandbackSettings | null {
  const raw = (leadsConfig as { ai_handback?: unknown } | null)?.ai_handback as Record<string, unknown> | null | undefined
  if (typeof raw !== 'object' || raw === null || (raw.mode !== 'dry_run' && raw.mode !== 'live')) return null
  const quietDays = wholeNumber(raw.quiet_days, 7, 3, 60)
  const dailyMax = wholeNumber(raw.daily_max, 10, 0, 100)
  const names = raw.staff_names === undefined ? [] : raw.staff_names
  if (quietDays === null || dailyMax === null || !Array.isArray(names) || !names.every((n): n is string => typeof n === 'string')) return null
  return { mode: raw.mode, quietDays, dailyMax, staffNames: names }
}
