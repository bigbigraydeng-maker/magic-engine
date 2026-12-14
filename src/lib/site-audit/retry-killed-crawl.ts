/**
 * 站点体检爬取跑在网站服务进程里，一次部署重启就把它杀掉，看门狗只能记失败
 * （CTS 2026-12-06、12-13 两周都是这样，整周没有新体检）。这里在记失败之后重跑一次。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { executeJob } from './job-executor'
import type { JobRunner } from './job-runner'

export const CRAWL_KILLED_ERROR = 'Watchdog: in_progress > 2h (crawl process died)'
/** 每周爬一次：回看 6 天 = 本周已经重跑过就不再重跑，上周的不挡本周。 */
export const RETRY_LOOKBACK_DAYS = 6

interface KilledJob {
  client_id: string
  domain: string
  max_pages: number
  rate_limit_ms: number
}

/** 返回新任务 id；本周已经被杀过一次、或已有任务在跑时返回 null（那就该报出来给人看）。 */
export async function retryKilledCrawl(
  supabase: SupabaseClient,
  runner: JobRunner,
  jobId: string,
  now = new Date(),
): Promise<string | null> {
  const { data: killed, error } = await supabase
    .from('site_audit_jobs')
    .select('client_id, domain, max_pages, rate_limit_ms')
    .eq('id', jobId)
    .single()
  if (error) throw new Error(error.message)
  const job = killed as KilledJob

  const since = new Date(now.getTime() - RETRY_LOOKBACK_DAYS * 86_400_000).toISOString()
  const earlier = await supabase
    .from('site_audit_jobs')
    .select('id')
    .eq('client_id', job.client_id)
    .eq('error_message', CRAWL_KILLED_ERROR)
    .neq('id', jobId)
    .gte('created_at', since)
    .limit(1)
  if (earlier.error) throw new Error(earlier.error.message)
  if ((earlier.data ?? []).length > 0) return null
  if (await runner.getInProgressJob(job.client_id)) return null

  const options = { maxPages: job.max_pages, rateLimitMs: job.rate_limit_ms }
  const next = await runner.createJob(job.client_id, { domain: job.domain, ...options })
  void executeJob(supabase, next.id, options).catch((err: unknown) => {
    console.error(`[site-audit/retry] crawl failed for job ${next.id}:`, err instanceof Error ? err.message : String(err))
  })
  return next.id
}
