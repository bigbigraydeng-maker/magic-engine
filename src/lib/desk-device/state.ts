/**
 * Desk device state — pure rules, no IO.
 *
 * The desk device only draws and rings. Every decision (which face, which
 * chime, whether it is quiet time) is made here so a rule change never needs a
 * firmware flash. Contract: docs/specs/2026-12-11-desk-device-state-api.md.
 *
 * Rule order (first hit wins):
 *   1. cost alert   — target cost set, spend >= 2x target, cost per lead > target
 *   2. worried      — an unreplied inquiry has waited >= reminderMinutes
 *   3. happy        — a lead arrived within newLeadMinutes
 *   4. inquiry      — any unreplied inquiry (not yet overdue)
 *   5. normal
 */

export type DeskMood = 'normal' | 'happy' | 'worried' | 'alert'
export type DeskChime = 'none' | 'new_lead' | 'inquiry' | 'alert'

export interface DeskPolicy {
  reminderMinutes: number
  newLeadMinutes: number
  quietStartHour: number
  quietEndHour: number
  pollSeconds: number
}

export const DEFAULT_DESK_POLICY: DeskPolicy = {
  reminderMinutes: 120,
  newLeadMinutes: 10,
  quietStartHour: 21,
  quietEndHour: 7,
  pollSeconds: 60,
}

export interface DeskUnreplied {
  conversationId: string
  lastMessageAt: string
}

export interface DeskInputs {
  businessName: string
  currency: string | null
  /** Local calendar day the "today" numbers belong to (YYYY-MM-DD). */
  day: string
  /** Local hour 0..23, for quiet time. */
  localHour: number
  leadsToday: number
  spendToday: number | null
  targetCpl: number | null
  latestLead: { id: string; name: string | null; occurredAt: string } | null
  unreplied: readonly DeskUnreplied[]
  now: Date
  policy?: Partial<DeskPolicy>
}

export interface DeskState {
  business_name: string
  currency: string | null
  today: { leads: number; spend: number; cpl: number | null }
  inquiries: { unreplied: number; oldest_minutes: number }
  latest_lead: { name: string }
  mood: DeskMood
  headline: string
  alert_text: string
  chime: DeskChime
  chime_id: string
  quiet: boolean
  next_poll_seconds: number
}

interface Verdict {
  mood: DeskMood
  chime: DeskChime
  chimeId: string
  headline: string
  alertText: string
}

const MINUTE_MS = 60_000

/** "Sarah Kim Lee" → "Sarah L." ; non-ASCII names are dropped (v1 screen is ASCII only). */
export function shortName(name: string | null): string {
  const parts = (name ?? '').replace(/[^\x20-\x7E]/g, ' ').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return ''
  const first = parts[0].slice(0, 14)
  if (parts.length === 1) return first
  return `${first} ${parts[parts.length - 1][0].toUpperCase()}.`
}

function minutesSince(iso: string, now: Date): number {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return 0
  return Math.max(0, Math.floor((now.getTime() - t) / MINUTE_MS))
}

export function costOverTarget(spend: number | null, leads: number, target: number | null): boolean {
  if (target === null || target <= 0 || spend === null) return false
  if (spend < target * 2) return false
  return leads === 0 || spend / leads > target
}

export function isQuietHour(hour: number, p: DeskPolicy): boolean {
  if (p.quietStartHour === p.quietEndHour) return false
  return p.quietStartHour > p.quietEndHour
    ? hour >= p.quietStartHour || hour < p.quietEndHour
    : hour >= p.quietStartHour && hour < p.quietEndHour
}

function oldestFirst(list: readonly DeskUnreplied[]): DeskUnreplied[] {
  return [...list].sort((a, b) => Date.parse(a.lastMessageAt) - Date.parse(b.lastMessageAt))
}

function inquiryVerdict(input: DeskInputs, p: DeskPolicy): Verdict | null {
  if (input.unreplied.length === 0) return null
  const sorted = oldestFirst(input.unreplied)
  const oldest = sorted[0]
  const n = input.unreplied.length
  if (minutesSince(oldest.lastMessageAt, input.now) >= p.reminderMinutes) {
    const hours = Math.round(p.reminderMinutes / 60)
    const label = n === 1 ? '1 inquiry' : `${n} inquiries`
    return { mood: 'worried', chime: 'inquiry', chimeId: `overdue-${oldest.conversationId}`, headline: `${label} waiting over ${hours}h`, alertText: '' }
  }
  const newest = sorted[sorted.length - 1]
  const headline = n === 1 ? 'New inquiry waiting' : `${n} inquiries waiting`
  return { mood: 'normal', chime: 'inquiry', chimeId: `inquiry-${newest.conversationId}`, headline, alertText: '' }
}

function decide(input: DeskInputs, p: DeskPolicy): Verdict {
  if (costOverTarget(input.spendToday, input.leadsToday, input.targetCpl)) {
    return { mood: 'alert', chime: 'alert', chimeId: `${input.day}-cpl`, headline: '', alertText: 'Cost per lead over target' }
  }
  const overdue = inquiryVerdict(input, p)
  if (overdue?.mood === 'worried') return overdue
  const lead = input.latestLead
  if (lead && minutesSince(lead.occurredAt, input.now) < p.newLeadMinutes) {
    const name = shortName(lead.name)
    return { mood: 'happy', chime: 'new_lead', chimeId: `lead-${lead.id}`, headline: name ? `New lead: ${name}` : 'New lead', alertText: '' }
  }
  return overdue ?? { mood: 'normal', chime: 'none', chimeId: '', headline: '', alertText: '' }
}

export function buildDeskState(input: DeskInputs): DeskState {
  const p: DeskPolicy = { ...DEFAULT_DESK_POLICY, ...input.policy }
  const v = decide(input, p)
  const spend = input.spendToday ?? 0
  const sorted = oldestFirst(input.unreplied)
  return {
    business_name: input.businessName.replace(/[^\x20-\x7E]/g, '').trim().slice(0, 40) || 'Magic Engine',
    currency: input.currency,
    today: {
      leads: input.leadsToday,
      spend: Math.round(spend * 100) / 100,
      cpl: input.leadsToday > 0 && input.spendToday !== null ? Math.round((spend / input.leadsToday) * 100) / 100 : null,
    },
    inquiries: {
      unreplied: input.unreplied.length,
      oldest_minutes: sorted.length ? minutesSince(sorted[0].lastMessageAt, input.now) : 0,
    },
    latest_lead: { name: shortName(input.latestLead?.name ?? null) },
    mood: v.mood,
    headline: v.headline.slice(0, 40),
    alert_text: v.alertText.slice(0, 40),
    chime: v.chime,
    chime_id: v.chimeId,
    quiet: isQuietHour(input.localHour, p),
    next_poll_seconds: p.pollSeconds,
  }
}
