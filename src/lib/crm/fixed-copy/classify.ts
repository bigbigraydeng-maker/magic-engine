export type ReleaseKind = 'sent' | 'rate_limited' | 'blocked' | 'failed' | 'unknown'

export interface ReleaseView {
  kind: ReleaseKind
  label: string
  retryable: boolean
}

const BLOCKED_REASONS = new Set([
  'frequency_cap',
  'frequency_unverifiable',
  'do_not_contact',
  'dnc_check_failed',
  'email_unsubscribed',
  'unsubscribe_unverifiable',
  'booked_elsewhere',
  'booked_unverifiable',
  'not_enquirer',
  'recipient_not_allowed',
  'already_followed_up',
  'duplicate_template',
  'content_blocked',
  'placeholder_left',
  'catalogue_expired',
  'catalogue_unavailable',
])

export function classifyRelease(input: { ok: boolean; status: number; reason?: string; duplicate?: boolean }): ReleaseView {
  if (input.ok) {
    return {
      kind: 'sent',
      label: input.duplicate === true ? '已发出（刚才已经发过，没有再发第二遍）' : '已发出',
      retryable: false,
    }
  }
  if (input.status === 429 || input.reason === 'quota') {
    return { kind: 'rate_limited', label: '429 限流（可稍后继续）', retryable: true }
  }
  if (input.status === 502 || input.status === 503 || input.reason === 'send_unknown' || input.reason === 'duplicate_unfinished') {
    return { kind: 'unknown', label: '结果不明，先别重发', retryable: false }
  }
  if (input.status === 409 || (input.reason !== undefined && BLOCKED_REASONS.has(input.reason))) {
    return { kind: 'blocked', label: '频次或护栏拦截', retryable: true }
  }
  return { kind: 'failed', label: '没有发出', retryable: true }
}

export function isRetryableKind(kind: ReleaseKind | null): boolean {
  return kind === 'rate_limited' || kind === 'blocked' || kind === 'failed'
}
