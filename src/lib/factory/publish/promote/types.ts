// Reel 授权后单条转公开(受控动作)— 共享类型与端口。
// 设计稿:docs/specs/2026-10-18-reel-promote-to-public-design-v0.2.md
// 平台共享:不含客户名/工单 id;所有外部依赖(库、Meta、红线闸、时钟)走端口,便于不碰真账号地完整试跑。

import type { SocialFactSource } from '@/lib/social/weekly-loop/fact-aliases'
import type { PublishTarget, PublishedRef } from '../../types'
import type { FactRecheckSummary } from './fact-recheck'

/** 流量记录(flywheel_actions, action_type='factory_reel_publish')。 */
export interface TrafficRow {
  id: string
  client_id: string
  /** 草稿期若已建过执行事项则有值(PR 2817 之后草稿期不再建,为 null)。 */
  execution_item_id?: string | null
  payload: Record<string, unknown>
}

export interface PromoteOrder {
  id: string
  client_id: string
  status: string
  master_brief_id: string | null
  brief: Record<string, unknown>
  output: Record<string, unknown>
  review_ref: Record<string, unknown>
  published_ref: Record<string, unknown>
  updated_at: string
}

export type AuthorizationStatus = 'claimed' | 'consumed' | 'failed' | 'meta_published_db_pending'

export interface PromoteAuthorization {
  authorized_by: string
  authorized_at: string
  work_order_id: string
  video_id: string
  page_id: string
  fingerprint: string
  /** 工单侧 promote_request_id 指向它:标识「这次转公开」。 */
  request_id: string
  /** 栅栏:每次抢占换新值,之后所有写入都要核对它仍是自己,被别的请求接管就中止。 */
  attempt_id: string
  status: AuthorizationStatus
  claimed_at: string
  promote_called_at?: string
  published_at?: string
  published_at_estimated?: boolean
  late_backfill?: boolean
  first_comment_status?: 'ok' | 'failed'
  post_publish_redline_hit?: string
  fail_reason?: string
  /** Facebook answered the go-public call with this error, but a read-back showed the reel public. */
  recovered_from_error?: string
  /** The last attempt got an error and nobody could tell whether the reel went public. Cleared by the next outcome. */
  outcome_unknown?: true
  needs_attention?: boolean
  /** 「Reel 已公开」两笔回执(工作日志 + 执行事项)的去重标记:已为该工单写过。 */
  books_work_order_id?: string
  /** 两笔回执都写成功的时间;有占位却无此值 = 没写全。 */
  books_written_at?: string
  /** 两笔回执写入失败的人话原因(不回滚公开,只让回执标 needs_attention)。 */
  books_error?: string
}

export interface PreviewSlot {
  token_hash: string
  work_order_id: string
  fingerprint: string
  expires_at: string
  used: boolean
}

/** 数据端口:库的读写。casPayload 返回 true = 命中且仅命中 1 行。 */
export interface PromoteStore {
  loadOrder(id: string): Promise<PromoteOrder | null>
  /** 该工单名下全部 factory_reel_publish 流量记录(按 work_order_id + client_id + action_type)。 */
  loadTrafficRows(orderId: string, clientId: string): Promise<TrafficRow[]>
  loadTrafficRow(id: string, clientId: string): Promise<TrafficRow | null>
  /** 版本号乐观锁:expectedRev=null 表示 payload 里还没有 promote_rev。 */
  casPayload(id: string, clientId: string, expectedRev: string | null, nextPayload: Record<string, unknown>): Promise<boolean>
  /** 按 updated_at 比对写 published_ref(且 status 必须仍是 published);true = 命中 1 行。 */
  writeOrderPublishedRef(id: string, expectedUpdatedAt: string, nextRef: Record<string, unknown>): Promise<boolean>
}

export interface MetaReelView {
  published: boolean
  /** Set when Meta answered without a readable `published` field: `published: false` then proves nothing. */
  publishedUnconfirmed?: true
  /** 视频所属主页 id;Meta 不返回 = null(动作会拒绝)。 */
  fromId: string | null
  description: string
  updatedTime: string | null
  permalink: string | null
}

export class PromoteMetaError extends Error {
  /** accepted_not_public: Facebook took the go-public call, yet no read shows the reel public. */
  constructor(public readonly kind: 'video_missing' | 'accepted_not_public' | 'other', message: string) {
    super(message)
    this.name = 'PromoteMetaError'
  }
}

/** Meta 端口。 */
export interface PromoteMeta {
  readReel(target: PublishTarget, videoId: string): Promise<MetaReelView>
  promote(target: PublishTarget, videoId: string): Promise<PublishedRef>
  ensureFirstComment(args: { target: PublishTarget; videoId: string; idempotencyTag: string; message: string }): Promise<string>
}

/** 公开后的回执类写入端口(失败不回滚公开)。 */
export interface PromoteBooks {
  /** 草稿期已有执行事项 -> 标 completed;没有 -> 新建 completed 并回挂到流量记录。 */
  completeExecutionItem(a: { clientId: string; rowId: string; existingItemId: string | null; title: string; description: string }): Promise<void>
  writeWorkLog(a: { clientId: string; summary: string }): Promise<void>
}

/** One claimed go-public of one film: who and when (the claim time), and the Facebook request it belongs to. */
export interface PromoteClick {
  clientId: string
  workOrderId: string
  /** The Facebook side's request id for this claim; the YouTube side uses it as its click id. */
  requestId: string
  by: string
  at: string
}

/** The week card's 「同意这一周」 that also nodded YouTube for this film (PM 2026-12-07 「跟」), as recorded on its grant. */
export interface WeekCardNod {
  weekCardRunId: string
  approvedBy: string
  /** ISO time the week card was clicked (the grant's authorized_at). */
  approvedAt: string
}

/** A scheduled go-public that really turned the film public on Facebook; `at` is the run's claim time. */
export interface ScheduledRun extends PromoteClick {
  /** The week card's nod for YouTube, or null when the grant carries none (YouTube then does not follow). */
  weekCard: WeekCardNod | null
}

/**
 * The YouTube Shorts outlet, as the promote action sees it. Optional: absent = the action never touches YouTube.
 * Implementations resolve and never reject; whatever happens on YouTube is written into a YouTube receipt.
 * The action calls it AFTER the Facebook side has run and ignores the outcome, so it can never change Facebook's result.
 */
export interface PromoteYouTube {
  /** A person confirmed and this film's authorization was claimed: queue YouTube once for this click. */
  personConfirmed(click: PromoteClick): Promise<void>
  /**
   * A scheduled go-public ran at its hour. With the week card's nod on the grant: queue YouTube once for this run.
   * Without it: YouTube does not follow, only a receipt says why.
   */
  scheduledRan(run: ScheduledRun): Promise<void>
}

export interface PromoteDeps {
  store: PromoteStore
  books: PromoteBooks
  meta: PromoteMeta
  resolveTarget(clientId: string): Promise<PublishTarget | null>
  /** 红线闸:返回 null = 放行,字符串 = 拦截原因(fail-closed)。 */
  scanRedline(clientId: string, masterBriefId: string, text: string): Promise<string | null>
  /** Published tour catalog for the pre-publish fact re-check (same loader as the weekly loop). */
  loadFactSource(clientId: string, today: string): Promise<SocialFactSource>
  now(): Date
  uuid(): string
  /** 加密级随机令牌(明文只回给点预览的管理员)。 */
  randomToken(): string
  /** 需要人看的异常:首版写日志 + 回执 needs_attention,不接今日待办(见 PR 正文)。 */
  alert(message: string): void
  /** YouTube Shorts 出口(可选;没配 = 不碰 YouTube)。 */
  youtube?: PromoteYouTube
}

export interface PromoteInput {
  orderId: string
  adminEmail: string
  confirm: boolean
  previewToken?: string
}

export type PromoteResult =
  | { ok: true; kind: 'preview'; data: PreviewData }
  | { ok: true; kind: 'promoted' | 'synced'; data: PromotedData }
  | { ok: false; status: number; error: string; data?: Record<string, unknown> }

export interface PreviewData {
  preview_token: string
  expires_at: string
  mode: 'promote' | 'sync_only' | 'comment_only'
  page_id: string
  video_id: string
  caption: string
  first_comment: string
  checklist_passed_at: string | null
  fact_check?: FactRecheckSummary
}

export interface PromotedData {
  video_id: string
  published_at: string
  published_at_estimated: boolean
  permalink: string | null
  first_comment_status: 'ok' | 'failed'
  request_id: string
}

export const PREVIEW_TTL_MS = 5 * 60 * 1000
export const CLAIM_LEASE_MS = 5 * 60 * 1000
export const TRAFFIC_ACTION_TYPE = 'factory_reel_publish'
