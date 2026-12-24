/**
 * Send records as a CSV the content workspace can re-import, keyed by its record id.
 */

import type { SendRecord, SendStatus } from './types'

const STATUS_LABEL: Record<SendStatus, string> = {
  previewed: '只预览，没放行',
  queued: '已放行，排队中',
  sending: '发送中，结果未回',
  sent: '已发出',
  dry_run: '演练，没有真发',
  failed: '没有发出',
  unknown: '结果不明，先别重发',
  skipped: '已跳过',
}

export function sendStatusLabel(status: SendStatus): string {
  return STATUS_LABEL[status]
}

/** Quote every cell, and defuse cells a spreadsheet would run as a formula. */
function cell(value: string | null): string {
  const text = value ?? ''
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replace(/"/g, '""')}"`
}

export function sendRecordsCsv(items: readonly SendRecord[]): string {
  const header = ['record_id', 'factory', 'category', 'email', 'website', 'source', 'status', 'status_label', 'note', 'attempted_at', 'message_id']
  const lines = [...items].sort((a, b) => a.rowIndex - b.rowIndex).map((i) => [
    i.airtableRecordId, i.factoryName, i.category, i.email, i.website, i.sourceChannel,
    i.status, sendStatusLabel(i.status), i.note, i.attemptedAt, i.providerMessageId,
  ].map(cell).join(','))
  return [header.join(','), ...lines].join('\n') + '\n'
}
