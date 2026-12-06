/**
 * 找人台账 · 名单细节补查（只读，连接层 fetchAudienceDetailsByIds）。
 *
 * 读两轮：先读「名单列表里的 + 广告组用到的」，再读第一轮相似人群的种子里还没读过的。
 * 🔴 只 GET。读不到不抛错：返回已读到的 + 一句人话说明，台账把读不到的格子写「读不到」。
 */

import { audienceBatchHopeless, fetchAudienceDetailsByIds, type GraphAudienceDetail } from '@/lib/meta/entity-settings'
import { LOOKALIKE_SUBTYPE } from './thresholds'
import type { AudienceDetailInput } from './types'

export function normalizeAccountId(id: string): string {
  return id.startsWith('act_') ? id : `act_${id}`
}

function unixToIso(sec: number | undefined): string | null {
  return typeof sec === 'number' && Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString() : null
}

function seedsOf(d: GraphAudienceDetail): string[] | null {
  if (d.subtype !== LOOKALIKE_SUBTYPE) return []
  const origin = d.lookalike_spec?.origin
  if (!Array.isArray(origin)) return null
  return origin
    .filter(o => o.type === 'custom_audience' && typeof o.id === 'string' && o.id.length > 0)
    .map(o => o.id as string)
}

export function toDetailInput(d: GraphAudienceDetail): AudienceDetailInput {
  return {
    id: d.id,
    name: d.name ?? null,
    subtype: d.subtype ?? null,
    adAccountId: d.account_id ? normalizeAccountId(d.account_id) : null,
    createdAt: unixToIso(d.time_created),
    retentionDays: typeof d.retention_days === 'number' ? d.retention_days : null,
    deliveryCode: typeof d.delivery_status?.code === 'number' ? d.delivery_status.code : null,
    deliveryDescription: d.delivery_status?.description ?? null,
    updatedAt: unixToIso(d.time_updated),
    seedAudienceIds: seedsOf(d),
    countLower: typeof d.approximate_count_lower_bound === 'number' ? d.approximate_count_lower_bound : null,
  }
}

export interface DetailsLoad {
  details: AudienceDetailInput[]
  /** 读不全时的一句人话；读全了为 null */
  note: string | null
}

/** 按编号补查名单细节，两轮（第二轮只读种子）。 */
export async function loadAudienceDetails(ids: string[], accessToken: string): Promise<DetailsLoad> {
  const first = await fetchAudienceDetailsByIds(ids, accessToken)
  const details = first.rows.map(toDetailInput)
  const seen = new Set(details.map(d => d.id))
  const seeds = [...new Set(details.flatMap(d => d.seedAudienceIds ?? []))].filter(id => !seen.has(id))
  let complete = first.complete
  let throttled = first.error !== null && audienceBatchHopeless(first.error)
  if (seeds.length > 0 && !throttled) {
    const second = await fetchAudienceDetailsByIds(seeds, accessToken)
    details.push(...second.rows.map(toDetailInput))
    complete = complete && second.complete
    throttled = second.error !== null && audienceBatchHopeless(second.error)
  }
  const asked = new Set([...ids, ...seeds])
  const missing = [...asked].filter(id => !details.some(d => d.id === id))
  if (complete && missing.length === 0) return { details, note: null }
  const why = throttled ? 'Facebook 这次限流或授权失效' : '删了或没权限'
  return { details, note: `有 ${missing.length} 份名单这次从 Facebook 补查不到（${why}），它们的状态、种子写「读不到」。` }
}
