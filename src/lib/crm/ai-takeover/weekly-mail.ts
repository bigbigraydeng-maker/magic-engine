/**
 * The weekly mail limit as the catalogue send will judge it, for a whole list: the same count (evaluateFrequency) over
 * the same sources as the send. The reads that are the same for every guest (mailbox sent items, the list of bulk
 * campaigns) are made once per list, which is what makes it fast enough for a page. Read-only.
 * A guest who cannot be judged returns null: the list shows them as before and the send itself still refuses.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { effectiveFromSettings } from '@/lib/crm/email-templates/effective-config'
import { createFrequencySources } from '@/lib/crm/email-templates/frequency-sources-prod'
import { evaluateFrequency } from '@/lib/crm/email-templates/gates/frequency'
import { exemptIdLoaderFor } from '@/lib/crm/email-templates/send-gates'
import { createSendGateData } from '@/lib/crm/email-templates/send-gates-prod'
import { loadEmailSettings } from '@/lib/crm/email-templates/settings-store'
import { getCampaignRecipientStatus, listSentCampaigns } from '@/lib/mailchimp/client'
import { readAudienceId } from '@/lib/mailchimp/audience-config'
import { createMailNewStore, graphGetPage } from '@/lib/microsoft/mail-send-new-prod'
import type { WeeklyMail } from './pickup-list'

const isFailure = (r: unknown): boolean => typeof r === 'object' && r !== null && 'ok' in r && r.ok === false

/** Share one in-flight or finished read per key; a failed read is forgotten so the next guest tries again. */
export function once<A extends unknown[], R>(read: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const seen = new Map<string, Promise<R>>()
  return (...args) => {
    const key = JSON.stringify(args)
    const hit = seen.get(key)
    if (hit !== undefined) return hit
    const next = read(...args)
    seen.set(key, next)
    next.then(
      (r) => {
        if (isFailure(r)) seen.delete(key)
      },
      () => seen.delete(key),
    )
    return next
  }
}

export async function createWeeklyMailCheck(
  db: SupabaseClient,
  clientId: string,
  timeZone: string,
  now: Date = new Date(),
): Promise<(contactId: string) => Promise<WeeklyMail | null>> {
  const settings = await loadEmailSettings(db, clientId)
  if (settings.kind !== 'ok') return async () => null
  const config = effectiveFromSettings(settings.settings, settings.version)
  const cap = config.frequencyCap
  if (cap === null) return async () => null
  const store = createMailNewStore()
  const base = { clientId, listActiveMailboxes: once(store.listActiveMailboxes), graphGetPage: once(graphGetPage) }
  const data = createSendGateData(db, base)
  const sources = createFrequencySources({
    db,
    ...base,
    mailchimp: {
      apiKey: () => process.env.MAILCHIMP_API_KEY,
      readAudience: once(readAudienceId),
      listSentCampaigns: once(listSentCampaigns),
      getCampaignRecipientStatus,
    },
  })
  return async (contactId) => {
    try {
      const view = await data.loadContactView(clientId, contactId, config.callPromptHours, now)
      if (view === null) return null
      const verdict = await evaluateFrequency({
        cap, now, contactId, addresses: view.addresses, sources, loadExemptIds: exemptIdLoaderFor(config, data, clientId, contactId),
      })
      if (verdict.ok) return { count: verdict.count, max: cap.max, blockedUntil: null }
      if (verdict.reason !== 'frequency_cap') return null
      const until = new Intl.DateTimeFormat('zh-CN', { timeZone, month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      return { count: verdict.count, max: cap.max, blockedUntil: until.format(new Date(verdict.nextAllowedAt)) }
    } catch (err) {
      console.error('[crm/ai-pickup] 每周封数读不到:', err instanceof Error ? err.message : err)
      return null
    }
  }
}
