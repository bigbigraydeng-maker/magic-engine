/**
 * 真的内核 + 真的动作定义 + 假的 Google：从读评价一直走到发出、读回、撤回。
 * 只有 Google 和大模型是替身。
 */

import { describe, expect, it } from 'vitest'
import { ACTION_REGISTRY } from '@/lib/kernel/registry'
import { makeFixture, CLIENT_A, CLIENT_B } from '@/lib/kernel/__tests__/fixtures'
import type { KernelDeps } from '@/lib/kernel/deps'
import { createReplyReviewCapability } from '@/lib/capabilities/reputation/reply-review'
import { createReviewReplyRulesResolver } from '@/lib/capabilities/reputation/content-rules'
import { approveReviewReply, rejectReviewReply, submitReviewReply } from '@/lib/action-submission/review-reply'
import { DEFAULT_REVIEW_REPLY_CONFIG, toReviewReplyRow, type ReviewReplyConfig } from '../config'
import { syncReviewReplyPolicies } from '../policy'
import { listPendingReviewReplies } from '../pending'
import { loadReviewReplyRuns } from '../runs'
import { runReviewReplyForClient, type ReviewReplyEngineDeps } from '../run'
import type { ReviewReplyLlm } from '../draft'
import { fakeGoogle, LOCATION, review } from './fake-google'
import type { GbpReview } from '@/lib/gbp/reviews'

const NOW = '2026-12-30T00:00:00.000Z'
const EMAIL = 'pm@example.test'
const AUTO: ReviewReplyConfig = { ...DEFAULT_REVIEW_REPLY_CONFIG, mode: 'auto' }

const llmSaying = (reply: string, needsPerson = false): ReviewReplyLlm =>
  (async () => ({
    text: JSON.stringify({ reply, needs_person: needsPerson, why: needsPerson ? '客人有抱怨' : '' }),
    input_tokens: 1, output_tokens: 1, cost_usd: 0.001, stop_reason: 'end_turn',
  })) as unknown as ReviewReplyLlm

async function setup(reviews: GbpReview[], config: ReviewReplyConfig, llm = llmSaying('Thanks Sam, glad you liked the colour range.')) {
  const google = fakeGoogle(reviews)
  let kernel: KernelDeps
  const fx = makeFixture({
    registry: ACTION_REGISTRY,
    capabilities: () => ({
      'reputation.reply_review': createReplyReviewCapability('reputation.reply_review', google.deps),
      'reputation.reply_review_praise': createReplyReviewCapability('reputation.reply_review_praise', google.deps),
    }),
    startAt: NOW,
    options: {
      extraTables: { review_reply_config: [] },
      resolveContentRules: (ctx) => createReviewReplyRulesResolver({ sb: kernel.supabase, access: google.deps, env: {} as NodeJS.ProcessEnv })(ctx),
    },
  })
  kernel = fx.kernel
  const setConfig = (c: ReviewReplyConfig) => {
    fx.tables.review_reply_config = [{ client_id: CLIENT_A, ...toReviewReplyRow(c) }]
  }
  setConfig(config)
  await syncReviewReplyPolicies(fx.supabase, CLIENT_A, config.mode, EMAIL, fx.clock.now)
  const engine: ReviewReplyEngineDeps = {
    resolveLocation: async () => ({ ok: true, locationName: LOCATION, cached: true }),
    getToken: google.deps.getToken,
    listReviews: async () => ({ ok: true, value: { reviews: google.all(), truncated: false } }),
    loadRuns: (id, since) => loadReviewReplyRuns(fx.supabase, id, since),
    llm,
    submit: (s) => submitReviewReply(kernel, s),
  }
  const round = (dryRun = false, cfg = config) => runReviewReplyForClient(engine, {
    client: { id: CLIENT_A, name: 'Acme Floors', domain: null }, config: cfg, now: new Date(NOW), dryRun, ref: 'test',
  })
  return { fx, kernel, google, round, setConfig }
}

describe('好评自动回', () => {
  it('5 星好评：发到 Google、读回一致、留下成功记录；第二轮不再发', async () => {
    const t = await setup([review('a', 5, 'Great range of colours')], AUTO)
    const receipt = await t.round()
    expect(receipt.items[0]).toMatchObject({ route: 'auto', outcome: 'succeeded' })
    expect(t.google.writes).toEqual([{ op: 'put', name: `${LOCATION}/reviews/a`, text: 'Thanks Sam, glad you liked the colour range.' }])
    expect(t.fx.tables.action_runs[0]).toMatchObject({ status: 'succeeded', action_key: 'reputation.reply_review_praise' })
    expect(t.fx.tables.authorization_decisions[0].decided_by).toBe('policy')

    // 即使 Google 那边还没显示出来，也不再发第二遍
    t.google.patch(`${LOCATION}/reviews/a`, { reply: null })
    expect((await t.round()).items).toEqual([])
    expect(t.google.writes).toHaveLength(1)
  })

  it('3 星及以下一条都不自动发，排给人点', async () => {
    const t = await setup([1, 2, 3].map((s) => review(`r${s}`, s, 'Not happy')), AUTO)
    const receipt = await t.round()
    expect(receipt.items.map((i) => [i.route, i.outcome])).toEqual(Array(3).fill(['person', 'pending_approval']))
    expect(t.google.writes).toEqual([])
    expect(await listPendingReviewReplies(t.fx.supabase, CLIENT_A)).toHaveLength(3)
  })

  it('好评里有抱怨：先给人看', async () => {
    const t = await setup([review('a', 5, 'Good but delivery was late')], AUTO, llmSaying('Thanks Sam.', true))
    expect((await t.round()).items[0]).toMatchObject({ route: 'person', reasons: ['客人有抱怨'], outcome: 'pending_approval' })
    expect(t.google.writes).toEqual([])
  })

  it('写出来的话带了客户不许说的词：不发，给人看', async () => {
    const cfg = { ...AUTO, forbiddenPhrases: ['install'] }
    const t = await setup([review('a', 5, 'They installed it well')], cfg, llmSaying('Glad the installation went well.'))
    const item = (await t.round()).items[0]
    expect(item.route).toBe('person')
    expect(item.reply_text).not.toMatch(/install/i)
    expect(t.google.writes).toEqual([])
  })

  it('已经有回复的评价不碰', async () => {
    const t = await setup([review('a', 5, 'Good', { reply: { comment: 'Owner wrote this', updateTime: null } })], AUTO)
    expect((await t.round()).items).toEqual([])
    expect(t.google.writes).toEqual([])
  })

  it('先看看：写得出回复，但不提交、不发', async () => {
    const t = await setup([review('a', 5, 'Good'), review('b', 1, 'Bad')], AUTO)
    const receipt = await t.round(true)
    expect(receipt.items.map((i) => i.outcome)).toEqual(['dry_run', 'dry_run'])
    expect(t.google.writes).toEqual([])
    expect(t.fx.tables.action_runs).toEqual([])
  })
})

describe('发出前的最后一道检查不信提交方', () => {
  const submitAuto = (t: Awaited<ReturnType<typeof setup>>, r: GbpReview, replyText = 'Thanks Sam.', clientId = CLIENT_A) =>
    submitReviewReply(t.kernel, { clientId, route: 'auto', review: r, replyText, personReasons: [], triggeredByRef: 'test' })

  it('提交说是 5 星、线上其实是 1 星：拒绝', async () => {
    const t = await setup([review('a', 1, 'Bad')], AUTO)
    expect((await submitAuto(t, review('a', 5, 'Bad'))).kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })

  it('文字带了价格：拒绝', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    expect((await submitAuto(t, review('a', 5, 'Good'), 'Thanks, next order is $50 off')).kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })

  it('不是这个客户门店的评价：拒绝', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    const other = review('x', 5, 'Good', { name: 'accounts/1/locations/999/reviews/x' })
    expect((await submitAuto(t, other)).kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })

  it('没开这个功能的客户：拒绝', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    expect((await submitAuto(t, review('a', 5, 'Good'), 'Thanks Sam.', CLIENT_B)).kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })

  it('设置刚被关掉、放行规则还没改完：也不发', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    t.setConfig({ ...AUTO, mode: 'off' })
    expect((await submitAuto(t, review('a', 5, 'Good'))).kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })

  it('批准之后、发出之前评价被改了：第二次核对拦下，不发', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    let reads = 0
    const original = t.google.deps.getReview
    t.google.deps.getReview = async (name, token) => {
      reads += 1
      if (reads === 2) t.google.patch(name, { updateTime: '2026-12-29T00:00:00Z', rating: 1 })
      return original(name, token)
    }
    const kernel: KernelDeps = {
      ...t.kernel,
      resolveContentRules: createReviewReplyRulesResolver({ sb: t.fx.supabase, access: t.google.deps, env: {} as NodeJS.ProcessEnv }),
    }
    const out = await submitReviewReply(kernel, {
      clientId: CLIENT_A, route: 'auto', review: review('a', 5, 'Good'), replyText: 'Thanks Sam.', personReasons: [], triggeredByRef: 'test',
    })
    expect(out.kind).toBe('dead_letter')
    expect(out.humanReason).toContain('发出之前再核对没过')
    expect(t.google.writes).toEqual([])
  })

  it('没装内容检查的内核：一律拒绝', async () => {
    const t = await setup([review('a', 5, 'Good')], AUTO)
    const out = await submitReviewReply({ ...t.kernel, resolveContentRules: undefined }, {
      clientId: CLIENT_A, route: 'auto', review: review('a', 5, 'Good'), replyText: 'Thanks Sam.', personReasons: [], triggeredByRef: 'test',
    })
    expect(out.kind).toBe('denied')
    expect(t.google.writes).toEqual([])
  })
})

describe('人点', () => {
  async function onePending() {
    const t = await setup([review('a', 2, 'Late delivery')], AUTO, llmSaying('Sorry about that, please get in touch.', true))
    await t.round()
    const [item] = await listPendingReviewReplies(t.fx.supabase, CLIENT_A)
    const run = await t.kernel.requireRun(item.runId)
    return { ...t, item, run, decision: item.expectedDecisionId as string }
  }

  it('点「发出」：按原文发', async () => {
    const t = await onePending()
    expect((await approveReviewReply(t.kernel, t.run, EMAIL, t.decision)).kind).toBe('succeeded')
    expect(t.google.writes.map((w) => w.text)).toEqual(['Sorry about that, please get in touch.'])
    expect(await listPendingReviewReplies(t.fx.supabase, CLIENT_A)).toEqual([])
  })

  it('改了字再发：发的是改后的，旧的那份不会再冒出来', async () => {
    const t = await onePending()
    expect((await approveReviewReply(t.kernel, t.run, EMAIL, t.decision, 'We are sorry, Sam.')).kind).toBe('succeeded')
    expect(t.google.writes.map((w) => w.text)).toEqual(['We are sorry, Sam.'])
    expect(await listPendingReviewReplies(t.fx.supabase, CLIENT_A)).toEqual([])
    await expect(approveReviewReply(t.kernel, await t.kernel.requireRun(t.run.id), EMAIL, t.decision, 'Again')).rejects.toThrow()
    expect(t.google.writes).toHaveLength(1)
  })

  it('点「不发」：不发，第二天也不再写一份', async () => {
    const t = await onePending()
    await rejectReviewReply(t.kernel, t.run.id, EMAIL, '不发', t.decision)
    expect((await t.round()).items).toEqual([])
    expect(t.google.writes).toEqual([])
  })

  it('点之前店主自己在 Google 上回了：不覆盖', async () => {
    const t = await onePending()
    t.google.patch(`${LOCATION}/reviews/a`, { reply: { comment: 'Owner reply', updateTime: null } })
    expect((await approveReviewReply(t.kernel, t.run, EMAIL, t.decision)).kind).toBe('dead_letter')
    expect(t.google.writes).toEqual([])
    expect(t.google.all()[0].reply?.comment).toBe('Owner reply')
  })

  it('功能关了以后，旧的待点回复也发不出去', async () => {
    const t = await onePending()
    await syncReviewReplyPolicies(t.fx.supabase, CLIENT_A, 'off', EMAIL, t.fx.clock.now)
    await approveReviewReply(t.kernel, t.run, EMAIL, t.decision).catch(() => null)
    expect(t.google.writes).toEqual([])
  })
})
