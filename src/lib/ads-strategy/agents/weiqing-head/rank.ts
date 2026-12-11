/**
 * 卫青 · 主脑：今天先做哪几件。模型（Haiku 5.5）只从候选里挑 1–3 条、排先后、写一句为什么；
 * 程序校验它的输出，不合格就整份作废，走固定规则兜底，并在记录和消息里明说。
 *
 * 🔴 模型不能新增候选、不能改数、不能改建议：它只返回编号和理由，其余全从候选原样取。
 * 🔴 模型失败不静默：fallbackReason 写清楚为什么没用模型。
 */
import { parseJsonResponse } from '@/lib/anthropic/client'
import { byFixedOrder, menuFor } from './candidates'
import { DUTY_LABEL, type HeadCandidate, type HeadProgress, type RankOutcome, type RankedPick } from './types'

export const HEAD_MODEL = 'claude-haiku-5-5'
/** Haiku 5.5 官方价（每百万字，提示 10 万字以内）：输入 0.10 美元、输出 0.50 美元。 */
const PRICE_IN_PER_M = 0.1
const PRICE_OUT_PER_M = 0.5
export const MAX_PICKS = 3
const MAX_WHY_CHARS = 80

export interface ModelReply {
  text: string
  input_tokens: number
  output_tokens: number
  /** 模型为什么停；不是 end_turn（被截断、拒答）就整份作废，但用量照记 */
  stop_reason?: string | null
}

/** 调模型的那一下（注入：线上走 Anthropic，测试走假的，考试不调）。 */
export type ModelCaller = (args: { system: string; user: string }) => Promise<ModelReply>

export const SYSTEM_PROMPT = [
  '你是广告主脑「卫青」的排序员。给你一家客户的当月目标进度，和今天的候选清单。',
  '每条候选都已经由程序判定成立，里面的数字由程序算好，建议从固定菜单里取。',
  '你只做一件事：从候选里挑出今天最值得先做的 1 到 3 条，排先后，每条写一句为什么先做。',
  '判断的方向：当月这笔钱里拿到最多合格客人，每个合格客人不超过目标成本；钱正在白花、广告投不出去的事优先。',
  '规矩：只能用给你的编号；不许新增候选、不许改数字、不许改建议；理由用中文大白话，40 个字以内，不出现英文缩写。',
  '只输出一个 JSON 对象，不要别的文字：{"picks":[{"id":"候选编号","why":"为什么先做"}]}',
].join('\n')

function progressLines(p: HeadProgress): string[] {
  const lines: string[] = []
  if (p.goal.ok) lines.push(`目标卡：${p.goal.value.title}（${p.goal.value.status === 'draft' ? '草稿' : '生效中'}），目标 ${p.goal.value.target} ${p.goal.value.metricLabel}`)
  else lines.push(`目标卡：没有（${p.goal.reason}）`)
  if (p.results.ok) lines.push(`结果：已到 ${p.results.value.actual}，按节奏该到 ${p.results.value.expected ?? '算不出'}（${p.results.value.reason}）`)
  else lines.push(`结果：没测成（${p.results.reason}）`)
  if (p.spend.ok) lines.push(`花钱：已花 ${p.spend.value.toDate} ${p.spend.value.currency}，这笔钱 ${p.spend.value.budget ?? '没写'}，时间过去 ${p.spend.value.pctTime}%`)
  if (p.qualified.ok) lines.push(`合格客人（${p.qualified.value.windowStart}~${p.qualified.value.windowEnd}）：广告带来 ${p.qualified.value.adLeads} 人，合格 ${p.qualified.value.qualified}，观察期 ${p.qualified.value.observing}，没人跟进 ${p.qualified.value.noFollowup}`)
  lines.push(...frameLines(p))
  return lines
}

/** 框（客户配置里的上限）和眼下离它多远；没配就照实说没定。 */
function frameLines(p: HeadProgress): string[] {
  if (!p.frame.ok) return [`框：读不到（${p.frame.reason}）`]
  const frame = p.frame.value
  const c = p.costPerQualified
  const perQualified = frame?.maxCostPerQualified ? `上限 ${frame.maxCostPerQualified.amount} ${frame.currency}` : '上限还没定'
  const now = c.ok ? (c.value.value === null ? `收表单的广告花了 ${c.value.spend}，合格 0 人` : `约 ${c.value.value} ${c.value.currency}（只算收表单的广告）`) : `没测成（${c.reason}）`
  const lines = [`每个合格客人花了：${now}；${perQualified}`]
  if (p.month?.ok) {
    const m = p.month.value
    const left = m.remaining === null ? `${m.unreadable.length} 样没读到花费，算不出还剩多少` : m.remaining >= 0 ? `还剩 ${m.remaining}` : `已超 ${-m.remaining}`
    lines.push(`本月：已花 ${m.spentReadable} ${m.currency}，每月上限 ${m.cap}，${left}，本月过去 ${m.pctTime}%`)
  }
  return lines
}

export function buildUserPrompt(progress: HeadProgress, candidates: readonly HeadCandidate[]): string {
  const list = candidates.map((c, i) => ({
    编号: c.id,
    默认先后: i + 1,
    分工: DUTY_LABEL[c.duty],
    类别: menuFor(c.code).label,
    看到的数: c.seen,
    据此判断: c.judgment,
    建议: c.suggestion,
  }))
  return [...progressLines(progress), '', '候选清单：', JSON.stringify(list, null, 1)].join('\n')
}

/** 校验模型输出；不合格返回原因（整份作废）。 */
export function validatePicks(text: string, candidates: readonly HeadCandidate[]): { picks: RankedPick[] } | { error: string } {
  let parsed: unknown
  try {
    parsed = parseJsonResponse<unknown>(text)
  } catch (err) {
    return { error: `模型输出不是 JSON：${err instanceof Error ? err.message.slice(0, 120) : String(err)}` }
  }
  const raw = (parsed as { picks?: unknown }).picks
  if (!Array.isArray(raw)) return { error: '模型输出里没有 picks 列表' }
  const max = Math.min(MAX_PICKS, candidates.length)
  if (raw.length < 1 || raw.length > max) return { error: `模型挑了 ${raw.length} 条，要 1 到 ${max} 条` }
  const ids = new Set(candidates.map(c => c.id))
  const seen = new Set<string>()
  const picks: RankedPick[] = []
  for (const item of raw) {
    if (item === null || typeof item !== 'object') return { error: '模型挑的条目里有空的或不是对象的' }
    const id = (item as { id?: unknown }).id
    const why = (item as { why?: unknown }).why
    if (typeof id !== 'string' || !ids.has(id)) return { error: `模型挑了不在清单里的编号：${String(id).slice(0, 60)}` }
    if (seen.has(id)) return { error: `模型重复挑了 ${id}` }
    if (typeof why !== 'string' || why.trim() === '') return { error: `模型没写 ${id} 为什么先做` }
    if (why.trim().length > MAX_WHY_CHARS) return { error: `模型给 ${id} 的理由太长` }
    seen.add(id)
    picks.push({ candidateId: id, rank: picks.length + 1, why: why.trim() })
  }
  return { picks }
}

/** 固定规则：按固定先后取前 3 条，理由写明是哪一类。 */
export function fallbackPicks(candidates: readonly HeadCandidate[]): RankedPick[] {
  return [...candidates].sort(byFixedOrder).slice(0, MAX_PICKS).map((c, i) => ({
    candidateId: c.id,
    rank: i + 1,
    why: `固定先后：${menuFor(c.code).label}`,
  }))
}

function costUsd(inTok: number, outTok: number): number {
  return Math.round(((inTok / 1e6) * PRICE_IN_PER_M + (outTok / 1e6) * PRICE_OUT_PER_M) * 1e6) / 1e6
}

/**
 * 排先后。没有候选 → method 'none'（消息说「今天不用动」）；
 * caller 为 null（考试、没配模型）→ 直接走固定规则，原因写 fallbackReasonIfNoModel。
 */
export async function rankCandidates(
  progress: HeadProgress,
  candidates: readonly HeadCandidate[],
  caller: ModelCaller | null,
  fallbackReasonIfNoModel = '这一轮不调模型',
): Promise<RankOutcome> {
  if (candidates.length === 0) return { method: 'none', picks: [], model: null, usage: null, fallbackReason: null }
  if (!caller) return { method: 'fallback', picks: fallbackPicks(candidates), model: null, usage: null, fallbackReason: fallbackReasonIfNoModel }
  let reply: ModelReply
  try {
    reply = await caller({ system: SYSTEM_PROMPT, user: buildUserPrompt(progress, candidates) })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { method: 'fallback', picks: fallbackPicks(candidates), model: HEAD_MODEL, usage: null, fallbackReason: `调模型失败：${msg.slice(0, 200)}` }
  }
  const usage = { input_tokens: reply.input_tokens, output_tokens: reply.output_tokens, cost_usd: costUsd(reply.input_tokens, reply.output_tokens) }
  const fallback = (reason: string): RankOutcome => ({ method: 'fallback', picks: fallbackPicks(candidates), model: HEAD_MODEL, usage, fallbackReason: reason })
  if (reply.stop_reason && reply.stop_reason !== 'end_turn') return fallback(`模型没正常说完（${reply.stop_reason}）`)
  let checked: ReturnType<typeof validatePicks>
  try {
    checked = validatePicks(reply.text, candidates)
  } catch (err) {
    // 校验自己出意外也只是这一份作废，不能让整份早报丢掉
    return fallback(`校验模型输出时出错：${err instanceof Error ? err.message.slice(0, 120) : String(err)}`)
  }
  if ('error' in checked) return fallback(checked.error)
  return { method: 'model', picks: checked.picks, model: HEAD_MODEL, usage, fallbackReason: null }
}
