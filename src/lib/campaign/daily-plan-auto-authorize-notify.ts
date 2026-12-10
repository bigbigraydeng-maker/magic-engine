/**
 * Sends the standing-authorisation notices (daily-plan-auto-authorize-notice.ts) to the ME ops Telegram chats.
 * Best effort: a failure is reported in the run log, never thrown, and never stops the sweep.
 */
import { supabaseAdmin } from '@/lib/supabase'
import { deliverEarlyWarningTelegram } from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { OPS_CHAT_IDS_ENV, readOpsChatIds } from '@/lib/ads-line-selftest/line'
import { APP_BASE } from '@/lib/pm-todo/binding-request-items'
import { readAutoPublishSwitches } from './daily-plan-auto-publish-decide'
import { grantedNotice, hasNotice, stuckDigest, type NoticeWords } from './daily-plan-auto-authorize-notice'
import type { AutoAuthorizeSummary } from './daily-plan-auto-authorize'

/** Delivery status of each message; null = nothing to say this run. */
export interface AutoAuthorizeNotices {
  granted: string | null
  digest: string | null
}

export interface NotifyDeps {
  clientNames(clientIds: string[]): Promise<Map<string, string>>
  send(text: string): Promise<string>
  live: boolean
}

/** Builds and sends this run's messages. Reads client names only when there is something to send. */
export async function notifyAutoAuthorize(summary: AutoAuthorizeSummary, now: Date, deps: NotifyDeps): Promise<AutoAuthorizeNotices> {
  if (!hasNotice(summary, now)) return { granted: null, digest: null }
  const names = await deps.clientNames([...new Set(summary.records.map(rec => rec.client_id))]).catch(() => new Map<string, string>())
  const words: NoticeWords = {
    clientName: id => names.get(id) ?? '一个客户',
    postsHref: id => `${APP_BASE}/dashboard/clients/${encodeURIComponent(id)}/daily-plan?tab=post`,
    live: deps.live,
  }
  const sendSafely = async (text: string | null): Promise<string | null> => {
    if (text === null) return null
    try {
      return await deps.send(text)
    } catch {
      return 'send_failed'
    }
  }
  return { granted: await sendSafely(grantedNotice(summary, words)), digest: await sendSafely(stuckDigest(summary, words, now)) }
}

async function readClientNames(clientIds: string[]): Promise<Map<string, string>> {
  const { data, error } = await supabaseAdmin.from('clients').select('id, name').in('id', clientIds)
  if (error) throw error
  const names = new Map<string, string>()
  for (const row of (data ?? []) as Array<{ id: unknown; name: unknown }>) {
    if (typeof row.name === 'string' && row.name.trim() !== '') names.set(String(row.id), row.name.trim())
  }
  return names
}

/** Real dependencies: client names from the database, the ops chats from the environment. */
export function buildNotifyDeps(env: NodeJS.ProcessEnv = process.env): NotifyDeps {
  return {
    clientNames: readClientNames,
    send: text => deliverEarlyWarningTelegram(readOpsChatIds(env[OPS_CHAT_IDS_ENV]), text),
    live: readAutoPublishSwitches({ DAILY_PLAN_AUTO_PUBLISH_LIVE: env.DAILY_PLAN_AUTO_PUBLISH_LIVE }).live,
  }
}
