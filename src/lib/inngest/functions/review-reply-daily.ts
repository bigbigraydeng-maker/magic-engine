/**
 * 谷歌评价自动回复 · 每天一轮（docs/specs/2026-12-30-google-review-auto-reply-v1.0.md）。
 *
 * 只跑在设置里开了的客户。每个客户一步，回执写进 cron_run_logs；
 * 真发出去的每一条另有内核记录（action_runs，含从 Google 读回来的核对）。
 *
 * 🔴 retries 0：写回复要花模型的钱。漏掉的第二天会再挑出来，不会丢。
 * 🔴 总刹车 REVIEW_REPLY_KILL=1：整轮不跑，写回执说明是刹车拉着。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { supabaseAdmin } from '@/lib/supabase'
import { cronRunHandle, startCronRunId } from '@/lib/cron/run-logger'
import { isReviewReplyKilled, listReviewReplyClientIds, loadReviewReplyConfig } from '@/lib/reputation/review-reply/config'
import { loadReviewReplyClient, reviewReplyEngineDeps } from '@/lib/reputation/review-reply/production'
import { runReviewReplyForClient, type ReviewReplyEngineDeps, type ReviewReplyReceipt } from '@/lib/reputation/review-reply/run'

export const REVIEW_REPLY_JOB = 'review-reply-daily'
export const REVIEW_REPLY_CRON = '20 10 * * *'
export const REVIEW_REPLY_TZ = 'Pacific/Auckland'

export interface ReviewReplyDailyReceipt {
  readonly status: 'completed' | 'killed' | 'roster_failed'
  readonly clients: readonly ReviewReplyReceipt[]
  readonly cost_usd: number
  readonly error: string | null
}

export async function runOneClient(
  sb: SupabaseClient,
  engine: ReviewReplyEngineDeps,
  clientId: string,
  now: Date,
): Promise<ReviewReplyReceipt> {
  try {
    const [client, config] = await Promise.all([loadReviewReplyClient(sb, clientId), loadReviewReplyConfig(sb, clientId)])
    return await runReviewReplyForClient(engine, { client, config, now, dryRun: false, ref: REVIEW_REPLY_JOB })
  } catch (e) {
    return {
      client_id: clientId, client_name: '', status: 'read_failed', dry_run: false, scanned: 0, waiting: 0,
      items: [], cost_usd: 0, error: e instanceof Error ? e.message : String(e),
    }
  }
}

export function createReviewReplyDailyFunction(deps: {
  supabase: SupabaseClient
  engine: () => ReviewReplyEngineDeps
  killed?: () => boolean
}) {
  const killed = deps.killed ?? (() => isReviewReplyKilled())
  return inngest.createFunction(
    {
      id: `${CLOUD_FN_PREFIX}review-reply-daily`,
      name: 'Google review replies daily: post praise replies that pass every rule, queue the rest for a person',
      // 两轮同时跑会给同一条评价写出两份草稿
      concurrency: { limit: 1 },
      retries: 0,
    },
    { cron: `TZ=${REVIEW_REPLY_TZ} ${REVIEW_REPLY_CRON}` },
    async ({ step }): Promise<ReviewReplyDailyReceipt> => {
      const started = await step.run('log-start', async () => ({
        runId: await startCronRunId(REVIEW_REPLY_JOB),
        startedAt: Date.now(),
      }))
      const run = cronRunHandle(REVIEW_REPLY_JOB, started.runId, started.startedAt)
      const roster = await step.run('load-roster', async () => {
        if (killed()) return { state: 'killed' as const }
        try {
          return { state: 'ok' as const, ids: await listReviewReplyClientIds(deps.supabase) }
        } catch (e) {
          return { state: 'failed' as const, reason: e instanceof Error ? e.message : String(e) }
        }
      })
      if (roster.state !== 'ok') {
        const failed = roster.state === 'failed'
        await step.run('log-finish-early', async () => {
          await run.finish(failed ? { failed: 1, error: roster.reason } : { processed: 0, completed: 0, failed: 0, summary: { killed: true } })
          return null
        })
        return { status: failed ? 'roster_failed' : 'killed', clients: [], cost_usd: 0, error: failed ? roster.reason : null }
      }
      const clients: ReviewReplyReceipt[] = []
      for (const id of roster.ids) {
        clients.push(await step.run(`client-${id}`, () => runOneClient(deps.supabase, deps.engine(), id, new Date())))
      }
      const cost = clients.reduce((sum, c) => sum + c.cost_usd, 0)
      const completed = clients.filter((c) => c.status === 'done').length
      await step.run('log-finish', async () => {
        await run.finish({
          processed: clients.length, completed, failed: clients.length - completed,
          summary: { cost_usd: cost, clients },
        })
        return null
      })
      return { status: 'completed', clients, cost_usd: cost, error: null }
    },
  )
}

export const reviewReplyDaily = createReviewReplyDailyFunction({
  supabase: supabaseAdmin,
  engine: () => reviewReplyEngineDeps(supabaseAdmin),
})
