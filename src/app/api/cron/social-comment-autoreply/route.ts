/**
 * GET /api/cron/social-comment-autoreply
 *
 * Every 30 min — for each client with social_comment_config.enabled=true, pull
 * recent Facebook Page comments and auto-reply (public + optional DM) / hide spam.
 * Runs every 30 min (not daily) so DM private_replies stay inside Meta's 7-day
 * window and replies feel timely.
 *
 * Auth: Bearer ${CRON_SECRET}
 * Global kill switch: SOCIAL_COMMENT_AUTOREPLY_KILL=1
 *
 * Reference: ROADMAP.md P20.D (social pillar / DAPE Execution)
 */

import { NextRequest, NextResponse } from 'next/server'
import { filterRowsWithClientId } from '@/lib/clients/external-data-pull-allowlist'
import { supabaseAdmin } from '@/lib/supabase'
import { startCronRun } from '@/lib/cron/run-logger'
import {
  processClientComments,
  isKilled,
  CommentConfig,
  ClientRunResult,
} from '@/lib/social/comment-autoreply-engine'

export const dynamic = 'force-dynamic'
export const maxDuration = 900

const sum = (results: ClientRunResult[], pick: (r: ClientRunResult) => number | undefined): number =>
  results.reduce((total, r) => total + (pick(r) ?? 0), 0)

/** Totals across clients for the run record (each client's own numbers are in `results`). */
function totals(results: ClientRunResult[]) {
  const failed = results.filter(r => !r.ok).length
  // A client whose scan did not complete (Meta rejected the post list, token
  // refused, Page not verified…) is a failed run, not a "completed" one — the
  // run log is what the health check and the to-do lane read, so recording it as
  // completed hides a run that read nothing (2026-09-10..22: CTS, every run).
  const failureNote = failed > 0
    ? results.filter(r => !r.ok).map(r => `${r.client_id}: ${(r.error ?? 'unknown').slice(0, 160)}`).join(' | ')
    : undefined
  return {
    failed,
    failureNote,
    publicReplies: sum(results, r => r.public_replies),
    privateReplies: sum(results, r => r.private_replies),
    hidden: sum(results, r => r.hidden),
    // What the machine sent by itself (live) and what it only worked out (dry run).
    autoAnswer: {
      public_replies: sum(results, r => r.auto_answer_public_replies),
      dms_sent: sum(results, r => r.auto_answer_dms),
      dm_failures: sum(results, r => r.auto_answer_dm_failures),
      dry_run_plans: sum(results, r => r.auto_answer_dry_run_plans),
    },
  }
}

/** Every enabled client's config, or the read error. */
async function loadEnabledConfigs(): Promise<{ configs: CommentConfig[]; error: string | null }> {
  const { data, error } = await supabaseAdmin
    .from('social_comment_config')
    // '*' rather than a column list: auto_answer_mode is read when the column
    // exists and reads as 'off' when it does not, so this job keeps running
    // whichever of the code and its migration reaches production first.
    .select('*')
    .eq('enabled', true)
  if (error) return { configs: [], error: error.message }
  return { configs: filterRowsWithClientId((data ?? []) as CommentConfig[]), error: null }
}

/** The refusal for a caller that is not the scheduler, or null when the caller may run the job. */
function refuseCaller(req: NextRequest): NextResponse | null {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    return NextResponse.json({ error: 'Server misconfiguration: CRON_SECRET not set' }, { status: 500 })
  }
  if (req.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return null
}

export async function GET(req: NextRequest) {
  const refusal = refuseCaller(req)
  if (refusal) return refusal

  const cronRun = await startCronRun('social-comment-autoreply')

  if (isKilled()) {
    await cronRun.finish({ processed: 0, summary: { killed: true } })
    return NextResponse.json({ success: true, killed: true, message: 'Kill switch active — no replies sent' })
  }

  const { configs, error } = await loadEnabledConfigs()
  if (error) {
    await cronRun.finish({ failed: 1, error })
    return NextResponse.json({ error: `Failed to load configs: ${error}` }, { status: 500 })
  }
  if (configs.length === 0) {
    // summary 必须落一个非 null 的空结果（而不是留 null）——
    // comment-scope-items.ts 的查询专挑「写了 summary 的那一轮」来判断有没有
    // 权限/令牌问题；这里若留 null，这一轮会被当成没结果直接跳过，退回到更早
    // 一条可能带着旧报错的 summary，导致客户已经全部停用评论自动回复后，
    // 待办还照样挂着不消失。
    await cronRun.finish({ processed: 0, summary: { results: [] } })
    return NextResponse.json({ success: true, clients_processed: 0, message: 'No clients enabled', results: [] })
  }

  const results: ClientRunResult[] = []
  for (const config of configs) {
    results.push(await processClientComments(config))
  }

  const { failed, failureNote, publicReplies, privateReplies, hidden, autoAnswer } = totals(results)

  await cronRun.finish({
    processed: results.length,
    completed: results.length - failed,
    failed,
    summary: { public_replies: publicReplies, private_replies: privateReplies, hidden, auto_answer: autoAnswer, results },
    ...(failureNote ? { error: failureNote } : {}),
  })

  return NextResponse.json({
    success: true,
    clients_processed: results.length,
    public_replies: publicReplies,
    private_replies: privateReplies,
    hidden,
    auto_answer: autoAnswer,
    failed,
    results,
  })
}
