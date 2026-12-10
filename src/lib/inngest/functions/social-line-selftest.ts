/**
 * 社媒总管每日消息（社媒这条线每天只推 PM 这一条）= 社媒线六站自测 + 四平台体检 + 总管三件事。
 * 总管三件事（src/lib/social-steward/）：几条片等审、下一张周卡该哪天点 / 点没点、周卡上的片在 YouTube 走到哪
 * （传好私享、挂好纪录片的；被拦下的带一句原因），要 PM 动手的每一件带直达链接。
 *
 * 社媒线六站自测 + 四平台体检：每天新西兰早上 07:25，把开着「每周社媒循环」的客户的社媒线六站
 * （选题 → 出片 → 审 → 发布 → 回头看 → 记下来交回选题）按库里的真实记录走一遍，再体检
 * Facebook / Instagram / YouTube / TikTok 四个平台，得出一行
 * `6 站通了 N 站，断在第 X 站「站名」；Facebook 通、Instagram 没连、…`，放在总管消息最后，一起推给 ME 自己人的 Telegram。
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
import { readWeekPackEnv } from '@/lib/social/week-pack/switches'
import { loadStewardFacts } from '@/lib/social-steward/load'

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
    loadSteward: (input, now) => loadStewardFacts(supabaseAdmin, input, now, readWeekPackEnv()),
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

/**
 * 失败的那一轮是不是演练：onFailure 拿到的是「函数失败」事件，原来叫醒它的事件在 event.data.event 里。
 * 跟 requestFromEvent 同一个口径：定时器叫醒的永远不是演练；手动叫醒看 data.dry_run === true。
 */
export function failedRunWasDryRun(original: unknown): boolean {
  if (typeof original !== 'object' || original === null) return false
  const ev = original as { name?: unknown; data?: unknown }
  if (ev.name === SCHEDULED_TIMER_EVENT) return false
  const data = typeof ev.data === 'object' && ev.data !== null ? (ev.data as { dry_run?: unknown }) : {}
  return data.dry_run === true
}

/**
 * 重跑也不行（读库失败 / 别的意外）：先收口自己这一轮的运行记录（记失败），再给 PM 推「今天这轮没跑完」。
 * 先收口：推送卡住或报错都不会让运行记录一直挂着「进行中」。演练那一轮不推，只记失败。
 * 默认工具在调用时才取（不在文件加载时取），测试替换运行记录模块时不会因为少一个导出而整文件加载失败。
 */
export async function handleSocialSelftestFailure(
  input: { runId: string | null; message: string; failedAt: Date; dryRun?: boolean },
  tools?: FailureTools,
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  const t = tools ?? { closeRun: finishCronRunIfOpen, notify: sendToOps }
  let closed: 'closed' | 'already_terminal' | 'no_run_id' = 'no_run_id'
  try {
    if (input.runId) {
      closed = await t.closeRun(
        SOCIAL_LINE_SELFTEST_JOB,
        cronRunIdFromInngestRun(input.runId),
        { processed: 0, completed: 0, failed: 1, error: `retries exhausted: ${input.message}`.slice(0, 500) },
        input.failedAt,
      )
    } else {
      console.error('[social-line-selftest] onFailure without run_id', input.message)
    }
  } finally {
    if (!input.dryRun) {
      try {
        await t.notify(buildSocialAbortLine(input.message))
      } catch (err) {
        console.error('[social-line-selftest] abort line not delivered', err instanceof Error ? err.message : String(err))
      }
    }
  }
  return closed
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
        dryRun: failedRunWasDryRun(event.data.event),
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
