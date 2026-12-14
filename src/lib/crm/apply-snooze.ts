/**
 * The one write path for "snooze this contact" (manual button AND automated reply-recontact).
 *
 * Extracted verbatim from `/api/clients/[id]/crm/contacts/[cid]/snooze/route.ts`.
 * ORDER MATTERS and is part of the contract (Codex review 2026-08-15, see the route history):
 *   1. read the contact (IDOR: must belong to clientId)
 *   2. write the touchpoint with action 'snooze' / 'unsnooze' FIRST
 *   3. only then update contacts.snooze_until
 * A failure in step 2 leaves both untouched; a failure in step 3 leaves an orphan note but the
 * person stays on the list. Never reorder.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { recordManualTouchpoint } from '@/lib/crm/touchpoints'

export interface SnoozeContactRow {
  id: string
  last_seen_at: string | null
  snooze_until: string | null
  do_not_contact: boolean | null
  stage: string | null
}

export interface ApplySnoozeInput {
  clientId: string
  contactId: string
  /** ISO time to snooze until; null = cancel the snooze. */
  until: string | null
  /** Idempotency key (touchpoint source_ref). */
  clientRef: string
  loggedByEmail: string | null
  /** Overrides the default staff-facing note text. */
  note?: string
  /** Overrides the default one-line summary. */
  summary?: string
  /** Extra touchpoint metadata (e.g. `automated: true` and a receipt). */
  extraMetadata?: Record<string, unknown>
  /**
   * Re-check against the freshly read contact row, right before anything is written.
   * Return a reason string to abort (nothing is written), or null to continue.
   */
  guard?: (existing: SnoozeContactRow) => string | null
}

export type ApplySnoozeResult =
  | { ok: true; snoozeUntil: string | null }
  | { ok: false; status: 404 | 409 | 500; error: string }

/** zh-CN calendar date in the NZ zone, e.g. 2027/2/1. Same format the manual route always used. */
export function formatSnoozeDate(iso: string): string {
  return new Date(iso).toLocaleDateString('zh-CN', { timeZone: 'Pacific/Auckland' })
}

export async function applySnooze(input: ApplySnoozeInput): Promise<ApplySnoozeResult> {
  const { clientId, contactId, until } = input

  // client_id must be part of the query, otherwise another cid edits another client's contact.
  const { data: existing, error: findErr } = await supabaseAdmin
    .from('contacts')
    .select('id, last_seen_at, snooze_until, do_not_contact, stage')
    .eq('id', contactId)
    .eq('client_id', clientId)
    .maybeSingle()

  if (findErr) {
    console.error('[crm/snooze] 查联系人失败:', findErr.message)
    return { ok: false, status: 500, error: '操作失败' }
  }
  if (!existing) return { ok: false, status: 404, error: '联系人不存在' }
  const row = existing as SnoozeContactRow

  const blocked = input.guard?.(row) ?? null
  if (blocked) return { ok: false, status: 409, error: blocked }

  const when = until ? formatSnoozeDate(until) : null

  try {
    await recordManualTouchpoint({
      clientId,
      contactId,
      direction: 'outbound',
      note: input.note ?? (when ? `先放一放，${when} 再联系` : '取消推迟，放回今天的名单'),
      occurredAt: new Date().toISOString(),
      clientRef: input.clientRef,
      loggedByEmail: input.loggedByEmail,
      currentLastSeenAt: row.last_seen_at ?? null,
      // 推迟 → 冻结副本靠它认出「今天推的」，没有它人会凭空消失。
      // 取消推迟 → 只标「这一笔不是联系」，绝不能用 'snooze'。
      action: until ? 'snooze' : 'unsnooze',
      extraMetadata: input.extraMetadata,
      // System-generated text: skip the AI note parser (slow, costs money, nothing to parse).
      parsed: {
        summary: input.summary ?? (when ? `推迟到 ${when}` : '取消推迟'),
        // A snooze is not a call outcome; 'unknown' keeps segmentation clean.
        outcome: 'unknown',
        do_not_contact: false,
        travel_window: null,
        tour_interest: null,
        competitor: null,
        callback_at: null,
      },
    })
  } catch (err) {
    console.error('[crm/snooze] 写留痕失败，推迟未生效:', err)
    return { ok: false, status: 500, error: '操作失败' }
  }

  const { error: updateErr } = await supabaseAdmin
    .from('contacts')
    .update({ snooze_until: until, updated_at: new Date().toISOString() })
    .eq('id', contactId)
    .eq('client_id', clientId)

  if (updateErr) {
    console.error('[crm/snooze] 更新失败:', updateErr.message)
    return { ok: false, status: 500, error: '操作失败' }
  }

  return { ok: true, snoozeUntil: until }
}
