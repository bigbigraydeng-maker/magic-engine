/**
 * 客户的广告「框」：每月最多花多少、每个合格客人最多花多少、不许碰的事、试验金。读法和形状（所有客户同一套）。
 *
 * 框的数是客户配置，存在库里，不进代码：client_automation_policies 里这家客户的一行，
 * action_key = client_frame.ads，数放在 metadata。没配 = null；读不到 / 形状不对 = ok:false + 原因，绝不当成「没定」。
 *
 * 为什么放这张表：它本来就是按客户存「AI 能做到哪一步」的地方，带生效起止、版本号、谁改的；
 * 客户知识库授权（client_knowledge.read）、预算卡步长也是各占一行、数放 metadata。不新建表。
 * 内核、自治开关同步、撤回限制都只按动作类型精确读，这个类型不在动作登记表里，不会被当成动作放行，也不会被同步改写。
 *
 * mode 的意思：auto_approve = 框里的事 AI 可以自己做；require_approval = 框定了，但 AI 动手仍要人批；
 * deny = 框收回（当没配）。现在主脑只提议、不看 mode 动手；以后「动手」那一刀按它拦。
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export const CLIENT_FRAME_ACTION_KEY = 'client_frame.ads'

export type FrameChannel = 'meta' | 'google_search' | 'youtube'

export const FRAME_CHANNEL_LABEL: Readonly<Record<FrameChannel, string>> = {
  meta: '脸书和 Instagram',
  google_search: '谷歌搜索',
  youtube: 'YouTube',
}

const CHANNELS = Object.keys(FRAME_CHANNEL_LABEL) as FrameChannel[]

export interface ClientAdsFrame {
  /** 框里所有金额的币种 */
  currency: string
  /** 每个自然月这几样合计最多花多少；没定 = null */
  monthlyCap: { amount: number; channels: FrameChannel[] } | null
  /** 每个合格客人最多花多少，只拿它判这几样；没定 = null */
  maxCostPerQualified: { amount: number; judgedChannels: FrameChannel[] } | null
  /** 不许 AI 自己做主的事（每条一句完整的话） */
  noTouch: string[]
  /** AI 不问人、自己试新东西能花的钱；0 = 不给；没写 = null */
  trialBudget: number | null
  /** true = 框里的事 AI 可以自己做（mode = auto_approve） */
  aiActsInside: boolean
  decidedBy: string | null
  decidedOn: string | null
}

export type FrameRead = { ok: true; value: ClientAdsFrame | null } | { ok: false; reason: string }

export interface FramePolicyRow {
  mode: unknown
  metadata: unknown
  effective_from: unknown
  effective_to: unknown
}

function obj(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

const amountOk = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0

function channelsOf(v: unknown): FrameChannel[] | null {
  if (!Array.isArray(v) || v.length === 0) return null
  if (!v.every((c): c is FrameChannel => typeof c === 'string' && (CHANNELS as string[]).includes(c))) return null
  return [...new Set(v)]
}

const bad = (what: string): FrameRead => ({ ok: false, reason: `框的设置格式不对：${what}` })

function windowOpen(row: FramePolicyRow, nowMs: number): boolean {
  const from = Date.parse(String(row.effective_from ?? ''))
  if (!Number.isFinite(from) || from > nowMs) return false
  if (row.effective_to === null || row.effective_to === undefined) return true
  const to = Date.parse(String(row.effective_to))
  return Number.isFinite(to) && to > nowMs
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function capOf(v: unknown, channelKey: 'channels' | 'judged_channels'): { amount: number; channels: FrameChannel[] } | null | 'bad' {
  if (v === undefined || v === null) return null
  const c = obj(v)
  const channels = channelsOf(c?.[channelKey])
  if (!c || !amountOk(c.amount) || !channels) return 'bad'
  return { amount: c.amount, channels }
}

/** 拆 metadata。纯函数。 */
export function parseFrameMetadata(metadata: unknown, mode: unknown): FrameRead {
  const m = obj(metadata)
  if (!m) return bad('metadata 不是一个对象')
  const currency = typeof m.currency === 'string' ? m.currency.trim().toUpperCase() : ''
  if (!/^[A-Z]{3}$/.test(currency)) return bad('币种要写三个字母，比如 NZD')
  const monthly = capOf(m.monthly_cap, 'channels')
  if (monthly === 'bad') return bad('每月上限要有大于 0 的金额和算在内的几样')
  const perQualified = capOf(m.max_cost_per_qualified, 'judged_channels')
  if (perQualified === 'bad') return bad('每个合格客人上限要有大于 0 的金额和拿它判哪几样')
  const noTouch = Array.isArray(m.no_touch) ? m.no_touch.filter((t): t is string => typeof t === 'string' && t.trim() !== '') : []
  const trial = m.trial_budget
  return {
    ok: true,
    value: {
      currency,
      monthlyCap: monthly,
      maxCostPerQualified: perQualified ? { amount: perQualified.amount, judgedChannels: perQualified.channels } : null,
      noTouch,
      trialBudget: typeof trial === 'number' && Number.isFinite(trial) && trial >= 0 ? trial : null,
      aiActsInside: mode === 'auto_approve',
      decidedBy: strOrNull(m.decided_by),
      decidedOn: strOrNull(m.decided_on),
    },
  }
}

/** 从这家客户的框规则行里挑今天生效的那一行并拆开。纯函数。 */
export function frameFromRows(rows: readonly FramePolicyRow[], now: Date): FrameRead {
  const active = rows.filter(r => windowOpen(r, now.getTime()))
  if (active.length === 0) return { ok: true, value: null }
  if (active.length > 1) return { ok: false, reason: '框有两行同时生效，不知道用哪一行' }
  const row = active[0]
  if (row.mode === 'deny') return { ok: true, value: null }
  if (row.mode !== 'auto_approve' && row.mode !== 'require_approval') return bad('mode 不认识')
  return parseFrameMetadata(row.metadata, row.mode)
}

/** 读这家客户今天生效的框。只读。 */
export async function loadClientAdsFrame(sb: SupabaseClient, clientId: string, now: Date): Promise<FrameRead> {
  const { data, error } = await sb
    .from('client_automation_policies')
    .select('mode, metadata, effective_from, effective_to')
    .eq('client_id', clientId)
    .eq('action_key', CLIENT_FRAME_ACTION_KEY)
  if (error) return { ok: false, reason: `框读不到（${error.message.slice(0, 80)}）` }
  return frameFromRows((data ?? []) as FramePolicyRow[], now)
}
