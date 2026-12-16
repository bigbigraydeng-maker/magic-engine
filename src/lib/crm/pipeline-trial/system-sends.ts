/**
 * What the system itself sent in the last days, per local day. For the trial page's "what the system did" block.
 *
 * Only real sends count: rows of the send ledger with outcome "sent" whose actor is a system actor (`system:…`).
 * A rehearsal run writes no such row, so a rehearsal never shows up as "sent". Read only.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export const SYSTEM_SENDS_DAYS = 7

export interface SystemSendDay {
  /** Local day, YYYY-MM-DD. */
  day: string
  sent: number
}

function localDay(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

/** Newest day first; days with nothing sent are left out. Pure. */
export function foldSystemSends(sentAt: readonly string[], timeZone: string): SystemSendDay[] {
  const by = new Map<string, number>()
  for (const iso of sentAt) {
    if (!Number.isFinite(Date.parse(iso))) continue
    const d = localDay(iso, timeZone)
    by.set(d, (by.get(d) ?? 0) + 1)
  }
  return [...by.entries()].map(([day, sent]) => ({ day, sent })).sort((a, b) => b.day.localeCompare(a.day))
}

export async function loadSystemSends(db: SupabaseClient, clientId: string, now: Date, timeZone: string): Promise<SystemSendDay[]> {
  const since = new Date(now.getTime() - SYSTEM_SENDS_DAYS * 86_400_000).toISOString()
  const { data, error } = await db
    .from('crm_email_send_receipts')
    .select('created_at')
    .eq('client_id', clientId)
    .eq('outcome', 'sent')
    .like('actor_email', 'system:%')
    .gte('created_at', since)
    .limit(2000)
  if (error) throw new Error(error.message)
  return foldSystemSends(((data ?? []) as Array<{ created_at: string }>).map((r) => r.created_at), timeZone)
}
