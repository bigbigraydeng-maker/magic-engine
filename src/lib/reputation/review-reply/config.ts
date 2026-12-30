/** 谷歌评价自动回复 · 每个客户自己的设置（表 `review_reply_config`）。没有行 = 关。 */

import type { SupabaseClient } from '@supabase/supabase-js'

export const REVIEW_REPLY_TABLE = 'review_reply_config'

/** off 关 · draft 只写好等人点 · auto 好评自动回、其余等人点 */
export type ReviewReplyMode = 'off' | 'draft' | 'auto'

export interface ReviewReplyConfig {
  readonly mode: ReviewReplyMode
  /** 几星起才自动发。只能是 4 或 5，3 星及以下永远先给人看。 */
  readonly autoMinRating: number
  /** 写回复时要遵守的话，例如「我们只供货，不要说我们安装」。 */
  readonly notes: string
  /** 回复里出现任何一个就不自动发。 */
  readonly forbiddenPhrases: readonly string[]
  readonly maxRepliesPerRun: number
  readonly lookbackDays: number
}

export const DEFAULT_REVIEW_REPLY_CONFIG: ReviewReplyConfig = {
  mode: 'off',
  autoMinRating: 4,
  notes: '',
  forbiddenPhrases: [],
  maxRepliesPerRun: 10,
  lookbackDays: 30,
}

const NOTES_MAX = 1000
const PHRASE_MAX = 60
const PHRASES_MAX = 40

export function isReviewReplyMode(v: unknown): v is ReviewReplyMode {
  return v === 'off' || v === 'draft' || v === 'auto'
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : fallback
}

function cleanPhrases(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const kept = v
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim().slice(0, PHRASE_MAX))
    .filter((p) => p !== '')
  return Array.from(new Set(kept)).slice(0, PHRASES_MAX)
}

/** 库里的行 / 页面提交的内容 → 合法设置。认不出的档位一律当「关」。 */
export function parseReviewReplyConfig(raw: Record<string, unknown> | null): ReviewReplyConfig {
  const d = DEFAULT_REVIEW_REPLY_CONFIG
  if (!raw) return d
  return {
    mode: isReviewReplyMode(raw.mode) ? raw.mode : 'off',
    autoMinRating: clampInt(raw.auto_min_rating, 4, 5, d.autoMinRating),
    notes: typeof raw.notes === 'string' ? raw.notes.trim().slice(0, NOTES_MAX) : '',
    forbiddenPhrases: cleanPhrases(raw.forbidden_phrases),
    maxRepliesPerRun: clampInt(raw.max_replies_per_run, 1, 30, d.maxRepliesPerRun),
    lookbackDays: clampInt(raw.lookback_days, 1, 90, d.lookbackDays),
  }
}

export function toReviewReplyRow(config: ReviewReplyConfig): Record<string, unknown> {
  return {
    mode: config.mode,
    auto_min_rating: config.autoMinRating,
    notes: config.notes,
    forbidden_phrases: [...config.forbiddenPhrases],
    max_replies_per_run: config.maxRepliesPerRun,
    lookback_days: config.lookbackDays,
  }
}

/** 读失败会抛：读不到 ≠ 关，调用方要说得出是哪一种。 */
export async function loadReviewReplyConfig(sb: SupabaseClient, clientId: string): Promise<ReviewReplyConfig> {
  const { data, error } = await sb.from(REVIEW_REPLY_TABLE).select('*').eq('client_id', clientId).maybeSingle()
  if (error) throw new Error(`读不到评价回复设置：${error.message}`)
  return parseReviewReplyConfig(data as Record<string, unknown> | null)
}

export async function saveReviewReplyConfig(
  sb: SupabaseClient,
  clientId: string,
  config: ReviewReplyConfig,
  updatedBy: string,
): Promise<void> {
  const row = { client_id: clientId, ...toReviewReplyRow(config), updated_by: updatedBy, updated_at: new Date().toISOString() }
  const { error } = await sb.from(REVIEW_REPLY_TABLE).upsert(row, { onConflict: 'client_id' })
  if (error) throw new Error(`评价回复设置没存上：${error.message}`)
}

/** 开着（draft 或 auto）的客户。 */
export async function listReviewReplyClientIds(sb: SupabaseClient): Promise<string[]> {
  const { data, error } = await sb.from(REVIEW_REPLY_TABLE).select('client_id, mode').in('mode', ['draft', 'auto'])
  if (error) throw new Error(`读不到开了评价回复的客户：${error.message}`)
  return ((data ?? []) as Array<{ client_id: string }>).map((r) => r.client_id)
}

/** 总刹车：设成 1，所有客户的评价回复立刻都不发（包括人点的）。 */
export function isReviewReplyKilled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REVIEW_REPLY_KILL === '1'
}
