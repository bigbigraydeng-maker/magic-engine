/**
 * A client's own switch for the staff → AI hand-back:
 *   clients.leads_config.ai_handback = { "mode": "dry_run" | "live", "quiet_days": 7, "daily_max": 10, "staff_names": ["…"], "offers": ["…"] }
 * No entry, or anything unreadable in it = null = this client is not touched.
 * `staff_names`: the names staff sign with, so "Thanks, <name>" reads as courtesy.
 * `offers`: the names of what the client sells, as staff writes them in notes ("follow up <name>").
 */

/** The actor on every mark of this job. */
export const HANDBACK_ACTOR = 'system:ai-handback'

export interface HandbackSettings { mode: 'dry_run' | 'live'; quietDays: number; dailyMax: number; staffNames: string[]; offers: string[] }

function textList(v: unknown): string[] | null {
  if (v === undefined) return []
  return Array.isArray(v) && v.every((n): n is string => typeof n === 'string') ? v : null
}

function wholeNumber(v: unknown, fallback: number, min: number, max: number): number | null {
  if (v === undefined) return fallback
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null
}

export function readHandbackSettings(leadsConfig: unknown): HandbackSettings | null {
  const raw = (leadsConfig as { ai_handback?: unknown } | null)?.ai_handback as Record<string, unknown> | null | undefined
  if (typeof raw !== 'object' || raw === null || (raw.mode !== 'dry_run' && raw.mode !== 'live')) return null
  const quietDays = wholeNumber(raw.quiet_days, 7, 3, 60)
  const dailyMax = wholeNumber(raw.daily_max, 10, 0, 100)
  const staffNames = textList(raw.staff_names)
  const offers = textList(raw.offers)
  if (quietDays === null || dailyMax === null || staffNames === null || offers === null) return null
  return { mode: raw.mode, quietDays, dailyMax, staffNames, offers }
}
