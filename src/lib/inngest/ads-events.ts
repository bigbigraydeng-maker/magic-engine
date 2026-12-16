/**
 * 广告支柱的 Inngest 事件名（WP3，spec docs/specs/2026-09-25-ads-impact-wp3-design-v1.md §2.3 / §4.4）。
 * 仓库惯例是点分 `<域>.<对象>.<动词>`。事件只当叫醒铃：payload 只带 client_id，消费者一律回库读当前值。
 */

/** Settings 面板改了 autonomy_mode（或每日 reconcile）→ 同步 worker 把意向翻译进 Kernel 策略表。 */
export const ADS_AUTONOMY_MODE_CHANGED = 'ads.autonomy_mode.changed'

/** 信封放宽（autonomy_mode / daily_budget_cap_cents 变化）→ 3.1b 的 denied 恢复消费；本 WP 只发不收。 */
export const ADS_AUTONOMY_ENVELOPE_RELAXED = 'ads.autonomy_envelope.relaxed'

/** A human-submitted campaign-level budget decrease is ready for durable execution. */
export const ADS_CAMPAIGN_BUDGET_DECREASE_REQUESTED = 'ads.campaign_budget.decrease_requested'

/** An O1 budget increase was explicitly approved and is ready for execution. */
export const ADS_O1_BUDGET_SCALE_APPROVED = 'ads.o1_budget_scale.approved'

export interface AdsClientEventData {
  readonly client_id: string
}

/** 幂等事件 id（spec §4.4 / §4.10）：同一个 updated_at 的重复事件 Inngest 24h 内去重。 */
export function adsAutonomySyncEventId(clientId: string, sourceUpdatedAt: string): string {
  return `autonomy_sync:${clientId}:${sourceUpdatedAt}`
}

// ─── 开投前「追踪与环境就绪」检查（docs/specs/2026-10-19-ads-tracking-preflight-workflow.md §3）──────────

/**
 * 请求一次开投前追踪检查（人手触发，或开投前 T-24h / T-2h 的定时叫醒）。
 * payload 见 AdsTrackingPreflightRequestedData：不带 client_id = 所有配置了追踪检查的客户。
 * 🔴 只读检查：不发布、不扣费、不外发。
 */
export const ADS_TRACKING_PREFLIGHT_REQUESTED = 'ads.tracking_preflight.requested'

/** 一个客户查完的机器可读回执（事件 id = 回执 request_id，同一份回执重试时不会重复发出）。 */
export const ADS_TRACKING_PREFLIGHT_CHECKED = 'ads.tracking_preflight.checked'

/** 开投后读回（T+1h / T+24h）。开投时刻只有点开投的那一刻才知道，所以由开投动作或人手发出。 */
export const ADS_TRACKING_POSTLAUNCH_REQUESTED = 'ads.tracking_postlaunch.requested'

export interface AdsTrackingPreflightRequestedData {
  readonly client_id?: string
  /** 谁叫醒的 / 为什么，例如 'T-24h'、'manual'；只进日志，不影响检查内容 */
  readonly reason?: string
}

export interface AdsTrackingPostLaunchRequestedData {
  readonly client_id: string
  readonly phase: 't1h' | 't24h'
  /** 开投时刻（ISO） */
  readonly launched_at: string
}

// ─── 广告线六站自测（docs/specs/2026-12-04-ads-line-six-station-exam.md）────────────────────────

/**
 * 手动叫醒一轮自测（定时之外，例如部署后当场试跑）。只对演示旅行社跑；`dry_run: true` 不推 Telegram。
 * 🔴 不调广告平台、不给任何客户或客人发东西。
 */
export const ADS_LINE_SELFTEST_REQUESTED = 'ads.line_selftest.requested'

export interface AdsLineSelftestRequestedData {
  readonly dry_run?: boolean
  /** 谁叫醒的 / 为什么；只进日志 */
  readonly reason?: string
}

// ─── 卫青 · 主脑每天早报（docs/specs/2026-12-05-ads-weiqing-head-v1.md）─────────────────────────

/**
 * 手动叫醒一轮主脑早报（定时之外，例如部署后当场试跑）。`dry_run: true` 照样读数、调模型、拼消息，只是不推 Telegram。
 * 🔴 只提议：不动任何广告、不向内核提交动作、不调广告平台、不给客户发东西。
 */
export const ADS_WEIQING_HEAD_REQUESTED = 'ads.weiqing_head.requested'

export interface AdsWeiqingHeadRequestedData {
  /** 默认演练（不推送）；只有写 false 才真推 */
  readonly dry_run?: boolean
  /** 谁叫醒的 / 为什么；只进日志 */
  readonly reason?: string
}

// ─── 框内自动开投（docs/specs/2026-12-11-ads-frame-auto-launch-v0.md，PM 2026-12-10「直接投」）──────────

/** 框内起草入口把一条全新的暂停草稿建好了 → 审核 agent 开审，PASS 才开投。dry_run: true 只审不开。 */
export const ADS_FRAME_DRAFT_BUILT = 'ads.frame_draft.built'

/** 框内自动开投读回在投 → 数据 agent 第 1 / 3 / 7 天抓数。 */
export const ADS_FRAME_LAUNCH_LIVE = 'ads.frame_launch.live'

export interface AdsFrameDraftBuiltData {
  readonly client_id: string
  readonly draft_action_id: string
  readonly dry_run?: boolean
}

export interface AdsFrameLaunchLiveData {
  readonly client_id: string
  readonly draft_action_id: string
  readonly launched_at: string
}
