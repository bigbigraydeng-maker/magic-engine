/**
 * 口碑支柱的动作：回一条 Google 评价。
 *
 * 同一件事两个键，差别只在「谁放行」：
 *   · `reputation.reply_review`        —— 只有人点了才发；
 *   · `reputation.reply_review_praise` —— 客户选了「好评自动回」，内容规则全过才自动发。
 * 分两个键是因为放行规则按 (客户, 动作) 存一条，一个键表达不了「好评自动、差评等人」。
 */

import type { ActionDefinition } from './types'

type ReputationActionKey = 'reputation.reply_review' | 'reputation.reply_review_praise'

const SPEC = 'docs/specs/2026-12-30-google-review-auto-reply-v1.0.md'

const COMMON = {
  version: 1,
  inputSchema: {
    type: 'object',
    required: ['review_name', 'review_update_time', 'rating', 'reply_text'],
    properties: {
      review_name: { type: 'string' },
      /** 评价被改过 = 另一件事，旧回复不能套上去。 */
      review_update_time: { type: 'string' },
      rating: { type: 'number' },
      author: { type: 'string' },
      review_text: { type: 'string' },
      reply_text: { type: 'string' },
    },
    additionalProperties: false,
  },
  outputSchema: {
    type: 'object',
    required: ['review_name', 'published'],
    properties: { review_name: { type: 'string' }, published: { type: 'boolean' } },
    additionalProperties: true,
  },
  risk: 'medium',
  sideEffect: 'outward',
  reversible: true,
  spendIncrease: false,
  costModel: { kind: 'fixed', estimate: () => 0, stepCeilingUsd: { publish: 0, readback: 0 } },
  // PUT 整条覆盖，重复写同一段字结果一样
  providerIdempotency: 'supported',
  retryPolicy: { maxAttempts: 3, backoff: 'exponential', baseMs: 1000 },
  verification: { method: 'review_reply_readback', delayMs: 0 },
  requiredCapabilityTier: 'paid_client',
  steps: ['publish', 'readback'],
  allowedPurposes: ['maintenance'],
} as const satisfies Partial<ActionDefinition>

export const REPUTATION_ACTION_DEFINITIONS: Readonly<{
  [K in ReputationActionKey]: ActionDefinition<K>
}> = {
  'reputation.reply_review': {
    ...COMMON,
    actionKey: 'reputation.reply_review',
    title: '回一条 Google 评价（人点了才发）',
    capability: 'reputation.reply_review',
    outwardAuthorization: { declaredIn: SPEC, approval: { mode: 'human_only' }, rollback: 'provider_native' },
    // 回复文字进键：人改了字就是另一份请求，要重新签
    idempotency: { keyFields: ['review_name', 'review_update_time', 'reply_text'], scope: 'client' },
  },
  'reputation.reply_review_praise': {
    ...COMMON,
    actionKey: 'reputation.reply_review_praise',
    title: '自动回一条好评',
    capability: 'reputation.reply_review_praise',
    outwardAuthorization: {
      declaredIn: SPEC,
      approval: { mode: 'content_rules', checkBeforeSteps: ['publish'], requiresRollbackHandler: true },
      rollback: 'provider_native',
    },
    // 回复文字不进键：同一条评价只自动回一次，不管这次写成什么样
    idempotency: { keyFields: ['review_name', 'review_update_time'], scope: 'client' },
  },
}
