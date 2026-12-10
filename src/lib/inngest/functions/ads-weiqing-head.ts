/**
 * 卫青 · 主脑早报：每天新西兰早上 07:40（07:15 自测之后、PM 08:00 之前），对配置了的客户
 * 读当月目标进度 + 巡察已有发现，排今天最值得做的 1–3 件事，推给 ME 自己人的 Telegram。
 * 设计：docs/specs/2026-12-05-ads-weiqing-head-v1.md。
 *
 * 🔴 早报本身只提议。客户框明写「框里的事 AI 自己做」时（PM 2026-12-08「开工」），主脑把排好的建议里
 *    「花钱没结果 → 停组」「成本连续偏高 → 组预算减两成」交给内核（`submitFrameAct`，只这两种），
 *    放不放行由内核按客户框信封定；加钱、挪钱、新素材、新受众照旧只提议。手动演练只挑不交。
 * 🔴 不给客户或客人发东西、不改目标卡和任何开关。
 * 🔴 不发 `ads.diagnostics.completed_for_client`（那是自动暂停的叫醒铃）。
 * 决定记录写在 cron_run_logs（job_name = ads-weiqing-head）的 summary 里，没有新表。
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, cronRunIdFromInngestRun, finishCronRunIfOpen, startCronRunWithId } from '@/lib/cron/run-logger'
import { supabaseAdmin } from '@/lib/supabase'
import { deliverEarlyWarningTelegram } from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { OPS_CHAT_IDS_ENV, readOpsChatIds } from '@/lib/ads-line-selftest/line'
import { loadHeadFacts } from '@/lib/ads-strategy/agents/weiqing-head/facts'
import { anthropicHeadCaller } from '@/lib/ads-strategy/agents/weiqing-head/model'
import { HEAD_SUBJECT, runHeadRound, type HeadDeps, type HeadRequest } from '@/lib/ads-strategy/agents/weiqing-head/run'
import { loadLiveAdsets } from '@/lib/ads-strategy/agents/weiqing-head/act-live'
import { submitFrameAct } from '@/lib/action-submission/ads-frame-act'
import { createKernel } from '@/lib/kernel'
import { ADS_WEIQING_HEAD_REQUESTED, type AdsWeiqingHeadRequestedData } from '../ads-events'

export const ADS_WEIQING_HEAD_FUNCTION_ID = `${CLOUD_FN_PREFIX}ads-weiqing-head`
export const ADS_WEIQING_HEAD_JOB = 'ads-weiqing-head'
/** 每天新西兰 07:40。登记表里抄这一条、去掉 TZ 前缀。 */
export const ADS_WEIQING_HEAD_CRON = 'TZ=Pacific/Auckland 40 7 * * *'

/** Inngest 定时器叫醒时的事件名。只有它算「定时」。 */
export const SCHEDULED_TIMER_EVENT = 'inngest/scheduled.timer'

/** 推给 ME 自己人（只认 ADS_ALERT_OPS_CHAT_IDS 里的对话编号，不读任何客户设置）。 */
function sendToOps(text: string) {
  return deliverEarlyWarningTelegram(readOpsChatIds(process.env[OPS_CHAT_IDS_ENV]), text)
}

export function createHeadDeps(): HeadDeps {
  return {
    startRun: (id) => startCronRunWithId(ADS_WEIQING_HEAD_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(ADS_WEIQING_HEAD_JOB, id, startedAtMs).finish(opts),
    loadFacts: (clientId, now) => loadHeadFacts(supabaseAdmin, clientId, now),
    modelCaller: anthropicHeadCaller,
    send: sendToOps,
    now: () => new Date(),
    act: {
      loadLive: (clientId, now) => loadLiveAdsets(supabaseAdmin, clientId, now),
      // 内核每件现建：handler 里初始化，不在模块顶层
      submit: (req) => submitFrameAct(createKernel(supabaseAdmin), req),
    },
  }
}

/**
 * 定时叫醒 = 真推。手动叫醒（`ads.weiqing_head.requested` 或后台 Invoke）默认只演练，
 * 只有明写 `dry_run: false` 才真推——写成 "true"、"yes"、漏写，都不会误推到 PM 手机上。
 */
export function requestFromEvent(event: { name: string; data?: unknown }): HeadRequest {
  if (event.name === SCHEDULED_TIMER_EVENT) return { trigger: 'cron', dryRun: false }
  const data = (event.data ?? {}) as AdsWeiqingHeadRequestedData
  return { trigger: 'manual', dryRun: data.dry_run !== false }
}

/** 重跑也不行：给 PM 推一行「今天早报没出来」，收口自己这一轮的运行记录（记失败，「自动任务体检」会看见）。 */
export async function handleHeadFailure(
  input: { runId: string | null; message: string; failedAt: Date; dryRun?: boolean },
  tools: { closeRun: typeof finishCronRunIfOpen; notify: (text: string) => Promise<unknown> } = { closeRun: finishCronRunIfOpen, notify: sendToOps },
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  const short = input.message.replace(/\s+/g, ' ').trim().slice(0, 150) || '没留原因'
  // 演练失败不推：PM 手机上不该出现一条「今天没出来」，那天的正式早报可能好好的
  if (!input.dryRun) {
    try {
      // 不写「广告没动」：失败可能出在交单给内核之后，改没改到广告上要看内核的执行记录
      await tools.notify(`${HEAD_SUBJECT}：今天没出来（早报自己出了问题）——${short}。这一轮有没有改到广告上，以客户健康页「自动处理记录」为准。`)
    } catch (err) {
      console.error('[ads-weiqing-head] failure line not delivered', err instanceof Error ? err.message : String(err))
    }
  }
  if (!input.runId) {
    console.error('[ads-weiqing-head] onFailure without run_id', input.message)
    return 'no_run_id'
  }
  return tools.closeRun(
    ADS_WEIQING_HEAD_JOB,
    cronRunIdFromInngestRun(input.runId),
    { processed: 0, completed: 0, failed: 1, error: `retries exhausted: ${input.message}`.slice(0, 500) },
    input.failedAt,
  )
}

export const adsWeiqingHead = inngest.createFunction(
  {
    id: ADS_WEIQING_HEAD_FUNCTION_ID,
    name: 'Ads head (Weiqing): rank today\'s 1-3 ads actions against the month goal, act inside the client frame (pause / cut only), push to ME Telegram',
    // 同一时间只许跑一轮：手动试跑撞上定时那轮时，后来的直接跳过，不重复推、不重复花模型的钱。
    singleton: { mode: 'skip' },
    retries: 1,
    onFailure: async ({ event, error }) => {
      const failedAt = 'ts' in event && typeof event.ts === 'number' ? new Date(event.ts) : new Date()
      const original = (event.data as { event?: { name?: unknown; data?: unknown } }).event
      await handleHeadFailure({
        runId: typeof event.data.run_id === 'string' ? event.data.run_id : null,
        message: error?.message || 'unknown error',
        failedAt,
        dryRun: original && typeof original.name === 'string' ? requestFromEvent({ name: original.name, data: original.data }).dryRun : false,
      })
    },
  },
  [{ cron: ADS_WEIQING_HEAD_CRON }, { event: ADS_WEIQING_HEAD_REQUESTED }],
  async ({ event, step, runId }) =>
    runHeadRound(
      // 每一步的返回值都是纯数据（没有 Date / 函数），序列化前后同形，这里按 T 用。
      { run: <T,>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
      createHeadDeps(),
      runId,
      requestFromEvent({ name: event.name, data: event.data }),
    ),
)
