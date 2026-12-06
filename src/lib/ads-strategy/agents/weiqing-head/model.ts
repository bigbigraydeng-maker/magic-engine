/**
 * 卫青 · 主脑：线上那一下模型调用（Haiku 5.5）。
 *
 * 只排先后、写一句为什么；数全是程序算的。单次调用、不重试（重试 = 多花一次钱），超时 30 秒。
 * 模型客户端在调用那一刻才建（callClaudeChat 内部），不在模块顶层。
 * 截断 / 拒答不算数：把停下的原因交回去，rank.ts 整份作废走固定规则、写明原因，用量照记（钱花了要记账）。
 * Haiku 5.5 默认开思考，思考也算在输出额度里；只给 1000 会常被思考吃光、天天掉进兜底，
 * 所以给 4000（最坏一天多花约 0.2 美分）。真正的回答只有几行 JSON。
 */
import { callClaudeChat } from '@/lib/anthropic/client'
import { HEAD_MODEL, type ModelCaller } from './rank'

const MAX_OUTPUT_TOKENS = 4000
const TIMEOUT_MS = 30_000

export function anthropicHeadCaller(): { caller: ModelCaller | null; reason: string } {
  if (!process.env.ANTHROPIC_API_KEY) return { caller: null, reason: '服务器上没配模型密钥' }
  const caller: ModelCaller = async ({ system, user }) => {
    const r = await callClaudeChat({
      systemPrompt: system,
      messages: [{ role: 'user', content: user }],
      model: HEAD_MODEL,
      singleAttempt: true,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      timeoutMs: TIMEOUT_MS,
    })
    return { text: r.text, input_tokens: r.input_tokens, output_tokens: r.output_tokens, stop_reason: r.stop_reason ?? null }
  }
  return { caller, reason: '' }
}
