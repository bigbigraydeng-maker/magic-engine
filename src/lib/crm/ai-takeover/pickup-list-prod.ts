/**
 * The real data behind the "交给 AI 跟进" list (pickup-list.ts): the page's GET route and the unattended send
 * (auto-send.ts) build it the same way, so both see the same guests in the same order with the same mail checks.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { supabaseAdmin } from '@/lib/supabase'
import { previewCompose } from '@/lib/microsoft/mail-send-new'
import { createMailNewDeps } from '@/lib/microsoft/mail-send-new-prod'
import { guestsWithCatalogue } from '@/lib/crm/catalogue-line/prod'
import { CATALOGUE_ONCE_DAYS } from '@/lib/crm/catalogue-line/send-catalogue'
import type { PickupConfig } from './pickup'
import { autoCatalogueConfig, type AutoCatalogueConfig } from './auto-send-config'
import { loadPickupList, type PickupListRow } from './pickup-list'
import { cataloguesSentToday } from './sent-today'
import { loadCatalogue, type CatalogueInfo } from './view'
import { createWeeklyMailCheck } from './weekly-mail'

export async function loadGuestNames(ids: string[], db: SupabaseClient = supabaseAdmin): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from('contacts').select('id, display_name').in('id', ids.slice(i, i + 100))
    if (error) throw new Error(`contacts: ${error.message}`)
    for (const r of (data ?? []) as Array<{ id: string; display_name: string | null }>) out.set(r.id, r.display_name ?? '')
  }
  return out
}

export interface ProdListOptions {
  clientId: string
  timeZone: string
  dailyMax: number
  catalogue: CatalogueInfo | null
  cfg?: PickupConfig
  sameDayAfterCall?: boolean
  triggeredSince?: string
  /** The page shows names; the unattended send does not need them. */
  withNames: boolean
  now?: Date
}

export async function loadPickupListProd(o: ProdListOptions): Promise<PickupListRow[]> {
  const mailDeps = createMailNewDeps(o.clientId)
  const weekly = await createWeeklyMailCheck(supabaseAdmin, o.clientId, o.timeZone)
  const catalogue = o.catalogue
  return loadPickupList(supabaseAdmin, o.clientId, {
    timeZone: o.timeZone,
    loadNames: o.withNames ? (ids) => loadGuestNames(ids) : async () => new Map<string, string>(),
    sentToday: (today) => cataloguesSentToday(supabaseAdmin, o.clientId, o.timeZone, today),
    hasCatalogue: async (ids) => catalogue === null ? new Set<string>() : guestsWithCatalogue(supabaseAdmin, {
      clientId: o.clientId, templateKey: catalogue.templateKey, contactIds: ids,
      sinceIso: new Date(Date.now() - CATALOGUE_ONCE_DAYS * 86_400_000).toISOString(),
    }),
    compose: (contactId) => previewCompose({ clientId: o.clientId, contactId }, mailDeps),
    weekly,
  }, {
    dailyMax: o.dailyMax,
    ...(o.now === undefined ? {} : { now: o.now }),
    ...(o.cfg === undefined ? {} : { cfg: o.cfg }),
    ...(o.sameDayAfterCall === undefined ? {} : { sameDayAfterCall: o.sameDayAfterCall }),
    ...(o.triggeredSince === undefined ? {} : { triggeredSince: o.triggeredSince }),
  })
}

export { loadCatalogue }

/** The client's unattended-send settings (clients.leads_config.auto_catalogue). Throws on a read error. */
export async function loadAutoCatalogueConfig(clientId: string, db: SupabaseClient = supabaseAdmin): Promise<AutoCatalogueConfig> {
  const { data, error } = await db.from('clients').select('leads_config').eq('id', clientId).maybeSingle()
  if (error) throw new Error(`clients: ${error.message}`)
  return autoCatalogueConfig((data as { leads_config: unknown } | null)?.leads_config ?? null)
}
