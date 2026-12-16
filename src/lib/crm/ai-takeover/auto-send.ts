/**
 * The unattended catalogue send: the "交给 AI 跟进" list, sent by the system instead of a person ticking rows.
 * PM 2026-12-08: guests staff rang and never reached, guests nobody rang, and guests whose staff note asks for the
 * catalogue — all three get it automatically ("自动发"), no click.
 *
 * Nothing new decides who gets mail: the list (pickup-list.ts) and its rules are the same ones the page shows, and
 * every send goes through the same per-guest action as the page's button (actions.ts → sendCatalogueEmail →
 * sendTemplateEmail), so every gate runs again at send time: weekly cap, catalogue once, do-not-contact, booked
 * (other records with the same name / address included), mailbox, quota, template checks.
 *
 * Per client, in list order, one guest at a time:
 *   · only rows the list marked ready, with an address, in a rule the client switched on;
 *   · the request id is derived from client + guest + rule + enquiry, so a rerun, a retry or an overlapping run
 *     replays the same request and the send layer answers "duplicate" instead of mailing twice;
 *   · a refusal that is about the mailbox or the settings (not this guest) stops the client's batch: the next guest
 *     would be refused the same way, and a broken mailbox must not be hammered every hour;
 *   · an outcome the send cannot confirm stops the batch too (look before sending more).
 * Only guests who joined their group after the switch-on time (`since`) are listed at all; no `since`, nothing goes.
 * dry_run decides and records, and sends nothing.
 */

import { createHash } from 'node:crypto'
import type { CatalogueActionResult } from './actions'
import type { AutoCatalogueConfig, AutoRule } from './auto-send-config'
import type { PickupListRow } from './pickup-list'

/** The sender recorded on every unattended send. Machine identity: no `@`, so it is never counted as a person
 *  (human-actor.ts); the send receipt accepts the `system:` form (receipt-store.ts). */
export const AUTO_CATALOGUE_ACTOR = 'system:auto-catalogue'

/** Refusals about the mailbox or the settings, not the guest: stop this client's batch for this run.
 *  `guest_name_missing` is deliberately absent: it is about one guest, who is skipped and stays with staff. */
const STOP_REASONS: ReadonlySet<string> = new Set([
  'settings_unavailable', 'catalogue_not_configured', 'catalogue_expired', 'catalogue_template_invalid',
  'catalogue_render_failed', 'catalogue_history_unreadable', 'disabled', 'config_unreadable', 'no_mailbox',
  'mailbox_mismatch', 'reconcile_pending', 'quota', 'audit_failed', 'graph_failed', 'internal_error', 'unreadable',
])

export type AutoOutcome = 'would' | 'sent' | 'duplicate' | 'refused' | 'unknown' | 'half' | 'not_tried'

export interface AutoGuestReceipt {
  contactId: string
  rule: AutoRule
  leadAt: string
  requestId: string
  outcome: AutoOutcome
  /** The send's refusal reason (refused / unknown / half). */
  reason: string | null
}

export interface AutoClientReceipt {
  clientId: string
  mode: AutoCatalogueConfig['mode']
  /** Rows on today's list, by status, before anything was sent. */
  listed: Record<string, number>
  chosen: number
  guests: AutoGuestReceipt[]
  /** Why the batch stopped early, if it did. */
  stoppedBy: string | null
  error: string | null
}

export interface AutoSendDeps {
  loadConfig(clientId: string): Promise<AutoCatalogueConfig>
  loadList(clientId: string, cfg: AutoCatalogueConfig): Promise<PickupListRow[]>
  send(args: { clientId: string; row: PickupListRow; requestId: string }): Promise<CatalogueActionResult>
}

/** The rows the system sends now: ready, with an address, in a rule this client switched on. Pure. */
export function chooseAutoSends(rows: readonly PickupListRow[], rules: ReadonlySet<AutoRule>): PickupListRow[] {
  return rows.filter((r) => r.status === 'ready' && r.recipient !== null && r.recipient !== '' && rules.has(r.rule))
}

/** A stable UUID per client + guest + rule + enquiry: the idempotency key of the send. Pure. */
export function autoRequestId(clientId: string, contactId: string, rule: AutoRule, leadAt: string): string {
  const h = createHash('sha256').update(`auto-catalogue:${clientId}:${contactId}:${rule}:${leadAt}`).digest('hex')
  const variant = ((Number.parseInt(h[16], 16) & 0x3) | 0x8).toString(16)
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`
}

function countBy(rows: readonly PickupListRow[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1
  return out
}

function outcomeOf(result: CatalogueActionResult): { outcome: AutoOutcome; reason: string | null } {
  const b = result.body
  if (b.ok) return { outcome: b.duplicate ? 'duplicate' : 'sent', reason: null }
  if (b.sent === true) return { outcome: 'half', reason: b.reason }
  if (b.sent === 'unknown') return { outcome: 'unknown', reason: b.reason }
  return { outcome: 'refused', reason: b.reason }
}

function stopsBatch(outcome: AutoOutcome, reason: string | null): boolean {
  return outcome === 'unknown' || (outcome === 'refused' && reason !== null && STOP_REASONS.has(reason))
}

/** What one client sends this run: the receipt so far (mode, list counts) and the rows to send, in order. */
export interface AutoPlan {
  receipt: AutoClientReceipt
  /** Empty when nothing is sent (off, dry run, since not set, error). In a dry run the receipt already lists "would". */
  toSend: PickupListRow[]
}

/** Read the switch and the list, and decide who goes. No send. Kept separate so each send can be its own short step. */
export async function planAutoCatalogue(clientId: string, deps: AutoSendDeps): Promise<AutoPlan> {
  const receipt: AutoClientReceipt = { clientId, mode: 'off', listed: {}, chosen: 0, guests: [], stoppedBy: null, error: null }
  try {
    const cfg = await deps.loadConfig(clientId)
    receipt.mode = cfg.mode
    if (cfg.mode === 'off' || cfg.rules.size === 0 || cfg.dailyMax === 0) return { receipt, toSend: [] }
    if (cfg.since === null) {
      receipt.stoppedBy = 'since_not_set'
      return { receipt, toSend: [] }
    }
    const rows = await deps.loadList(clientId, cfg)
    receipt.listed = countBy(rows)
    const chosen = chooseAutoSends(rows, cfg.rules)
    receipt.chosen = chosen.length
    if (cfg.mode === 'dry_run') {
      for (const row of chosen) receipt.guests.push({ ...guestBase(clientId, row), outcome: 'would', reason: null })
      return { receipt, toSend: [] }
    }
    return { receipt, toSend: chosen }
  } catch (err) {
    receipt.error = err instanceof Error ? err.message.slice(0, 300) : 'UNKNOWN_ERROR'
    return { receipt, toSend: [] }
  }
}

function guestBase(clientId: string, row: PickupListRow): Omit<AutoGuestReceipt, 'outcome' | 'reason'> {
  return { contactId: row.contactId, rule: row.rule, leadAt: row.leadAt, requestId: autoRequestId(clientId, row.contactId, row.rule, row.leadAt) }
}

/** Send one guest's catalogue (live). A half send is replayed once with the same request id. Never throws. */
export async function sendOneAuto(clientId: string, row: PickupListRow, deps: Pick<AutoSendDeps, 'send'>): Promise<AutoGuestReceipt> {
  const base = guestBase(clientId, row)
  let result: { outcome: AutoOutcome; reason: string | null }
  try {
    result = outcomeOf(await deps.send({ clientId, row, requestId: base.requestId }))
  } catch {
    // Thrown after the send may have started: never "not sent".
    result = { outcome: 'unknown', reason: 'internal_error' }
  }
  // Sent, but the "AI 跟进中" mark did not take: replay the same request once. The action lets a replay through,
  // the send layer answers "duplicate" (no second mail), and the mark is written. Nobody clicks "again" here.
  if (result.outcome === 'half') {
    try {
      const again = outcomeOf(await deps.send({ clientId, row, requestId: base.requestId }))
      if (again.outcome === 'duplicate' || again.outcome === 'sent') result = { outcome: 'sent', reason: null }
    } catch {
      // keep 'half'
    }
  }
  return { ...base, ...result }
}

/** Whether this guest's result stops the rest of the batch (outcome unknown, or a mailbox / setup refusal). */
export function stopReason(g: AutoGuestReceipt): string | null {
  return stopsBatch(g.outcome, g.reason) ? g.reason ?? g.outcome : null
}

/** The rows the batch never reached, recorded as not tried. */
export function notTried(clientId: string, rows: readonly PickupListRow[]): AutoGuestReceipt[] {
  return rows.map((row) => ({ ...guestBase(clientId, row), outcome: 'not_tried' as const, reason: null }))
}

/** Plan and send for one client in one go (used by tests and scripts; the scheduled run uses one step per send). */
export async function runAutoCatalogueForClient(clientId: string, deps: AutoSendDeps): Promise<AutoClientReceipt> {
  const { receipt, toSend } = await planAutoCatalogue(clientId, deps)
  for (let i = 0; i < toSend.length; i++) {
    const g = await sendOneAuto(clientId, toSend[i], deps)
    receipt.guests.push(g)
    const stop = stopReason(g)
    if (stop !== null) {
      receipt.stoppedBy = stop
      receipt.guests.push(...notTried(clientId, toSend.slice(i + 1)))
      break
    }
  }
  return receipt
}
