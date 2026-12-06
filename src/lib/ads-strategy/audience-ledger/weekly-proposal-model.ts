/**
 * 每周提议 · 唯一交给模型的那一步：「本周想试哪群人、为什么」。
 * 模型只拿到台账事实（buildModelFacts），输出由 validateProposals 校验。
 * 读不出来或有提议被丢时，带着原因（哪条、踩了什么、踩线的那一小段）再问一次，最多重问 1 次，取结果好的那次。
 * 不放宽核对：重问只是让模型自己改，改完照样过同一道核对。不抛。
 */

import { callClaudeChat, MODEL_SONNET } from '@/lib/anthropic/client'
import {
  buildModelPrompt,
  knownRefsFromFacts,
  validateProposals,
  type DropReason,
  type ModelStatus,
  type ValidatedProposals,
} from './weekly-proposal'

/** 一次问模型的结果：只有状态、条数和原因代号，不含原话 */
export interface ModelAttempt {
  status: ModelStatus
  kept: number
  dropped: number
  drop_reasons: DropReason[]
  /** 这次没拿到回答的原因（超时、接口出错）；拿到了为 null */
  error: string | null
  ms: number
}

export interface ModelAnswer {
  /** 用上的那次回答的原文；没拿到为 null */
  text: string | null
  /** 几次合计 */
  costUsd: number
  /** 第一次就没拿到回答时的原因（只进回执，不进给 PM 的消息） */
  error: string | null
  /** 每次问的结果，按顺序；没问过模型时不填 */
  attempts?: ModelAttempt[]
  /** 用的是第几次（从 1 数）；问了但一次回答都没拿到为 null；没问过时不填 */
  chosenAttempt?: number | null
  /** 每次的原文，顺序同 attempts；只给演练回执用 */
  rawAttempts?: (string | null)[]
}

export type AskModel = (facts: string) => Promise<ModelAnswer>

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

/** 真正调模型的那一下（测试里换成替身） */
export type ChatCall = (args: { system: string; messages: ChatTurn[]; timeoutMs: number }) => Promise<{ text: string; costUsd: number }>

/** 单次最多 50 秒；两次合计留在 105 秒内（网关单步约 125 秒，PITFALLS F8） */
export const ATTEMPT_TIMEOUT_MS = 50_000
export const STEP_BUDGET_MS = 105_000
/** 剩下的时间不够这么多就不重问 */
const MIN_RETRY_MS = 15_000

const REASON_WORDS: Record<DropReason, string> = {
  shape: '格式不对',
  refs_unknown: 'refs 里有台账没有的编号',
  refs_no_audience: 'refs 没有指回任何名单或回报档',
  numbers_audience: '「audience」里有台账对不上的数字或写法',
  numbers_why: '「why」里有台账对不上的数字或写法',
  numbers_test: '「test」里有台账对不上的数字或写法',
  test_duration: '「test」里写了测试跑多久（跑多久由系统定）',
}

/** 重问时给模型的话：哪条、踩了什么、踩线的那一小段 */
export function retryFeedback(v: ValidatedProposals): string {
  const lines = ['你上一次的回答没过系统核对。请照下面指出的问题改好，重新输出完整的 JSON（规则不变）：']
  if (v.status === 'unreadable') {
    lines.push(`- 回答不是能解析的 JSON：${v.parseError ?? '解析失败'}。字符串里引用名字或说法一律用「」，不要用英文双引号。`)
  }
  for (const d of v.dropDetails ?? []) lines.push(`- 第 ${d.index + 1} 条：${REASON_WORDS[d.reason]}，在 ${d.detail}`)
  lines.push(
    '改的时候记住：编号只放 refs，audience / why / test 里不写账户号和名单编号；不写测试跑几天、预算、百分比、相似比例；' +
      '数字只照抄台账里的人数、条数、天数、花费；要提某份名单就用「」整段照抄它的名字。改不好的那条就删掉；没有值得试的就输出 {"proposals":[]}。',
  )
  return lines.join('\n')
}

const STATUS_RANK: Record<ModelStatus, number> = { used: 3, all_dropped: 2, unreadable: 1, skipped: 0 }

/**
 * 两次里挑好的：留下的条数多 → 状态好 → 丢得少；一样就用第一次。
 * 例外：第一次提了却全没过核对（或读不出），重问时模型把提议删光（空的 used）——用第一次，
 * 免得消息写成「模型没提出值得试的人群」，把「提议老被核对拦下」藏进回执里。
 */
export function pickBetter(first: ValidatedProposals, second: ValidatedProposals): 1 | 2 {
  if (second.kept.length !== first.kept.length) return second.kept.length > first.kept.length ? 2 : 1
  if (first.kept.length === 0 && second.status === 'used' && first.status !== 'used') return 1
  if (STATUS_RANK[second.status] !== STATUS_RANK[first.status]) return STATUS_RANK[second.status] > STATUS_RANK[first.status] ? 2 : 1
  return second.dropped < first.dropped ? 2 : 1
}

function needsRetry(v: ValidatedProposals): boolean {
  return v.status === 'unreadable' || v.dropped > 0
}

interface CallResult {
  text: string | null
  costUsd: number
  error: string | null
  ms: number
}

async function callOnce(call: ChatCall, system: string, messages: ChatTurn[], timeoutMs: number, now: () => number): Promise<CallResult> {
  const t0 = now()
  try {
    const r = await call({ system, messages, timeoutMs })
    // 空回答当没拿到：带着空的上一轮重问会被接口拒掉（400）
    if (r.text.trim() === '') return { text: null, costUsd: r.costUsd, error: '模型回答是空的', ms: now() - t0 }
    return { text: r.text, costUsd: r.costUsd, error: null, ms: now() - t0 }
  } catch (e) {
    return { text: null, costUsd: 0, error: e instanceof Error ? e.message.slice(0, 200) : 'model call failed', ms: now() - t0 }
  }
}

function toAttempt(v: ValidatedProposals, r: CallResult): ModelAttempt {
  return { status: v.status, kept: v.kept.length, dropped: v.dropped, drop_reasons: v.dropReasons ?? [], error: r.error, ms: r.ms }
}

/** 问一次；读不出来或有提议被丢、且时间够，就带着原因重问一次，取好的那次。 */
export async function askWithRetry(facts: string, call: ChatCall, now: () => number = Date.now): Promise<ModelAnswer> {
  const { system, user } = buildModelPrompt(facts)
  const refs = knownRefsFromFacts(facts)
  const t0 = now()
  const firstTurn: ChatTurn[] = [{ role: 'user', content: user }]
  const first = await callOnce(call, system, firstTurn, ATTEMPT_TIMEOUT_MS, now)
  const v1 = validateProposals(first.text, refs, facts)
  const a1 = toAttempt(v1, first)
  // 没拿到回答（超时、接口出错）不重问：多半还会超时，白占这一步的时间
  if (first.text === null) return { text: null, costUsd: first.costUsd, error: first.error, attempts: [a1], chosenAttempt: null, rawAttempts: [null] }
  const remaining = STEP_BUDGET_MS - (now() - t0)
  if (!needsRetry(v1) || remaining < MIN_RETRY_MS) {
    return { text: first.text, costUsd: first.costUsd, error: null, attempts: [a1], chosenAttempt: 1, rawAttempts: [first.text] }
  }
  const turns: ChatTurn[] = [...firstTurn, { role: 'assistant', content: first.text }, { role: 'user', content: retryFeedback(v1) }]
  const second = await callOnce(call, system, turns, Math.min(ATTEMPT_TIMEOUT_MS, remaining), now)
  const v2 = validateProposals(second.text, refs, facts)
  const attempts = [a1, toAttempt(v2, second)]
  const rawAttempts = [first.text, second.text]
  const costUsd = first.costUsd + second.costUsd
  const chosen = second.text === null ? 1 : pickBetter(v1, v2)
  return { text: chosen === 2 ? second.text : first.text, costUsd, error: null, attempts, chosenAttempt: chosen, rawAttempts }
}

/** 生产用：Strategy Engine，预算型调用（不走网关重试）。 */
export const askModelForProposals: AskModel = facts =>
  askWithRetry(facts, async ({ system, messages, timeoutMs }) => {
    const res = await callClaudeChat({
      systemPrompt: system,
      messages,
      model: MODEL_SONNET,
      singleAttempt: true,
      maxOutputTokens: 1500,
      timeoutMs,
    })
    return { text: res.text, costUsd: res.cost_usd }
  })
