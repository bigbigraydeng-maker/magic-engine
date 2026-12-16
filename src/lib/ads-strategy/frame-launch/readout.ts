/**
 * Data agent: T+1 / T+3 / T+7 after a frame auto-launch, read spend and results for the ad set,
 * counting results by the ad set's OWN result type (lead vs conversation started), never the
 * client's main result. Read-only on Meta; writes one readout receipt per checkpoint.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { resolveCoreMetric, type CoreMetric } from '../rules/core-metric'
import type { MetaAdsetDailyRow } from '@/lib/meta/adset-insights'
import { insertReceipt, READOUT_ACTION } from './receipts'

export const READOUT_SCHEMA = 'ads.frame_launch_readout.v1' as const
export const READOUT_DAYS = [1, 3, 7] as const
export type ReadoutDay = (typeof READOUT_DAYS)[number]

export interface ReadoutDeps {
  token: (clientId: string) => Promise<string | null>
  adSet: (adSetId: string, token: string) => Promise<{ destination_type?: unknown; optimization_goal?: unknown } | null>
  insights: (adAccountId: string, token: string, since: string, until: string) => Promise<{ rows: MetaAdsetDailyRow[]; complete: boolean }>
}

export interface Readout {
  schema: typeof READOUT_SCHEMA
  draftActionId: string
  adSetId: string
  day: ReadoutDay
  since: string
  until: string
  resultType: CoreMetric | null
  spend: number | null
  results: number | null
  costPerResult: number | null
  complete: boolean
  note: string
  readAt: string
}

/** Pure: sum one ad set's rows and count its own result type. */
export function summarise(rows: readonly MetaAdsetDailyRow[], adSetId: string, resultType: CoreMetric | null) {
  const mine = rows.filter((r) => r.adset_id === adSetId)
  const spend = Math.round(mine.reduce((s, r) => s + (Number.isFinite(r.spend) ? r.spend : 0), 0) * 100) / 100
  if (resultType === null) return { spend, results: null, costPerResult: null }
  const results = mine.reduce((s, r) => s + (resultType === 'lead' ? r.leads : r.messaging_conversations), 0)
  const costPerResult = results > 0 ? Math.round((spend / results) * 100) / 100 : null
  return { spend, results, costPerResult }
}

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10)
}

interface LiveDraft {
  adSetId: string
  adAccountId: string
}

async function loadLive(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<LiveDraft | null> {
  const { data } = await sb.from('flywheel_actions').select('payload').eq('id', draftActionId).eq('client_id', clientId).maybeSingle()
  const p = (data as { payload?: Record<string, unknown> } | null)?.payload
  const adSetId = typeof p?.adSetId === 'string' ? p.adSetId : ''
  const acct = typeof p?.adAccountId === 'string' ? p.adAccountId : ''
  if (!adSetId || !acct) return null
  return { adSetId, adAccountId: acct.startsWith('act_') ? acct : `act_${acct}` }
}

export async function readOnce(args: {
  sb: SupabaseClient
  clientId: string
  draftActionId: string
  launchedAt: Date
  day: ReadoutDay
  now: Date
  deps: ReadoutDeps
}): Promise<{ receiptId: string | null; readout: Readout | null; reason?: string }> {
  const live = await loadLive(args.sb, args.clientId, args.draftActionId)
  if (!live) return { receiptId: null, readout: null, reason: '读不到这条广告的广告组和账户。' }
  const since = ymd(args.launchedAt)
  const until = ymd(args.now)
  const base = { schema: READOUT_SCHEMA, draftActionId: args.draftActionId, adSetId: live.adSetId, day: args.day, since, until, readAt: args.now.toISOString() }
  const token = await args.deps.token(args.clientId)
  let readout: Readout
  if (!token) {
    readout = { ...base, resultType: null, spend: null, results: null, costPerResult: null, complete: false, note: '拿不到广告授权，没读到数。' }
  } else {
    const adSet = await args.deps.adSet(live.adSetId, token).catch(() => null)
    const resultType = adSet
      ? resolveCoreMetric({
        destinationType: typeof adSet.destination_type === 'string' ? adSet.destination_type : null,
        optimizationGoal: typeof adSet.optimization_goal === 'string' ? adSet.optimization_goal : null,
        clientPrimary: null,
      })
      : null
    const walk = await args.deps.insights(live.adAccountId, token, since, until).catch(() => null)
    if (!walk) {
      // A failed read is "not measured", never a zero spend.
      readout = { ...base, resultType, spend: null, results: null, costPerResult: null, complete: false, note: '广告数据接口没读成，没测到数。' }
    } else {
      const sum = summarise(walk.rows, live.adSetId, resultType)
      const note = resultType === null ? '这个广告组的结果种类不是留资或开聊，只记花费。' : walk.complete ? '读全了。' : '只读到一部分，数可能偏小。'
      readout = { ...base, resultType, ...sum, complete: walk.complete, note }
    }
  }
  const receiptId = await insertReceipt(args.sb, args.clientId, READOUT_ACTION, readout)
  return { receiptId, readout }
}
