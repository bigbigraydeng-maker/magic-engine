/**
 * Inngest 云端消费者：出海客户池的后台采集（找公司 → 查它自己的官网 → 合格的放进池子）。
 *
 * 设计稿：docs/specs/2026-12-01-prospect-pool-collector-v0.2.md
 *
 * 🔴 本函数不发邮件、不替任何网站填表单、不碰验证码。只读公开网页 + 付费搜索 + 一次最便宜的 AI 判断。
 * 🔴 开关 PROSPECT_POOL_ENABLED 必须严格等于 'true' 才跑；没开就只写一行 disabled 回执，不碰新表。
 *    手动事件 `dry_run: true` 不受开关限制，但不写池表，每天最多 3 次，花费照样记账并计入每日上限。
 * 🔴 一家网站一个 step（单家 45 秒内读完），不让一个 step 活过网关的 125 秒。
 * 🔴 新增函数必须有人去 Inngest 后台对 `/api/inngest` 重新 Sync 一次，不然「安静地不跑」；所以同时登记进 CRON_REGISTRY。
 */

import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, failOpenCronRuns, startCronRunId } from '@/lib/cron/run-logger'
import {
  applyPlan, disabledReceipt, finalizeReceipt, maxSites, newReceipt, planSearch, processCandidate, resolveRunOptions, runAllowed, tally,
} from '@/lib/prospecting/pool/run'
import type { CandidateOutcome, PlanResult, RunOptions } from '@/lib/prospecting/pool/run'
import { createLiveDeps } from '@/lib/prospecting/pool/live'
import {
  POOL_EVENT_COMPLETED, POOL_EVENT_REQUESTED, POOL_JOB, PROSPECT_POOL_CRON, PROSPECT_POOL_TZ,
} from '@/lib/prospecting/pool/types'
import type { PoolReceipt } from '@/lib/prospecting/pool/types'

export const prospectPoolCollect = inngest.createFunction(
  {
    id: `${CLOUD_FN_PREFIX}prospect-pool-collect`,
    name: 'Prospect pool collector: search, read company sites, store qualified (no outbound contact)',
    concurrency: { limit: 1 },
    retries: 1,
    onFailure: async ({ event, error }) => {
      const message =
        error?.message ||
        (event.data as { error?: { message?: string } } | undefined)?.error?.message ||
        '未知错误'
      const ts = (event as { ts?: number }).ts
      const startedBefore = new Date(typeof ts === 'number' ? ts : Date.now())
      await failOpenCronRuns(POOL_JOB, `重试耗尽后仍失败：${message}`, { startedBefore })
    },
  },
  [{ cron: `TZ=${PROSPECT_POOL_TZ} ${PROSPECT_POOL_CRON}` }, { event: POOL_EVENT_REQUESTED }],
  async ({ event, step }): Promise<PoolReceipt> => {
    const opts = resolveRunOptions(event.name, event.data, process.env.PROSPECT_POOL_ENABLED, event.id)

    // 🔴 开始时刻必须在步骤里取：步骤外的代码每次重放都会重跑。
    const started = await step.run('start-run', async () => ({
      runId: await startCronRunId(POOL_JOB),
      startedAt: Date.now(),
    }))
    const finish = (receipt: PoolReceipt, error?: string) =>
      step.run('finish-run', async () => {
        await cronRunHandle(POOL_JOB, started.runId, started.startedAt).finish({
          processed: receipt.checked,
          completed: Math.max(0, receipt.checked - receipt.ai_failed),
          failed: receipt.ai_failed + receipt.search_errors,
          summary: { ...receipt },
          ...(error ? { error } : {}),
        })
      })

    if (!runAllowed(opts)) {
      const receipt = disabledReceipt(opts)
      await finish(receipt)
      return receipt
    }

    const receipt = newReceipt(opts)
    const plan = await step.run('plan-search', async (): Promise<PlanResult> => planSearch(createLiveDeps(), opts))
    applyPlan(receipt, plan)

    if (plan.status !== 'table_missing') {
      for (const cand of plan.candidates.slice(0, maxSites(opts))) {
        const out = await step.run(`check:${cand.domain}`, async (): Promise<CandidateOutcome> =>
          processCandidate(createLiveDeps(), opts, cand),
        )
        tally(receipt, out)
        if (out.capStopped) {
          receipt.status = 'cap_reached'
          receipt.stopped_by = 'daily spend cap'
          break
        }
      }
    }
    finalizeReceipt(receipt)

    await step.run('emit-receipt', async () => {
      // id = 回执编号：步骤重试时同一份回执不会被重复发出
      await inngest.send({ id: `${receipt.request_id}:completed`, name: POOL_EVENT_COMPLETED, data: receipt })
    })
    // 开关已开却没建表 / 整次失败：写成失败（不是 0 家）。试跑没建表只在回执里说明。
    const failed = receipt.status === 'failed' || (receipt.status === 'table_missing' && !opts.dryRun)
    await finish(receipt, failed ? `采集没跑成：${receipt.status}：${receipt.stopped_by ?? ''}` : undefined)
    return receipt
  },
)
