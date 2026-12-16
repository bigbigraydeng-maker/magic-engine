/**
 * 每天新西兰 06:50：把开着每周社媒循环、YouTube 频道绑好且授权有效的客户，下一张周卡上还没有 YouTube 私享版的片，
 * 排进私享上传（`youtube.staging.requested`）。这样 PM 在周卡点「同意这一周」之前，片子已经传好私享版，
 * 本机定时窗口可以先在 YouTube 工作室挂好纪录片。
 *
 * 时间：每周出稿 06:30 之后、社媒总管消息（social-line-selftest）07:25 之前。
 * 🔴 只排私享上传：上传前照旧过固定检查和纪录片匹配（不过就不传、写回执），只传私享、读回核对；
 *    不公开、不发帖、不给客户发东西。公开只认人在周卡上点。
 * 🔴 每次最多排 4 条（YouTube 每天上传额度大约够 6 条），每条片每个新西兰日期最多排一次。
 * 关掉：Render 上设 YOUTUBE_AUTO_STAGE=off，会写一行 disabled 回执，什么都不读、不排。
 *
 * 回执写在 cron_run_logs（job_name = youtube-auto-stage）的 summary 里，没有新表。
 * 部署后正式环境启动约 30 秒后 src/instrumentation.ts 会自动登记（src/lib/inngest/sync-on-boot.ts）。
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, cronRunIdFromInngestRun, finishCronRunIfOpen, startCronRunWithId } from '@/lib/cron/run-logger'
import { supabaseAdmin } from '@/lib/supabase'
import { loadTargetWeekReels } from '@/lib/social/week-pack/load'
import { listWeeklyLoopClients } from '@/lib/social/weekly-loop/run-deps'
import { YOUTUBE_AUTO_STAGE_REQUESTED } from '@/lib/youtube-publish/auto-stage'
import { runAutoStageRound, type AutoStageDeps, type AutoStageRequest } from '@/lib/youtube-publish/auto-stage-run'
import { readYouTubeOutlet } from '@/lib/youtube-publish/outlet'
import { receiptFactsFor } from '@/lib/youtube-publish/store'

export const YOUTUBE_AUTO_STAGE_FUNCTION_ID = `${CLOUD_FN_PREFIX}youtube-auto-stage`
export const YOUTUBE_AUTO_STAGE_JOB = 'youtube-auto-stage'
/** 每天新西兰 06:50（每周出稿 06:30 之后，社媒总管 07:25 之前）。登记表里抄这一条、去掉 TZ 前缀。 */
export const YOUTUBE_AUTO_STAGE_CRON = 'TZ=Pacific/Auckland 50 6 * * *'
export const SCHEDULED_TIMER_EVENT = 'inngest/scheduled.timer'

/** 只读这一个开关（不传整个环境变量表，测试里不用凑别的变量）。 */
export interface AutoStageEnv {
  YOUTUBE_AUTO_STAGE?: string
}

const liveEnv = (): AutoStageEnv => ({ YOUTUBE_AUTO_STAGE: process.env.YOUTUBE_AUTO_STAGE })

export function autoStageEnabled(env: AutoStageEnv = liveEnv()): boolean {
  return (env.YOUTUBE_AUTO_STAGE ?? '').trim().toLowerCase() !== 'off'
}

/** 定时叫醒 = 真排；手动叫醒看 data.dry_run。 */
export function requestFromEvent(event: { name: string; data?: unknown }, env: AutoStageEnv = liveEnv()): AutoStageRequest {
  const enabled = autoStageEnabled(env)
  if (event.name === SCHEDULED_TIMER_EVENT) return { trigger: 'cron', dryRun: false, enabled }
  const data = (event.data ?? {}) as { dry_run?: unknown }
  return { trigger: 'manual', dryRun: data.dry_run === true, enabled }
}

export function createAutoStageDeps(): AutoStageDeps {
  return {
    startRun: (id) => startCronRunWithId(YOUTUBE_AUTO_STAGE_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(YOUTUBE_AUTO_STAGE_JOB, id, startedAtMs).finish(opts),
    listClients: async () => (await listWeeklyLoopClients(supabaseAdmin)).map((c) => c.id),
    outlet: (clientId) => readYouTubeOutlet(clientId),
    weekFilms: async (clientId, now) => {
      const { reels } = await loadTargetWeekReels(supabaseAdmin, clientId, now)
      if (reels.read_state !== 'ok') return 'unread'
      return reels.items.map((r) => ({ workOrderId: r.work_order_id, title: r.title }))
    },
    receipts: (clientId, ids) => receiptFactsFor(clientId, ids),
    now: () => new Date(),
  }
}

export const youtubeAutoStage = inngest.createFunction(
  {
    id: YOUTUBE_AUTO_STAGE_FUNCTION_ID,
    name: 'YouTube auto-stage: queue a private upload for week-card films that have no private copy yet',
    // 同一时间只许跑一轮：定时和手动撞在一起时后来的那轮跳过，不会把同一条排两次。
    singleton: { mode: 'skip' },
    // 不重跑：读失败的客户已记在回执里，第二天早上会再看一遍；重跑只会多写一行运行记录。
    retries: 0,
    // 读客户名单就失败（整轮没跑完）：只收口自己这一轮的运行记录、记失败，不推任何消息（第二天社媒总管会看到今天没排）。
    onFailure: async ({ event, error }) => {
      const runId = typeof event.data.run_id === 'string' ? event.data.run_id : null
      if (!runId) return
      await finishCronRunIfOpen(
        YOUTUBE_AUTO_STAGE_JOB,
        cronRunIdFromInngestRun(runId),
        { processed: 0, completed: 0, failed: 1, error: `round failed: ${error?.message ?? 'unknown'}`.slice(0, 500) },
        new Date(),
      )
    },
  },
  [{ cron: YOUTUBE_AUTO_STAGE_CRON }, { event: YOUTUBE_AUTO_STAGE_REQUESTED }],
  async ({ event, step, runId }) =>
    runAutoStageRound(
      {
        run: <T,>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T>,
        sendEvent: (id, events) => step.sendEvent(id, events),
      },
      createAutoStageDeps(),
      runId,
      requestFromEvent({ name: event.name, data: event.data }),
    ),
)
