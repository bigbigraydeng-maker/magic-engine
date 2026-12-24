/**
 * The single confirmation gate. A batch enters the send queue only when one allowed person
 * confirms exactly what was previewed, once, in time, with every hard check green.
 * Same rules as a confirmation card: an agent identity can never press it, a changed content
 * fingerprint is stale, an unreadable check is not a pass, extra request fields are refused.
 * Pure: the caller reads the facts and passes them in.
 */

import { confirmBlockReason, type HardCheck } from '@/lib/confirmation-card/facts'
import { MAX_BATCH_LIMIT, batchFingerprint, isConfirmWindowOver } from './batch'
import { bodySha256, unsafeLetterReason } from './template'
import type { BatchRecord, SendRecord } from './types'

export interface GateActor {
  email: string | null
  /** Internal staff with no client restriction. */
  globalAdmin: boolean
  /** The request declared itself an agent (x-me-actor: agent). */
  agentMarked: boolean
}

export type GateReason =
  | 'agent_cannot_confirm' | 'forbidden' | 'confirmer_not_configured' | 'invalid_input' | 'not_found'
  | 'not_waiting' | 'expired' | 'stale' | 'count_mismatch' | 'over_limit' | 'empty' | 'hard_check'

export type GateResult =
  | { ok: true; confirmedBy: string }
  | { ok: false; status: number; reason: GateReason; error: string }

const BODY_KEYS = ['resolution', 'fingerprint', 'confirmCount']
const FINGERPRINT_RE = /^[a-f0-9]{64}$/

function refuse(status: number, reason: GateReason, error: string): GateResult {
  return { ok: false, status, reason, error }
}

/** Comma-separated mailboxes allowed to confirm. Empty or unset means nobody can. */
export function parseConfirmerAllowlist(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@'))
}

/** Who may confirm. Checked before anything is read, and again inside the gate. */
export function checkActor(actor: GateActor, allowlist: readonly string[]): GateResult | null {
  if (actor.agentMarked) return refuse(403, 'agent_cannot_confirm', '代理人不能点确认，只有负责人本人能点。')
  const email = actor.email?.trim().toLowerCase() ?? ''
  if (!actor.globalAdmin || email === '') return refuse(403, 'forbidden', '只有负责人本人能确认放行。')
  if (allowlist.length === 0) return refuse(403, 'confirmer_not_configured', '还没有设置谁能确认放行，所以现在谁都不能放行。')
  if (!allowlist.includes(email)) return refuse(403, 'forbidden', '只有负责人本人能确认放行。')
  return null
}

function readBody(body: unknown): { fingerprint: string; confirmCount: number } | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const row = body as Record<string, unknown>
  if (Object.keys(row).some((k) => !BODY_KEYS.includes(k))) return null
  if (row.resolution !== 'confirm') return null
  if (typeof row.fingerprint !== 'string' || !FINGERPRINT_RE.test(row.fingerprint)) return null
  if (typeof row.confirmCount !== 'number' || !Number.isInteger(row.confirmCount)) return null
  return { fingerprint: row.fingerprint, confirmCount: row.confirmCount }
}

/** Recompute the fingerprint from what is stored now; tampered rows no longer match the batch. */
export function storedFingerprint(batch: BatchRecord, items: readonly SendRecord[]): string {
  return batchFingerprint({
    templateVersion: batch.templateVersion,
    batchLimit: batch.batchLimit,
    minIntervalSeconds: batch.minIntervalSeconds,
    items: [...items].sort((a, b) => a.rowIndex - b.rowIndex).map((i) => ({ email: i.email, bodySha256: i.bodySha256 })),
  })
}

/** One check over the stored letters themselves. Added to the checks the caller read from the database. */
export function letterCheck(items: readonly SendRecord[]): HardCheck {
  for (const item of items) {
    const unsafe = unsafeLetterReason({ subject: item.subject, body: item.body })
    if (unsafe) return { label: '信件内容', state: 'red', reason: `第 ${item.rowIndex + 1} 行：${unsafe}` }
    if (bodySha256(item.subject, item.body) !== item.bodySha256) {
      return { label: '信件内容', state: 'red', reason: `第 ${item.rowIndex + 1} 行的信和预览时不一样了。` }
    }
  }
  return { label: '信件内容', state: 'green', reason: '' }
}

export function evaluateConfirm(input: {
  actor: GateActor
  allowlist: readonly string[]
  body: unknown
  batch: BatchRecord | null
  items: readonly SendRecord[]
  hardChecks: readonly HardCheck[]
  now: Date
}): GateResult {
  const denied = checkActor(input.actor, input.allowlist)
  if (denied) return denied
  const body = readBody(input.body)
  if (!body) return refuse(400, 'invalid_input', '请求内容对不上，没有放行。')
  const batch = input.batch
  if (!batch) return refuse(404, 'not_found', '找不到这一批。')
  if (batch.status !== 'draft') return refuse(409, 'not_waiting', '这一批已经有结果了，不能再确认。')
  if (isConfirmWindowOver(batch.createdAt, input.now)) return refuse(409, 'expired', '预览已经超过 30 分钟，请重新预览后再确认。')
  const waiting = input.items.filter((i) => i.status === 'previewed')
  if (waiting.length === 0 || waiting.length !== input.items.length) return refuse(409, 'empty', '这一批没有可以放行的信。')
  if (body.fingerprint !== batch.fingerprint || storedFingerprint(batch, input.items) !== batch.fingerprint) {
    return refuse(409, 'stale', '你看到的名单和现在的不一样了，请重新预览后再确认。')
  }
  if (waiting.length > batch.batchLimit || waiting.length > MAX_BATCH_LIMIT) {
    return refuse(409, 'over_limit', `这一批超过了 ${Math.min(batch.batchLimit, MAX_BATCH_LIMIT)} 封的上限。`)
  }
  if (body.confirmCount !== waiting.length) return refuse(409, 'count_mismatch', '确认的封数和这一批的封数对不上，没有放行。')
  const block = confirmBlockReason([...input.hardChecks, letterCheck(input.items)])
  if (block) return refuse(409, 'hard_check', block)
  return { ok: true, confirmedBy: (input.actor.email as string).trim().toLowerCase() }
}
