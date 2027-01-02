/**
 * Pure helpers for the monthly deck share flow: token, sanitising, overrides, link state.
 * No I/O here so every rule is unit-testable.
 */
import { createHash, randomBytes } from 'crypto'
import type { MonthlyReportData } from '@/lib/reports/monthly-aggregator'
import type {
  DeckExportOverrides,
  DeckNextMonthItem,
  DeckReviewAgendaItem,
} from '@/app/dashboard/reports/[clientId]/monthly/_components/exportDeckHtml'

export const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
export const DEFAULT_SHARE_DAYS = 30
export const MAX_SHARE_DAYS = 90

const MAX_CONCLUSION = 1200
const MAX_ITEM_TITLE = 80
const MAX_ITEM_BODY = 400
const MAX_AGENDA_ITEMS = 8

export function hashShareToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** 256-bit random token (43 url-safe chars). Only the hash is stored. */
export function generateShareToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString('base64url')
  return { token, hash: hashShareToken(token) }
}

export function isWellFormedShareToken(value: string): boolean {
  return SHARE_TOKEN_PATTERN.test(value)
}

export function clampShareDays(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n) || n < 1) return DEFAULT_SHARE_DAYS
  return Math.min(Math.floor(n), MAX_SHARE_DAYS)
}

/** `YYYY-MM` of the month before the given `YYYY-MM-DD` day key. */
export function previousMonthKey(todayKey: string): string {
  const [y, m] = todayKey.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 2, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/**
 * An instant on the last day of `periodKey` that falls on that same calendar day in every
 * AU/NZ timezone (06:00 UTC = 16:00–19:00 local). Used to make the aggregator report a closed month.
 */
export function monthEndAnchor(periodKey: string): Date {
  const [y, m] = periodKey.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0, 6, 0, 0))
}

/** Remove internal-only fields before the report is stored or shown to a client. */
export function sanitizeReportForClient(report: MonthlyReportData): MonthlyReportData {
  return {
    ...report,
    usage: null,
    geo: { ...report.geo, directive_id: null },
    period_label: report.period_label.replace(/（至今）$/, ''),
    period_scope_note: report.period_scope_note.replace('，本月至今）', '，整月）'),
  }
}

function cleanText(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.trim().slice(0, max) : ''
}

/** Validate untrusted FDE input. Unknown keys are dropped; empty strings are dropped. */
export function normalizeOverrides(raw: unknown): DeckExportOverrides {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: DeckExportOverrides = {}

  const conclusion = cleanText(input.coreConclusion, MAX_CONCLUSION)
  if (conclusion) out.coreConclusion = conclusion

  if (Array.isArray(input.nextMonthItems)) {
    const items: DeckNextMonthItem[] = []
    for (const it of input.nextMonthItems.slice(0, 10)) {
      if (items.length >= 3) break
      const rec = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>
      const title = cleanText(rec.title, MAX_ITEM_TITLE)
      if (!title) continue
      items.push({ title, body: cleanText(rec.body, MAX_ITEM_BODY) })
    }
    if (items.length > 0) out.nextMonthItems = items
  }

  if (Array.isArray(input.reviewAgendaItems)) {
    const items: DeckReviewAgendaItem[] = []
    for (const it of input.reviewAgendaItems.slice(0, MAX_AGENDA_ITEMS * 2)) {
      if (items.length >= MAX_AGENDA_ITEMS) break
      const rec = (it && typeof it === 'object' ? it : {}) as Record<string, unknown>
      const title = cleanText(rec.title, MAX_ITEM_TITLE)
      if (!title) continue
      const item: DeckReviewAgendaItem = { title }
      const body = cleanText(rec.body, MAX_ITEM_BODY)
      if (body) item.body = body
      const mins = Number(rec.durationMin)
      if (Number.isFinite(mins) && mins > 0 && mins <= 180) item.durationMin = Math.round(mins)
      items.push(item)
    }
    if (items.length > 0) out.reviewAgendaItems = items
  }

  return out
}

export type ShareLinkState = 'ok' | 'not_published' | 'revoked' | 'expired'

export function shareLinkState(
  row: { status: string; share_expires_at: string | null },
  now: Date = new Date(),
): ShareLinkState {
  if (row.status === 'revoked') return 'revoked'
  if (row.status !== 'published') return 'not_published'
  if (!row.share_expires_at || Date.parse(row.share_expires_at) <= now.getTime()) return 'expired'
  return 'ok'
}
