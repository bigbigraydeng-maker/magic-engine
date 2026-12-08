// P0.1 publish-worker 主体 — approved 成片 → 发到客户平台 + 三落库。
// 状态机:approved →(原子领取)→ publishing → published / publish_failed。
// 护栏(子牙 B8 + 魏征 B9):原子领取防双发 · 幂等对账防"发了没记上" · 防误发三断言 · 视频 URL 校验 ·
//   published_ref 硬事务(先落回执再三落库,三落库尽力而为可后补)。
// P0.1a 只实现 FacebookReelAdapter(Oztop);加新平台 = 多注册个 adapter,主体不改。

import { randomUUID } from 'node:crypto'
import { ZodError } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import type { PublishAdapter, PublishTarget, PublishedRef, StartedVideoCheck } from '../types'
import { scanRedlineHits } from '../worker-guard'
import { sanitizeFailReason } from './publish-display'
import { facebookReelAdapter } from './facebook-reel-adapter'
import { RECOVERY_PREFIX, decideRecovery } from './reel-readback'
import { buildReelPublishedEvent, toUtcPublishedAt } from './reel-published-event'
import {
  missingReelSignalFields,
  reasonFromZod,
  recordReelContractFailure,
} from './reel-event-contract-failure'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { REEL_AUTO_CHECK_KEYS, checklistPasses, humanKeysForReviewRef, validateContentChecklist } from '@/lib/social/content-review'
import { buildReelFirstComment, buildReelPostCaption } from '@/lib/social/reel-publishing'
import { ASSET_ONLY_NOT_PUBLISHABLE, isAssetOnly } from '../deliverable'
import { CONSENT_REASON_ZH, consentVerdict } from '@/lib/factory/talent-consent'
import { recheckReelFacts } from './promote/fact-recheck'
import { loadSocialFactSource } from '@/lib/social/weekly-loop/fact-aliases'

const MAX_PUBLISH_ATTEMPTS = 3
const RETRY_BACKOFF_MIN = 10 // 失败退避基数(分钟)· 指数

const ADAPTERS: Record<string, PublishAdapter> = {
  facebook: facebookReelAdapter,
}

interface PublishOptions {
  /** true=只发草稿(不公开)验格式;首次真发前默认 true,PM 显式 go 才 false */
  draft: boolean
  workerId: string
}

interface PublishOutcome {
  order_id: string
  result: 'published' | 'drafted' | 'failed' | 'skipped_existing' | 'no_candidate'
  detail?: string
}

/**
 * The reason the recovery step wrote before 2026-12-08, when it looked for drafts in a list that only holds
 * published Reels and gave up for good. Orders left with it are looked up once more by their own video id
 * (recovery only, never an upload); the new recovery never writes this text, so each is picked up once.
 */
export const LEGACY_INTERRUPTED_REASON = '上次发布中途中断,平台侧未确认是否已发出,请人工核对 Facebook 主页'

interface Claim {
  row: Record<string, unknown>
  /** Picked up only to recover an interrupted publish: must never reach an upload. */
  recoveryOnly: boolean
}

async function legacyInterruptedCandidate(): Promise<{ id: string; status: string } | null> {
  const { data } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, status')
    .eq('status', 'publish_failed')
    .is('next_retry_at', null)
    .eq('reject_reason', LEGACY_INTERRUPTED_REASON)
    .eq('published_ref->>provisional', 'true')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  return (data as { id: string; status: string } | null) ?? null
}

// ── 原子领取(防双发):status 守卫式条件 UPDATE,只有第一个能把 approved→publishing ──
async function claimOne(workerId: string): Promise<Claim | null> {
  const nowIso = new Date().toISOString()
  const { data: due } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, status')
    .or(`status.eq.approved,and(status.eq.publish_failed,next_retry_at.lte.${nowIso})`)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  // Nothing due: give one order the old recovery gave up on its one more look (recovery only).
  const cand = due ?? (await legacyInterruptedCandidate())
  if (!cand) return null
  const recoveryOnly = !due

  // 条件 UPDATE:WHERE status=<领取时看到的原状态> —— 并发下只有一个 UPDATE 命中(原子状态翻转)
  const { data: claimed } = await supabaseAdmin
    .from('content_work_orders')
    .update({
      status: 'publishing',
      publishing_started_at: nowIso,
      publish_claimed_by: workerId,
      updated_at: nowIso,
    })
    .eq('id', cand.id)
    .eq('status', cand.status) // 守卫:被别的实例抢走(status 已变)→ 0 行 → 本次落空
    .select('*')
    .maybeSingle()
  return claimed ? { row: claimed as Record<string, unknown>, recoveryOnly } : null // null = 被抢/竞态,下轮再来
}

// ── 防误发三断言 + 视频 URL 校验 ──────────────────────────────────────────────
export async function resolveTarget(clientId: string): Promise<PublishTarget | null> {
  const { data: client } = await supabaseAdmin
    .from('clients')
    .select('factory_config')
    .eq('id', clientId)
    .maybeSingle()
  const cfg = (client?.factory_config ?? {}) as Record<string, unknown>
  const raw = cfg['publish_target']
  if (!raw || typeof raw !== 'object') return null
  const t = raw as PublishTarget
  if (t.platform !== 'facebook') return null
  // 防误发(魏征 B9):带上客户真实品牌名,adapter 校验 FB 页名 ~ 此值。品牌名取权威源 master_briefs。
  if (!t.expect_brand) {
    const { data: mb } = await supabaseAdmin
      .from('master_briefs')
      .select('brand_name')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (mb?.brand_name) t.expect_brand = mb.brand_name as string
  }
  // adapter 靠 client_id 去取「连接 Meta」存下的页 token(配置里不存这个字段,这里补)
  t.client_id = clientId
  return t
}

/**
 * 发布正文红线闸(补 B10)。
 *
 * 为什么非补不可:交付时 complete-work-order 扫的是 `output.caption` + 分镜文字,
 * 而真正发到 Facebook 的正文是 buildCaption() 从 brief.copy.endcard 另拼的**另一串字**。
 * 这两串从来不是同一个东西 —— 审片界面显示「干净」,发出去的却是没被任何红线扫过的文案。
 * 红线写进库、审片界面标红都到位之后,这里是最后一处仍然裸奔的地方。
 *
 * fail-closed:查不到红线 ≠ 没有红线,查询出错一律当拦截处理(与 complete-work-order 同规矩)。
 * 返回 null = 放行;返回字符串 = 拦截原因。
 */
export async function scanPublishCaption(
  clientId: string,
  masterBriefId: unknown,
  caption: string,
): Promise<string | null> {
  const { data: client, error: cErr } = await supabaseAdmin
    .from('clients')
    .select('brand_redline_phrases')
    .eq('id', clientId)
    .maybeSingle()
  if (cErr || !client) return '红线查询失败,保守不发'

  let excluded: string[] = []
  if (typeof masterBriefId === 'string' && masterBriefId) {
    const { data: brief, error: bErr } = await supabaseAdmin
      .from('master_briefs')
      .select('excluded_topics')
      .eq('id', masterBriefId)
      .maybeSingle()
    if (bErr) return 'brief 查询失败,保守不发'
    excluded = (brief?.excluded_topics as string[] | null) ?? []
  }

  const hits = scanRedlineHits(
    [caption],
    (client.brand_redline_phrases as string[] | null) ?? [],
    excluded,
  )
  return hits.length > 0 ? `发布正文命中品牌红线: ${hits.join(' / ')}` : null
}

export async function validateVideoUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { method: 'HEAD' })
    if (!res.ok) return `视频 URL 不可达 (${res.status})`
    const ct = res.headers.get('content-type') ?? ''
    if (!ct.startsWith('video/')) return `视频 URL 非视频 (content-type=${ct})`
    const len = Number(res.headers.get('content-length') ?? '0')
    if (!(len > 0)) return '视频 URL content-length 为 0'
    return null
  } catch (e) {
    return `视频 URL HEAD 失败: ${e instanceof Error ? e.message : e}`
  }
}

export const PUBLIC_BASE = () =>
  `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/content-factory`

// ── 失败落库(退避重试 / terminal)───────────────────────────────────────────
async function markFailed(
  id: string,
  attempts: number,
  reason: string,
  /** true = 直接终态,不排重试。用于「重试也不会变好」的失败(如红线命中):
   *  退避重试只会每 10 分钟重扫一次同一串文案、每次都命中,白耗且刷屏。 */
  forceTerminal = false,
): Promise<void> {
  const terminal = forceTerminal || attempts + 1 >= MAX_PUBLISH_ATTEMPTS
  const backoffMin = RETRY_BACKOFF_MIN * Math.pow(2, attempts)
  await supabaseAdmin
    .from('content_work_orders')
    .update({
      status: 'publish_failed',
      reject_reason: sanitizeFailReason(reason), // PM sees why on the dashboard; token-free
      publish_attempts: attempts + 1,
      // terminal:next_retry_at 置空 = 不再自动重试,等 PM 决策;否则退避后重试
      next_retry_at: terminal ? null : new Date(Date.now() + backoffMin * 60_000).toISOString(),
      publishing_started_at: null, // 魏征 B9:清租约锚,重领时刷新,防 sweeper 误判"刚重领"为超时
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
  console.error(`[publish-worker] ${id} failed (attempt ${attempts + 1}${terminal ? ',terminal' : ''}): ${sanitizeFailReason(reason)}`)
}

// ── 处理一条 ──────────────────────────────────────────────────────────────────
type FactOrder = { id: string; client_id: string; brief: unknown; output: unknown }

/** Catalog fact re-check for a live publish (same rules as the weekly loop and go-public). */
function liveFactRecheck(order: FactOrder, only?: 'first_comment') {
  return recheckReelFacts({
    loadFactSource: (cid, today) => loadSocialFactSource(supabaseAdmin, cid, today),
    order,
    now: new Date(),
    only,
  })
}

/** The reel is already public (recovery): record it either way, but only send a first comment that still matches the catalog. */
async function firstCommentStillTrue(id: string, order: FactOrder): Promise<boolean> {
  const facts = await liveFactRecheck(order, 'first_comment')
  if (!facts.ok) console.error(`[publish-worker] ${id} 已公开,首评与团目录对不上或读不到目录,首评未发: ${facts.error}`)
  return facts.ok
}

/** The platform video id this order already started, if any. Its presence alone forbids another upload. */
export function anchoredVideoId(publishedRef: unknown): string | null {
  if (!publishedRef || typeof publishedRef !== 'object' || Array.isArray(publishedRef)) return null
  const v = (publishedRef as Record<string, unknown>)['video_id']
  if (typeof v === 'string' && v.trim()) return v.trim()
  if (typeof v === 'number' && Number.isFinite(v)) return String(v)
  return null
}

/**
 * Recover an order whose upload already started: read that video by its id and settle, look again later, or hand
 * it to a person. Never uploads. A failed lookup is retried (with Meta's error kept), never read as "not there".
 */
async function recoverStartedOrder(a: {
  id: string; clientId: string; label: string; attempts: number; opts: PublishOptions
  adapter: PublishAdapter; target: PublishTarget; videoId: string; firstCommentText: string; factOrder: FactOrder
}): Promise<PublishOutcome> {
  const { id, adapter, target, videoId } = a
  const check: StartedVideoCheck = adapter.recoverStarted
    ? await adapter.recoverStarted({ target, videoId, idempotencyTag: id })
      .catch((e): StartedVideoCheck => ({ kind: 'lookup_failed', reason: e instanceof Error ? e.message : String(e) }))
    : { kind: 'mismatch', reason: `平台 ${target.platform} 不能按视频号核对` }
  const decision = decideRecovery(check, a.attempts, MAX_PUBLISH_ATTEMPTS)
  if (decision.kind === 'settle' && check.kind === 'confirmed') {
    const ref = check.ref
    if (ref.video_state === 'PUBLISHED' && !a.opts.draft && adapter.ensureFirstComment && !ref.first_comment_id && await firstCommentStillTrue(id, a.factOrder)) {
      ref.first_comment_id = await adapter.ensureFirstComment({ target, videoId, idempotencyTag: id, message: a.firstCommentText })
    }
    return settleConfirmed(id, ref, a.clientId, a.label, a.attempts)
  }
  const reason = decision.kind === 'settle' ? `${RECOVERY_PREFIX}结果不一致,不重传,请人工核对` : decision.reason
  const terminal = decision.kind !== 'look_again'
  await markFailed(id, a.attempts, reason, terminal)
  console.error(`[publish-worker] ${id} 中断恢复(video_id=${videoId}): ${terminal ? '交人工' : '稍后再查'},不重传`)
  return { order_id: id, result: 'failed', detail: terminal ? 'interrupted_verify_manual' : 'recovery_look_again' }
}

async function processOne(wo: Record<string, unknown>, opts: PublishOptions, recoveryOnly = false): Promise<PublishOutcome> {
  const id = String(wo['id'])
  const clientId = String(wo['client_id'])
  const attempts = Number(wo['publish_attempts'] ?? 0)
  const brief = (wo['brief'] ?? {}) as Record<string, unknown>
  const output = (wo['output'] ?? {}) as Record<string, unknown>

  if (isAssetOnly(brief)) {
    await markFailed(id, attempts, ASSET_ONLY_NOT_PUBLISHABLE, true)
    return { order_id: id, result: 'failed', detail: 'asset_only_not_publishable' }
  }

  // Re-check the approval receipt at the last server boundary before any
  // provider lookup/upload. This also quarantines legacy `approved` rows that
  // predate structured review checklists.
  const reviewRef = (wo['review_ref'] ?? {}) as Record<string, unknown>
  const humanChecklist = validateContentChecklist(reviewRef['checklist_human'], humanKeysForReviewRef(reviewRef), 'HUMAN')
  const autoChecklist = validateContentChecklist(output['quality_checklist_auto'], REEL_AUTO_CHECK_KEYS, 'AUTO')
  if (!humanChecklist.ok || !autoChecklist.ok || !checklistPasses(humanChecklist.items) || !checklistPasses(autoChecklist.items)) {
    await markFailed(id, attempts, 'approval checklist missing, incomplete, failed, or not measured', true)
    return { order_id: id, result: 'failed', detail: 'approval_checklist_incomplete' }
  }

  // Only a live publish shows the reel to the public; drafts stay private. The consent gate is shared with
  // the weekly loop and the go-public precheck (lib/factory/talent-consent.ts). The catalog fact re-check
  // runs later, after the idempotency recovery (a reel that is already public must still be recorded).
  if (!opts.draft) {
    const consent = consentVerdict({ brief, output, use: 'facebook_organic' })
    if (!consent.ok) {
      await markFailed(id, attempts, `出镜授权不满足:${CONSENT_REASON_ZH[consent.reason]}`, true)
      return { order_id: id, result: 'failed', detail: 'consent_blocked' }
    }
  }
  const factOrder = { id, client_id: clientId, brief, output }

  const target = await resolveTarget(clientId)
  if (!target) {
    await markFailed(id, attempts, '未配置 publish_target(缺配置绝不猜/误发)')
    return { order_id: id, result: 'failed', detail: 'no_publish_target' }
  }
  const adapter = ADAPTERS[target.platform]
  if (!adapter) {
    await markFailed(id, attempts, `平台 ${target.platform} 适配器未实现(P0.1a 只 facebook)`)
    return { order_id: id, result: 'failed', detail: 'no_adapter' }
  }

  // 本地幂等锚(魏征 B9 防双发):本工单之前已 start 过(published_ref 里有 video_id)→ 说明上次发到一半崩了。
  // **绝不盲目重发**:按这个视频号直接问 Meta(recoverStarted),确认属于本页且带本工单标记 → 按读回记草稿/公开;
  // 查询出错 → 留 Meta 原话稍后再查;对不上 → 交人工。宁可不发,不双发。
  const priorRef = (wo['published_ref'] ?? null) as Record<string, unknown> | null
  const angleOf = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
  const label = angleOf(brief['angle']) || angleOf(wo['angle']) || target.expect_brand || 'Reel'
  const copy = (brief['copy'] ?? {}) as Record<string, unknown>
  const endcard = (copy['endcard'] ?? {}) as Record<string, unknown>
  const firstComment = buildReelFirstComment(endcard, id)
  if (!firstComment) {
    await markFailed(id, attempts, '首评 CTA 或 HTTPS 追踪链接无效', true)
    return { order_id: id, result: 'failed', detail: 'invalid_first_comment' }
  }
  const caption = buildReelPostCaption(copy)
  // Check both strings before an idempotency recovery can add the first comment
  // to a Reel that was already started in a previous attempt.
  const redlineErr = await scanPublishCaption(clientId, wo['master_brief_id'], `${caption}\n${firstComment.text}`)
  if (redlineErr) {
    await markFailed(id, attempts, redlineErr, true)
    return { order_id: id, result: 'failed', detail: 'redline_hit' }
  }

  // 同一条工单任何情况下都不许第二次上传:只要本地留着视频号(不论 provisional 与否),一律走恢复,绝不往下走到上传。
  const anchoredId = anchoredVideoId(priorRef)
  if (anchoredId) {
    return recoverStartedOrder({
      id, clientId, label, attempts, opts, adapter, target, videoId: anchoredId, firstCommentText: firstComment.text, factOrder,
    })
  }
  if (recoveryOnly) {
    await markFailed(id, attempts, `${RECOVERY_PREFIX}本地没有视频号,不上传,请人工核对 Facebook 主页`, true)
    return { order_id: id, result: 'failed', detail: 'interrupted_verify_manual' }
  }

  // 幂等对账(防"发了没记上"重发):平台侧已存在本 wo → 补记回执,不重发
  try {
    const existing = await adapter.findExisting({ target, idempotencyTag: id })
    if (existing) {
      if (existing.video_state === 'PUBLISHED' && !opts.draft && adapter.ensureFirstComment && !existing.first_comment_id && await firstCommentStillTrue(id, factOrder)) {
        existing.first_comment_id = await adapter.ensureFirstComment({
          target, videoId: String(existing.video_id ?? existing.post_id), idempotencyTag: id, message: firstComment.text,
        })
      }
      return settleConfirmed(id, existing, clientId, label, attempts)
    }
  } catch (e) {
    // 对账失败不发(宁可不发也不冒双发风险)
    await markFailed(id, attempts, `幂等对账失败,保守不发: ${e instanceof Error ? e.message : e}`)
    return { order_id: id, result: 'failed', detail: 'reconcile_error' }
  }

  // 视频 URL:公开地址 + 校验
  const videoPath = typeof output['video_path'] === 'string' ? (output['video_path'] as string) : ''
  if (!videoPath) {
    await markFailed(id, attempts, '工单无 output.video_path')
    return { order_id: id, result: 'failed', detail: 'no_video' }
  }
  const videoUrl = `${PUBLIC_BASE()}/${videoPath}`
  const urlErr = await validateVideoUrl(videoUrl)
  if (urlErr) {
    await markFailed(id, attempts, urlErr)
    return { order_id: id, result: 'failed', detail: 'bad_video_url' }
  }

  if (!opts.draft) {
    const facts = await liveFactRecheck(factOrder)
    if (!facts.ok) {
      // Unreadable catalog = try again later; a real mismatch or a "needs a person" stays failed until the copy or catalog changes.
      await markFailed(id, attempts, facts.error, facts.status !== 503)
      return { order_id: id, result: 'failed', detail: 'fact_check_blocked' }
    }
  }

  // 发布(draft 由 opts 控制:首测=草稿不公开)
  let ref: PublishedRef
  try {
    ref = await adapter.publish({
      videoUrl,
      caption,
      firstComment: firstComment.text,
      target,
      idempotencyTag: id,
      draft: opts.draft,
      // 上传前把 video_id 落本地当幂等锚(魏征 B9):中途崩后重来靠它判断,不盲目重发
      onStarted: async (videoId) => {
        const { error } = await supabaseAdmin
          .from('content_work_orders')
          .update({
            published_ref: { provisional: true, platform: target.platform, page_id: target.page_id, video_id: videoId },
            updated_at: new Date().toISOString(),
          })
          .eq('id', id)
        // 锚没落下就不许继续:否则崩溃后重来既没有本地锚、平台侧又可能已有这条,等于盲发。
        if (error) throw new Error('幂等锚写入失败')
      },
    })
  } catch (e) {
    await markFailed(id, attempts, `发布失败: ${e instanceof Error ? e.message : e}`)
    return { order_id: id, result: 'failed', detail: 'publish_error' }
  }

  return settleConfirmed(id, ref, clientId, label, attempts)
}

/** Meta must say DRAFT or PUBLISHED. Anything else is a failure, not a publish. */
async function settleConfirmed(
  id: string,
  ref: PublishedRef,
  clientId: string,
  label: string,
  attempts: number,
): Promise<PublishOutcome> {
  if (ref.video_state !== 'PUBLISHED' && ref.video_state !== 'DRAFT') {
    await markFailed(id, attempts, 'Meta 没有确认这条 Reel 是已公开还是草稿', true)
    return { order_id: id, result: 'failed', detail: 'publish_state_unconfirmed' }
  }
  const receipt: PublishedRef = { ...ref, published_at: toUtcPublishedAt(ref.published_at) }
  await recordPublished(id, receipt, clientId, label)
  if (receipt.video_state === 'DRAFT') {
    return { order_id: id, result: 'drafted', detail: receipt.permalink ?? receipt.post_id }
  }
  // 发布信号只在真·PUBLISHED 上喊。best-effort,不阻塞返回。
  await emitReelPublishedEvent(id, receipt, clientId)
  return { order_id: id, result: 'published', detail: receipt.permalink ?? receipt.post_id }
}

// published_ref 硬事务 + 三落库尽力而为。回执已经是 Meta 确认过的 DRAFT 或 PUBLISHED。
// 工单 status 仍写 published:库里没有单独的草稿取值,转公开也要求 status=published 且 video_state=DRAFT。
// 「已公开」只认 video_state=PUBLISHED(三本账、发布信号、发后读数都看这一戳)。
async function recordPublished(
  id: string,
  ref: PublishedRef,
  clientId: string,
  label: string,
): Promise<void> {
  await supabaseAdmin
    .from('content_work_orders')
    .update({ status: 'published', published_ref: ref, reject_reason: null, next_retry_at: null, updated_at: new Date().toISOString() })
    .eq('id', id)
  // 三落库(fde_work_logs + execution_items + flywheel_actions)best-effort,不阻塞、失败可后补
  await writeThreeBooks(id, ref, clientId, label).catch((e) =>
    console.error(`[publish-worker] 三落库失败(片已发出,不回滚) ${id}: ${e instanceof Error ? e.message : e}`),
  )
}

/** Completed Reel projection shared by initial publish and promote receipts. No provider calls. */
export async function projectPublishedReelExecutionItem(input: {
  clientId: string
  existingItemId: string | null
  title: string
  description: string
}): Promise<string> {
  const nowIso = new Date().toISOString()
  if (input.existingItemId) {
    const { data, error } = await supabaseAdmin
      .from('execution_items')
      .update({ status: 'completed', completed_at: nowIso, updated_at: nowIso })
      .eq('id', input.existingItemId)
      .eq('client_id', input.clientId)
      .select('id')
    if (error) throw error
    if (!Array.isArray(data) || data.length !== 1) throw new Error('执行事项更新没有命中任何行')
    return input.existingItemId
  }
  const { data, error } = await supabaseAdmin
    .from('execution_items')
    .insert({
      client_id: input.clientId, title: input.title.slice(0, 200), description: input.description,
      dimension: 'social', status: 'completed', fix_type: 'me_auto', source: 'proactive_signal',
      completed_at: nowIso, created_at: nowIso, updated_at: nowIso,
    })
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (typeof data?.id !== 'string' || !data.id) throw new Error('执行事项创建后没有返回 id')
  return data.id
}

export function bookSummary(angle: string, channel: string, ref: PublishedRef): string {
  const where = ref.permalink ?? ref.post_id
  if (ref.video_state === 'PUBLISHED') {
    return `【社媒｜工厂自动发布】Reel「${angle}」已发到 ${channel}。${where}`
  }
  if (ref.video_state === 'DRAFT') {
    return `【社媒｜工厂自动发布】Reel「${angle}」草稿已上传到 ${channel}，未公开。${where}`
  }
  // settleConfirmed never books this state. The wording stays so a direct caller
  // still cannot say the Reel was sent when Meta did not confirm it.
  return `【社媒｜工厂自动发布】Reel「${angle}」已上传到 ${channel}，公开状态未确认。${where}`
}

// 三落库:CLAUDE.md 强约束——外部执行动作必落 fde_work_logs + execution_items + flywheel_actions + 归因链
export async function writeThreeBooks(
  id: string,
  ref: PublishedRef,
  clientId: string,
  angle: string,
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10)
  // Only a Meta-confirmed live Reel is a completed send. Draft and unknown are not.
  const isLive = ref.video_state === 'PUBLISHED'
  const execMode = 'in_house'
  const vendor = 'meta_graph' // channel (same label as reel-measurement adapter), not customer: client_id is already on every row

  const actionType = 'factory_reel_publish'
  const channel = vendor // 给人看的渠道名(待办/日志里显示);vendor 仍是机器标签

  // Each receipt is independent: a board failure must not suppress the work log.
  let execId: string | null = null
  // A draft still writes the flywheel row so the promote-to-public step can find it.
  if (isLive) {
    try {
      execId = await projectPublishedReelExecutionItem({
        clientId, existingItemId: null,
        title: `【社媒 ${today}】工厂自动发布 Reel — ${angle}`,
        description: `工厂自动发布 Reel「${angle}」→ ${channel}(${ref.permalink ?? ref.post_id})`,
      })
    } catch (error) {
      const message = error && typeof error === 'object' && 'message' in error ? error.message : error
      console.error(`[publish-worker] execution_items 落库失败 ${id}: ${sanitizeFailReason(String(message))}`)
    }
  }
  {
    const { error } = await supabaseAdmin.from('flywheel_actions').insert({
      client_id: clientId,
      flywheel: 'social',
      action_type: actionType,
      execution_mode: execMode,
      vendor,
      payload: { work_order_id: id, ...ref },
      expected_metric: 'reel_plays',
      expected_delta: null,
      execution_item_id: execId,
    })
    if (error) console.error(`[publish-worker] flywheel_actions 落库失败 ${id}: ${error.message}`)
  }
  {
    const summary = bookSummary(angle, channel, ref)
    const { error } = await supabaseAdmin.from('fde_work_logs').insert({
      client_id: clientId,
      log_date: today,
      summary,
      author_email: 'factory@magicengine.com.au',
    })
    if (error) console.error(`[publish-worker] fde_work_logs 落库失败 ${id}: ${error.message}`)
  }
}

// ── 发布信号(me/factory.reel.published):发完喊一声给下游自动建广告 ──────────────
//
// 落点约束(魏征 B 复审):
//  - 只在真·PUBLISHED 的 facebook Reel 上 emit —— 草稿不可 promote 成广告,绝不通知下游。
//    靠 published_ref.video_state 戳区分(adapter 发布时盖),而不是 status='published'
//    (草稿也会走到 status='published')。
//  - best-effort:片已发出,事件失败绝不回滚(回滚会致重发)。失败留待 reconcile 补发。
//  - 幂等 id 固定(work_order+video):正常路径与补发路径撞车,Inngest 只算一次。
//  - 恢复/补记路径(findExisting)video_state=undefined → 不喊(来路不明,宁可不喊)。
async function emitReelPublishedEvent(
  workOrderId: string,
  ref: PublishedRef,
  clientId: string,
): Promise<void> {
  if (ref.platform !== 'facebook' || ref.video_state !== 'PUBLISHED') return
  if (ref.event_ids && ref.event_ids.length > 0) return // 已喊过,幂等短路
  if (!ref.video_id || !ref.page_id) {
    await recordReelContractFailure(supabaseAdmin, {
      clientId,
      workOrderId,
      reason: missingReelSignalFields(ref),
    })
    return
  }

  try {
    const nowIso = new Date().toISOString()
    const event = buildReelPublishedEvent({
      workOrderId,
      clientId,
      pageId: ref.page_id,
      videoId: ref.video_id,
      permalink: ref.permalink,
      publishedAt: ref.published_at,
      requestId: randomUUID(),
      createdAt: nowIso,
    })
    const sent = await sendInngestEvent<Record<string, unknown>>(event)
    // 回执落回 published_ref.event_ids —— 补发对账靠它判断"喊过没"
    const nextRef: PublishedRef = { ...ref, event_ids: sent.event_ids }
    await supabaseAdmin
      .from('content_work_orders')
      .update({ published_ref: nextRef, updated_at: nowIso })
      .eq('id', workOrderId)
  } catch (e) {
    const contract = e instanceof ZodError ? reasonFromZod(e) : null
    if (contract) {
      await recordReelContractFailure(supabaseAdmin, { clientId, workOrderId, reason: contract })
    }
    const detail = contract ?? (e instanceof Error ? e.message : e)
    console.error(`[publish-worker] 发布信号 emit 失败(片已发出,待补发对账重发) ${workOrderId}: ${detail}`)
  }
}

// ── 补发对账(堵 fail-silent,子牙+魏征双列必做):已 PUBLISHED 但信号没喊成的 Reel 重发 ──
//
// 为什么非补不可:emit 是 best-effort,一旦 Inngest 那一下失败,下游永远收不到"发了"→
// 永远不建广告,且是静默的。这里每轮开工前扫最近几条已发但 event_ids 空的,补喊。
// 只补真·PUBLISHED(video_state 戳),草稿绝不补喊。幂等 id 固定,补喊不会双发。
export async function reconcileMissingReelEvents(limit = 25): Promise<void> {
  // DB 层先收窄到"真·PUBLISHED 的 facebook Reel"(->> 文本过滤,PostgREST 稳),
  // 再放宽窗口到 25 —— 一条持续 emit 失败的行 updated_at 不刷新,会被新片挤下去;
  // 收窄+放宽后,要挤出窗口得同一轮内冒出 25 条更新的 facebook PUBLISHED reel(worker 一轮
  // 只发 1 条,不可能)。理想是直接 `event_ids IS NULL` 过滤,但那要 jsonb null 过滤,
  // 语法脆且 build 抓不到,先用这个稳的口径 + 内存兜底(见下 event_ids 判空)。backlog 记账。
  const { data: rows } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, client_id, published_ref')
    .eq('status', 'published')
    .eq('published_ref->>platform', 'facebook')
    .eq('published_ref->>video_state', 'PUBLISHED')
    .order('updated_at', { ascending: false })
    .limit(limit)
  if (!Array.isArray(rows)) return
  for (const row of rows) {
    const ref = (row.published_ref ?? null) as PublishedRef | null
    if (!ref || ref.platform !== 'facebook' || ref.video_state !== 'PUBLISHED') continue
    if (ref.event_ids && ref.event_ids.length > 0) continue
    await emitReelPublishedEvent(String(row.id), ref, String(row.client_id))
  }
}

/** cron 入口:一轮领 + 发一条(FB 视频上传慢,一次 1 条防超时)。返回本轮结果。
 *  补发对账(reconcileMissingReelEvents)由 cron 路由单独调,不塞这里 —— 领单查询与
 *  对账查询共用一张表,混在同一函数里会互相干扰(且脆的集成测试也难分辨)。 */
export async function runPublishWorker(opts: PublishOptions): Promise<PublishOutcome> {
  const claim = await claimOne(opts.workerId)
  if (!claim) return { order_id: '', result: 'no_candidate' }
  const wo = claim.row
  try {
    return await processOne(wo, opts, claim.recoveryOnly)
  } catch (e) {
    // 兜底:processOne 内部已按分支 markFailed;这里防漏网异常把工单卡死在 publishing
    const id = String(wo['id'])
    await markFailed(id, Number(wo['publish_attempts'] ?? 0), `未捕获异常: ${e instanceof Error ? e.message : e}`)
    return { order_id: id, result: 'failed', detail: 'uncaught' }
  }
}
