/**
 * 广告线六站自测：每天新西兰早上 07:15，拿演示旅行社把广告线六站走一遍，给 ME 自己人的 Telegram 推一行
 * `自测：6 站通了 N 站，断在第 X 站「站名」`。考卷：docs/specs/2026-12-04-ads-line-six-station-exam.md。
 *
 * 只对演示旅行社（d0000000-…-0002）跑：喂假题 → 跑现成诊断 → 只读查后面几站的记录 → 推一行 → 把假题删掉。
 * 🔴 不调任何广告平台接口、不给任何客户或客人发东西、不往账户登记和广告设置里写任何东西。
 * 🔴 不发 `ads.diagnostics.completed_for_client`：那是自动暂停的叫醒铃，发了就会拿假广告组去走暂停流程。
 *
 * 第 3 站要用卫青主脑的考试决定：主脑拿第 1 站的诊断结果考一题，决定记录写在 cron_run_logs（job_name = ads-weiqing-head-exam）。
 * 回执写在 cron_run_logs（job_name = ads-line-selftest）的 summary 里，没有新表。
 */
import { inngest, CLOUD_FN_PREFIX } from '../client'
import {
  cronRunHandle,
  cronRunIdFromInngestRun,
  finishCronRunIfOpen,
  startCronRunWithId,
} from '@/lib/cron/run-logger'
import { deliverEarlyWarningTelegram } from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { OPS_CHAT_IDS_ENV, buildAbortLine, readOpsChatIds } from '@/lib/ads-line-selftest/line'
import { runSelftestRound, type SelftestDeps, type SelftestRequest } from '@/lib/ads-line-selftest/run'
import { assertCleanExamClient, clearExam, seedExam } from '@/lib/ads-line-selftest/seed'
import { checkDiscovery, checkLaterStations } from '@/lib/ads-line-selftest/stations'
import { SELFTEST_CLIENT_ID } from '@/lib/ads-line-selftest/exam'
import { runHeadExam } from '@/lib/ads-strategy/agents/weiqing-head/exam'
import { ADS_LINE_SELFTEST_REQUESTED, type AdsLineSelftestRequestedData } from '../ads-events'

export const ADS_LINE_SELFTEST_FUNCTION_ID = `${CLOUD_FN_PREFIX}ads-line-selftest`
export const ADS_LINE_SELFTEST_JOB = 'ads-line-selftest'
/** 每天新西兰 07:15（PM 08:00 前看得到）。登记表里抄这一条、去掉 TZ 前缀。 */
export const ADS_LINE_SELFTEST_CRON = 'TZ=Pacific/Auckland 15 7 * * *'

/** 推给 ME 自己人（只认 ADS_ALERT_OPS_CHAT_IDS 里的对话编号，不读任何客户设置）。 */
function sendToOps(text: string) {
  return deliverEarlyWarningTelegram(readOpsChatIds(process.env[OPS_CHAT_IDS_ENV]), text)
}

export function createSelftestDeps(): SelftestDeps {
  return {
    startRun: (id) => startCronRunWithId(ADS_LINE_SELFTEST_JOB, id),
    finishRun: (id, startedAtMs, opts) => cronRunHandle(ADS_LINE_SELFTEST_JOB, id, startedAtMs).finish(opts),
    checkExamClient: assertCleanExamClient,
    seed: seedExam,
    clear: clearExam,
    checkDiscovery,
    decide: async (input) => {
      await runHeadExam({ clientId: SELFTEST_CLIENT_ID, label: '演示旅行社', ...input })
    },
    checkLater: checkLaterStations,
    sendLine: sendToOps,
    now: () => new Date(),
  }
}

/** Inngest 定时器叫醒时的事件名。只有它算「定时」；我们自己的叫醒事件、后台手动 Invoke 都算手动。 */
export const SCHEDULED_TIMER_EVENT = 'inngest/scheduled.timer'

/** 定时叫醒 = 真推；手动叫醒（`ads.line_selftest.requested` 或后台 Invoke）看 data.dry_run。 */
export function requestFromEvent(event: { name: string; data?: unknown }): SelftestRequest {
  if (event.name === SCHEDULED_TIMER_EVENT) return { trigger: 'cron', dryRun: false }
  const data = (event.data ?? {}) as AdsLineSelftestRequestedData
  return { trigger: 'manual', dryRun: data.dry_run === true }
}

export interface FailureTools {
  closeRun: typeof finishCronRunIfOpen
  clear: typeof clearExam
  notify: (text: string) => Promise<unknown>
}

const DEFAULT_FAILURE_TOOLS: FailureTools = { closeRun: finishCronRunIfOpen, clear: clearExam, notify: sendToOps }

/**
 * 重跑也不行（演示客户不干净 / 喂题或收题失败 / 别的意外）：
 * 再删一次假题 → 给 PM 推「今天这轮没跑完」→ 收口自己这一轮的运行记录（记失败，「自动任务体检」会把它放进今日待办）。
 */
export async function handleSelftestFailure(
  input: { runId: string | null; message: string; failedAt: Date },
  tools: FailureTools = DEFAULT_FAILURE_TOOLS,
): Promise<'closed' | 'already_terminal' | 'no_run_id'> {
  let clearNote = ''
  try {
    await tools.clear()
  } catch (err) {
    clearNote = `；假题也没删掉：${err instanceof Error ? err.message : String(err)}`
  }
  try {
    await tools.notify(buildAbortLine(input.message, clearNote !== ''))
  } catch (err) {
    console.error('[ads-line-selftest] abort line not delivered', err instanceof Error ? err.message : String(err))
  }
  if (!input.runId) {
    console.error('[ads-line-selftest] onFailure without run_id', input.message)
    return 'no_run_id'
  }
  return tools.closeRun(
    ADS_LINE_SELFTEST_JOB,
    cronRunIdFromInngestRun(input.runId),
    { processed: 0, completed: 0, failed: 1, error: `retries exhausted: ${input.message}${clearNote}`.slice(0, 500) },
    input.failedAt,
  )
}

export const adsLineSelftest = inngest.createFunction(
  {
    id: ADS_LINE_SELFTEST_FUNCTION_ID,
    name: 'Ads line self-test: walk the six stations on the demo travel client, push one line to ME Telegram',
    // 同一时间只许跑一轮：两轮交错时，先收题的那轮会把另一轮的假题删掉（魏征 12-05 复审 P2）。
    // concurrency 限的是同时执行的步骤数，挡不住两轮交错，所以用 singleton。
    singleton: { mode: 'skip' },
    retries: 1,
    onFailure: async ({ event, error }) => {
      const failedAt = 'ts' in event && typeof event.ts === 'number' ? new Date(event.ts) : new Date()
      await handleSelftestFailure({
        runId: typeof event.data.run_id === 'string' ? event.data.run_id : null,
        message: error?.message || 'unknown error',
        failedAt,
      })
    },
  },
  [{ cron: ADS_LINE_SELFTEST_CRON }, { event: ADS_LINE_SELFTEST_REQUESTED }],
  async ({ event, step, runId }) =>
    runSelftestRound(
      // 每一步的返回值都是纯数据（没有 Date / 函数），序列化前后同形，这里按 T 用。
      { run: <T,>(id: string, fn: () => Promise<T>) => step.run(id, fn) as Promise<T> },
      createSelftestDeps(),
      runId,
      requestFromEvent({ name: event.name, data: event.data }),
    ),
)
