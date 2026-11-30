/** Read what the confirmation-card endpoints send back. Anything unreadable becomes null. */

import type { BudgetCardOutcome } from '@/lib/action-submission/budget-outcome'
import type { AddCreativeCardDetail } from '@/lib/ads-creative-card/display'
import type { VideoUploadCardDetail } from '@/lib/ads-strategy/video-upload-card'
import type { CardStatus } from '@/lib/confirmation-card/view'

export interface CardPayload {
  readonly runId: string
  readonly expectedDecisionId: string
  readonly fingerprint: string
  readonly what: string
  readonly account: string
  readonly amount: string
  readonly date: string
  readonly scope: string
  readonly expiresLabel: string
  readonly statusLine: string
  readonly status: CardStatus
  readonly confirmEnabled: boolean
  readonly declineEnabled: boolean
  readonly blockedReason: string | null
  readonly addCreativeDetail?: AddCreativeCardDetail | null
  readonly addCreativeStatusChip?: string | null
  readonly videoUploadDetail?: VideoUploadCardDetail | null
  readonly budgetOutcome?: BudgetCardOutcome | null
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

function readVideoUploadDetail(value: unknown): VideoUploadCardDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (typeof row.videoUrl !== 'string' || !row.videoUrl.startsWith('https://')) return null
  return { videoUrl: row.videoUrl, title: text(row.title) }
}

function readAddCreativeDetail(value: unknown): AddCreativeCardDetail | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const adName = text(row.adName)
  const headline = text(row.headline)
  const primaryText = text(row.primaryText)
  const ctaLabel = text(row.ctaLabel)
  const adSetLabel = text(row.adSetLabel)
  const newAdStatusLabel = text(row.newAdStatusLabel)
  const confirmSentence = text(row.confirmSentence)
  const imageFilename = text(row.imageFilename)
  if (!adName || !headline || !primaryText || !ctaLabel || !adSetLabel || !newAdStatusLabel || !confirmSentence || !imageFilename) {
    return null
  }
  const imageUrl = typeof row.imageUrl === 'string' && row.imageUrl.startsWith('https://') ? row.imageUrl : null
  return {
    imageUrl,
    imageFilename,
    adName,
    headline,
    primaryText,
    ctaLabel,
    adSetLabel,
    newAdStatusLabel,
    confirmSentence,
  }
}

function readBudgetOutcome(value: unknown): BudgetCardOutcome | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const line = text(row.line)
  if (!line) return null
  if (row.state !== 'done' && row.state !== 'failed' && row.state !== 'working' && row.state !== 'unknown') return null
  return { state: row.state, line }
}

function readStatus(value: unknown): CardStatus {
  if (value === 'waiting' || value === 'confirmed' || value === 'declined' || value === 'expired' || value === 'voided') {
    return value
  }
  return 'waiting'
}

export function toCardPayload(value: unknown): CardPayload | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const what = text(row.what)
  const account = text(row.account)
  const amount = text(row.amount)
  const date = text(row.date)
  const scope = text(row.scope)
  const expiresLabel = text(row.expiresLabel)
  const statusLine = text(row.statusLine)
  const runId = text(row.runId)
  const expectedDecisionId = text(row.expectedDecisionId)
  const fingerprint = text(row.fingerprint)
  if (!what || !account || !amount || !date || !scope || !expiresLabel || !statusLine) return null
  if (!runId || !expectedDecisionId || !fingerprint) return null
  if (typeof row.confirmEnabled !== 'boolean' || typeof row.declineEnabled !== 'boolean') return null
  if (row.blockedReason !== null && typeof row.blockedReason !== 'string') return null
  return {
    runId,
    expectedDecisionId,
    fingerprint,
    what,
    account,
    amount,
    date,
    scope,
    expiresLabel,
    statusLine,
    status: readStatus(row.status),
    confirmEnabled: row.confirmEnabled,
    declineEnabled: row.declineEnabled,
    blockedReason: row.blockedReason,
    addCreativeDetail: readAddCreativeDetail(row.addCreativeDetail),
    addCreativeStatusChip: text(row.addCreativeStatusChip),
    videoUploadDetail: readVideoUploadDetail(row.videoUploadDetail),
    budgetOutcome: readBudgetOutcome(row.budgetOutcome),
  }
}

/** null = the answer is not a card list, which is not the same as an empty list. */
export function readList(value: unknown): CardPayload[] | null {
  if (!value || typeof value !== 'object' || !('cards' in value)) return null
  const cards = (value as { cards: unknown }).cards
  if (!Array.isArray(cards)) return null
  return cards.map(toCardPayload).filter((card): card is CardPayload => card !== null)
}
