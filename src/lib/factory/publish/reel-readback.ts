/**
 * Pure rules for reading a Facebook Reel back: right after upload, and when an interrupted publish is recovered.
 * No network, no database, no work-order shapes: callers fetch Graph and pass the parsed JSON in, so the same rules
 * can move to another runtime unchanged. Nothing here is client-specific.
 *
 * Why (2026-12-07/08): reads of fresh drafts came back HTTP 400 and only the status number was kept, so an
 * authorization problem could not be told apart from a Meta outage. And the recovery step looked for drafts in the
 * page's Reel list, which Meta fills with published Reels only, so every interrupted draft was declared "not found".
 *
 * Rules:
 * - A Meta error is kept as code / subcode / type / Meta's own message, with anything key-like removed.
 * - The state is read only from the video's own `published` field: true = PUBLISHED, false = DRAFT, else unknown.
 * - Recovery confirms the anchored video only when it belongs to this page (from.id) AND its description carries
 *   this order's zero-width tag. A failed read is "lookup failed", never "it is not there".
 * - No outcome ever asks for a second upload: the choices are settle, look again later, or hand to a person.
 */

export interface MetaGraphError {
  /** HTTP status of the Graph response; 0 = no response at all. */
  http: number
  code: number | null
  subcode: number | null
  type: string | null
  /** Meta's own words (or the local failure), with anything key-like removed. */
  message: string
}

export type ReelState = 'DRAFT' | 'PUBLISHED'

const MESSAGE_MAX = 160

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function intOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) ? v : null
}

/** Remove anything that could be a key: access_token values, Meta tokens (EA…), long secret-like runs, URLs. */
export function redactSecrets(text: string): string {
  return text
    .replace(/access_token[=:"'\s]*[^\s"',}&]+/gi, 'access_token=[hidden]')
    .replace(/https?:\/\/[^\s"'<>]+/g, '[link]')
    .replace(/\bEA[A-Za-z0-9]{20,}/g, '[hidden]')
    .replace(/[A-Za-z0-9_-]{40,}/g, '[hidden]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MESSAGE_MAX)
}

/** Read Graph's `{ error: { code, error_subcode, type, message } }` body into a key-free record. */
export function metaErrorFrom(http: number, body: unknown): MetaGraphError {
  const err = rec(rec(body)['error'])
  const message = typeof err['message'] === 'string' && err['message'].trim() ? err['message'] : 'Meta gave no message'
  return {
    http,
    code: intOrNull(err['code']),
    subcode: intOrNull(err['error_subcode']),
    type: typeof err['type'] === 'string' ? err['type'] : null,
    message: redactSecrets(message),
  }
}

/** A failure before Meta answered (network, or the page key could not be fetched). */
export function localMetaError(prefix: string, e: unknown): MetaGraphError {
  const raw = e instanceof Error ? e.message : String(e)
  return { http: 0, code: null, subcode: null, type: null, message: redactSecrets(`${prefix}: ${raw}`) }
}

/** One line for the dashboard: code and subcode first so they survive any later truncation. */
export function describeMetaError(e: MetaGraphError): string {
  if (e.http === 0 && e.code === null) return e.message
  return `Meta code ${e.code ?? '-'} / subcode ${e.subcode ?? '-'} (HTTP ${e.http}${e.type ? ` ${e.type}` : ''}): ${e.message}`
}

/** The video's own `published` field is the only state Meta confirms. */
export function reelStateFrom(fields: Record<string, unknown>): ReelState | null {
  if (fields['published'] === true) return 'PUBLISHED'
  if (fields['published'] === false) return 'DRAFT'
  return null
}

export type FinishReadback =
  | { kind: 'confirmed'; state: ReelState; permalink?: string }
  | { kind: 'unconfirmed'; reason: string }

/**
 * Judge the read-back after finish. A draft request accepts DRAFT or PUBLISHED (a draft may come back already live);
 * a live request accepts only PUBLISHED. `fields` = the last successful read, `lastError` = the last failed one.
 */
export function judgeFinishReadback(
  fields: Record<string, unknown> | null,
  draft: boolean,
  lastError: MetaGraphError | null,
  attempts: number,
): FinishReadback {
  if (!fields) {
    const why = lastError ? describeMetaError(lastError) : 'no read-back'
    return { kind: 'unconfirmed', reason: `FB 未确认 Reel 状态,回读 ${attempts} 次都失败: ${why}` }
  }
  const state = reelStateFrom(fields)
  if (!state || (!draft && state !== 'PUBLISHED')) {
    const published = fields['published'] ?? null
    const tail = lastError ? `; 最后一次出错 ${describeMetaError(lastError)}` : ''
    return { kind: 'unconfirmed', reason: `FB 未确认 Reel ${draft ? '状态' : '已公开'}: published=${JSON.stringify(published)}${tail}` }
  }
  const permalink = typeof fields['permalink_url'] === 'string' ? fields['permalink_url'] : undefined
  return { kind: 'confirmed', state, permalink }
}

export type StartedVideoVerdict =
  | { kind: 'confirmed'; state: ReelState; permalink?: string; updatedTime?: string }
  | { kind: 'mismatch'; reason: string }
  | { kind: 'unconfirmed'; reason: string }

/**
 * Judge a direct read of the video an interrupted publish already started (by its own id, never a list).
 * Belongs to this page and carries this order's tag → confirmed with Meta's state; positively someone else's or
 * untagged → mismatch; fields missing → unconfirmed (look again later).
 */
export function judgeStartedVideo(input: {
  videoId: string
  fields: Record<string, unknown>
  pageId: string
  tag: string
}): StartedVideoVerdict {
  const { videoId, fields, pageId, tag } = input
  const fromId = rec(fields['from'])['id']
  if (typeof fromId !== 'string' || !fromId) {
    return { kind: 'unconfirmed', reason: `Meta 没返回视频 ${videoId} 属于哪个主页,核对不了` }
  }
  if (fromId !== pageId) return { kind: 'mismatch', reason: `视频 ${videoId} 属于主页 ${fromId},不是本页 ${pageId}` }
  const description = fields['description']
  if (typeof description !== 'string') {
    return { kind: 'unconfirmed', reason: `Meta 没返回视频 ${videoId} 的描述,核对不了零宽标记` }
  }
  if (!description.includes(tag)) return { kind: 'mismatch', reason: `视频 ${videoId} 的描述里没有本工单的零宽标记` }
  const state = reelStateFrom(fields)
  if (!state) return { kind: 'unconfirmed', reason: `Meta 没返回视频 ${videoId} 的 published,判不了草稿还是公开` }
  const permalink = typeof fields['permalink_url'] === 'string' ? fields['permalink_url'] : undefined
  const updatedTime = typeof fields['updated_time'] === 'string' ? fields['updated_time'] : undefined
  return { kind: 'confirmed', state, permalink, updatedTime }
}

export type RecoveryCheckKind = 'confirmed' | 'mismatch' | 'unconfirmed' | 'lookup_failed'

export type RecoveryDecision =
  | { kind: 'settle' }
  /** Look the same video up again later. Never an upload. */
  | { kind: 'look_again'; reason: string }
  /** Stop and let a person check the page. Never an upload. */
  | { kind: 'hand_to_person'; reason: string }

export const RECOVERY_PREFIX = '中断恢复:'

/**
 * What the worker does with a recovery check. `attemptsSoFar` counts earlier tries of this order; once the next
 * failure would use the last try, "look again" becomes "hand to a person" so the stored reason says so.
 */
export function decideRecovery(
  check: { kind: RecoveryCheckKind; reason?: string },
  attemptsSoFar: number,
  maxAttempts: number,
): RecoveryDecision {
  if (check.kind === 'confirmed') return { kind: 'settle' }
  const why = check.reason?.trim() || '没有原因'
  if (check.kind === 'mismatch') {
    return { kind: 'hand_to_person', reason: `${RECOVERY_PREFIX}${why},不重传,请人工核对 Facebook 主页` }
  }
  const what = check.kind === 'lookup_failed' ? `按视频号查询出错 ${why}` : why
  if (attemptsSoFar + 1 >= maxAttempts) {
    return { kind: 'hand_to_person', reason: `${RECOVERY_PREFIX}查了 ${maxAttempts} 次仍未确认,不重传,请人工核对。${what}` }
  }
  return { kind: 'look_again', reason: `${RECOVERY_PREFIX}未确认,不重传,稍后再查。${what}` }
}
