/**
 * 每周提议 · 唯一交给模型的那一步：「本周想试哪群人、为什么」。
 * 模型只拿到台账事实（buildModelFacts），输出由 validateProposals 校验；这里只负责调一次、不重试、不抛。
 */

import { callClaudeChat, MODEL_SONNET } from '@/lib/anthropic/client'
import { buildModelPrompt } from './weekly-proposal'

export interface ModelAnswer {
  /** 模型原文；没拿到为 null */
  text: string | null
  costUsd: number
  /** 没拿到时的原因（只进回执，不进给 PM 的消息） */
  error: string | null
}

export type AskModel = (facts: string) => Promise<ModelAnswer>

/** 调一次模型。预算型调用：不走网关重试、单次 60 秒。 */
export const askModelForProposals: AskModel = async facts => {
  const { system, user } = buildModelPrompt(facts)
  try {
    const res = await callClaudeChat({
      systemPrompt: system,
      messages: [{ role: 'user', content: user }],
      model: MODEL_SONNET,
      singleAttempt: true,
      maxOutputTokens: 1500,
      timeoutMs: 60_000,
    })
    return { text: res.text, costUsd: res.cost_usd, error: null }
  } catch (e) {
    return { text: null, costUsd: 0, error: e instanceof Error ? e.message.slice(0, 200) : 'model call failed' }
  }
}
