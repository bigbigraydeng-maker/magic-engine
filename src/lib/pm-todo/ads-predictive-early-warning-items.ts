import type { SupabaseClient } from '@supabase/supabase-js'
import { APP_BASE } from './binding-request-items'
import type { ManualItem } from './manual-item-types'
import { dayMessages, loadEarlyWarningState } from '@/lib/ads-strategy/monitoring/predictive-early-warning/state'
import { accountDayKey } from '@/lib/ads-strategy/intraday-spend/sample'

export type AdsPredictiveEarlyWarningItemKind = 'ads_predictive_early_warning_alert'

const NZ_TZ = 'Pacific/Auckland'

export async function pushAdsPredictiveEarlyWarningItems(
  supabase: SupabaseClient,
  bucket: ManualItem[],
  now: Date,
  nameOf: (clientId: string) => string,
): Promise<void> {
  const day = accountDayKey(NZ_TZ, now)
  if (!day) return
  const state = await loadEarlyWarningState(supabase).catch(() => null)
  if (!state) return
  for (const [clientId, days] of Object.entries(state)) {
    for (const message of dayMessages(days[day])) {
      bucket.push({
        kind: 'ads_predictive_early_warning_alert',
        client_id: clientId,
        client_name: nameOf(clientId),
        what: `「${nameOf(clientId)}」广告预警：${message}`,
        how: '打开广告健康页看花费与成效；系统不会自动改预算或暂停。',
        href: `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/ads-health`,
      })
    }
  }
}
