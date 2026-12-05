/**
 * 社媒线六站自测 + 四平台体检：每天新西兰早上 07:25，把开着「每周社媒循环」的客户的社媒线六站
 * （选题 → 出片 → 审 → 发布 → 回头看 → 记下来交回选题）按库里的真实记录走一遍，再体检
 * Facebook / Instagram / YouTube / TikTok 四个平台，给 ME 自己人的 Telegram 推一行
 * `社媒自测：6 站通了 N 站，断在第 X 站「站名」；Facebook 通、Instagram 没连、…`。
 * 考卷：docs/specs/2026-12-06-social-line-six-station-exam.md。
 *
 * 时间：广告自测 07:15、卫青 07:40，这条夹在中间 07:25，三条不撞。
 * 🔴 只读 ME 自己的库：不发布、不调任何平台接口（连客户的授权都不拿出来）、不给客户发东西、不往业务表写东西。
 * 🔴 不喂假题、不碰演示客户：出片花钱、发布对外，都不能在自测里真做，所以只读真实记录。
 *
 * 回执写在 cron_run_logs（job_name = social-line-selftest）的 summary 里，没有新表。
 * 部署后不用手动 Sync：正式环境启动约 30 秒后 src/instrumentation.ts 会自动登记（src/lib/inngest/sync-on-boot.ts）。
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import {
  cronRunHandle,
  cronRunIdFromInngestRun,
  finishCronRunIfOpen,
  startCronRunWithId,
} from '@/lib/cron/run-logger'
import { deliverEarlyWarningTelegram } from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { OPS_CHAT_IDS_ENV, readOpsChatIds } from '@/lib/ads-line-selftest/line'
import { getInstagramConfig } from '@/lib/instagram-oauth/client'
import { listSocialConnectionFacts } from '@/lib/platform-oauth/connection-store'
import { supabaseAdmin } from '@/lib/supabase'
import { SOCIAL_LINE_SELFTEST_REQUESTED, type SocialLineSelftestRequestedData } from '@/lib/social-line-selftest/events'
import { buildSocialAbortLine } from '@/lib/social-line-selftest/line'
import { listExamClients, loadLineFacts } from '@/lib/social-line-selftest/load'
import { runSocialSelftestRound, type SocialSelftestDeps, type SocialSelftestRequest } from '@/lib/social-line-selftest/run'

export const SOCIAL_LINE_SELFTEST_FUNCTION_ID = `${CLOUD_FN_PREFIX}social-line-selftest`
export const SOCIAL_LINE_SELFTEST_JOB = 'social-line-selftest'
/** 每天新西兰 07:25（PM 08:00 前看得到；广告自测 07:15、卫青 07:40）。登记表里抄这一条、去掉 TZ 前缀。 */
export const SOCIAL_LINE_SELFTEST_CRON = 'TZ=Pacific/Auckland 25 7 * * *'

/** 推给 ME 自己人（跟广告自测同一份名单 ADS_ALERT_OPS_CHAT_IDS，不读任何客户设置）。 */
function sendToOps(text: string) {
  return deliverEarlyWarningTelegram(readOpsChatIds(process.env[OPS_CHAT_IDS_ENV]), text)
}

export function createSocialSelftestDeps(): SocialSelftestDeps {
  return {
    startRun: (id) => startCronRunWithId(SOCIAL_LINE_SELFTEST_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(SOCIAL_LINE_SELFTEST_JOB, id, startedAtMs).finish(opts),
    listClients: () => listExamClients(supabaseAdmin),
    loadFacts: (clientId, now) =>
      loadLineFacts(supabaseAdmin, clientId, now, {
        loadConnections: listSocialConnectionFacts,
        instagramAvailable: Boolean(getInstagramConfig()),
      }),
    sendLine: sendToOps,
    now: () => new Date(),
  }
}

/** Inngest 定时器叫醒时的事件名。只有它算「定时」；我们自己的叫醒事件、后台手动 Invoke 都算手动。 */
export const SCHEDULED_TIMER_EVENT = 'inngest/scheduled.timer'

/** 定时叫醒 = 真推；手动叫醒（`social.line_selftest.requested` 或后台 Invoke）看 data.dry_run。 */
export function requestFromEvent(event: { name: string; data?: unknown }): SocialSelftestRequest {
  if (event.name === SCHEDULED_TIMER_EVENT) return { trigger: 'cron', dryRun: false }
  const data = (event.data ?? {}) as SocialLineSelftestRequestedData
  return { trigger: 'manual', dryRun: data.dry_run === true }
}

export interface FailureTools {
  closeRun: typeof finishCronRunIfOpen
  notify: (text: string) => Promise<unknown>
}

const DEFAULT_FAILURE_TOOLS: FailureTools = { closeRun: finishCronRunIfOpen, notify: sendToOps }

/** 重跑也不行（读库失败 / 别的意外）：给 PM 推「今天这轮没跑完」→ 收口自己这一轮的运行记录（记失败）。 */
export async function handleSocialSelftestFailure(
  input: { runId: string | null; message: string; failedAt: Date },
  tools: FailureTools = DEFAULT_FAILURE_TOOLS,
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  try {
    await tools.notify(buildSocialAbortLine(input.message))
  } catch (err) {
    console.error('[social-line-selftest] abort line not delivered', err instanceof Error ? err.message : String(err))
  }
  if (!input.runId) {
    console.error('[social-line-selftest] onFailure without run_id', input.message)
    return 'no_run_id'
  }
  return tools.closeRun(
    SOCIAL_LINE_SELFTEST_JOB,
    cronRunIdFromInngestRun(input.runId),
    { processed: 0, completed: 0, failed: 1, error: `retries exhausted: ${input.message}`.slice(0, 500) },
    input.failedAt,
  )
}

export const socialLineSelftest = inngest.createFunction(
  {
    id: SOCIAL_LINE_SELFTEST_FUNCTION_ID,
    name: 'Social line self-test: walk the six stations on real records and check four platforms, push one line to ME Telegram',
    // 同一时间只许跑一轮：定时和手动叫醒撞在一起时，后来的那轮直接跳过，不会推两遍。
    singleton: { mode: 'skip' },
    retries: 1,
    onFailure: async ({ event, error }) => {
      const failedAt = 'ts' in event && typeof event.ts === 'number' ? new Date(event.ts) : new Date()
      await handleSocialSelftestFailure({
        runId: typeof event.data.run_id === 'string' ? event.data.run_id : null,
        message: error?.message || 'unknown error',
        failedAt,
      })
    },
  },
  [{ cron: SOCIAL_LINE_SELFTEST_CRON }, { event: SOCIAL_LINE_SELFTEST_REQUESTED }],
  async ({ event, step, runId }) =>
    runSocialSelftestRound(
      // 每一步的返回值都是纯数据（没有 Date / 函数），序列化前后同形，这里按 T 用。
      { run: <T,>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
      createSocialSelftestDeps(),
      runId,
      requestFromEvent({ name: event.name, data: event.data }),
    ),
)
