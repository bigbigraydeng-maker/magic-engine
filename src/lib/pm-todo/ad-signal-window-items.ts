/**
 * 「往广告平台回报事件的每日任务停了」→ 摆到 PM 的「要你拍板」栏，带上**丢数据的截止日**。
 *
 * 为什么单独一条、不靠 `cron_not_running`（2026-11-29 CTS 实测）：
 *   Inngest 免费额度 2026-11-15 用完，`conversion-daily-pipeline` 11-16 到 11-23 一次都没开跑。
 *   通用的「该跑没跑」检查确实报了，但有三处接不住：
 *     1. 它进的是开发栏，PM 那一栏只剩一句「有自动任务没按时跑」；
 *     2. 日任务要过 60 小时才算逾期；
 *     3. 它不知道这个任务有**时限**：Meta 只收 7 天内的事件，停到第 8 天起，每多停一天
 *        就有一天的线索永远报不回去（这次 11-15、11-16 两天的表单线索就这样丢了）。
 *   PM 11-16 决定「不升级 Inngest」时，没人告诉他这件事有截止日、过了补不回来。
 *   所以这里把它做成一个钱的决定：升级 / 不升级，并写明哪天开始丢。
 *
 * 只读：查 `cron_run_logs`，不写库、不发网络。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { ManualItem } from './manual-item-types'
import { CRON_REGISTRY } from '@/lib/cron/registry'
import { DAY_MS, META_EVENT_WINDOW_DAYS, APPROVAL_SAFETY_MARGIN_MS } from '@/lib/conversions/event-window'

export type AdSignalWindowItemKind =
  /** 回报任务停了，再不恢复就（或已经）有线索永远报不回广告平台 */
  | 'ad_signal_window_at_risk'
  /** 这项检查自己没跑成 —— 不报 ≠ 回报任务在跑 */
  | 'ad_signal_window_check_failed'

/** 带平台时限的回报任务。新增一条只改这里，不改判据。 */
export interface AdSignalWindowJob {
  jobName: string
  /** 人话：这个任务替广告做什么 */
  label: string
  /** 平台只收多少天内的事件 */
  windowDays: number
}

export const AD_SIGNAL_WINDOW_JOBS: readonly AdSignalWindowJob[] = [
  {
    jobName: 'conversion-daily-pipeline',
    label: '把客户管理里的线索进展和成交报回 Meta',
    windowDays: META_EVENT_WINDOW_DAYS,
  },
]

/**
 * 多久没开跑算停：日任务早上 6 点跑、待办 8 点生成 → 当天没开跑时距上一次约 26 小时。
 * 取 25 小时：当天早上就能报，晚一小时开跑也不误报。
 */
export const STALLED_AFTER_MS = 25 * 60 * 60 * 1000

/** 只回看这么远：再往前的运行对判断没用，也免得扫全表。 */
const LOOKBACK_DAYS = 30

export interface RunRow {
  status: string | null
  started_at: string
}

export interface SignalWindowVerdict {
  /** 最后一次跑完的开跑时间：这之后进来的事件都还没报 */
  coveredUntil: string | null
  /** 最后一次开跑（含正在跑）距今多少小时 */
  hoursSinceStart: number | null
  /** 从这一刻起没报的事件，过了这个时间就永远报不回去 */
  deadline: string | null
  /** 已经丢了：`coveredUntil` 到这一刻之间的事件永远报不回去；还没丢为 null */
  lostThrough: string | null
}

/** 纯判断：停了没有、哪天开始丢。没停返回 null。 */
export function judgeSignalWindow(rows: readonly RunRow[], now: Date, windowDays: number): SignalWindowVerdict | null {
  const nowMs = now.getTime()
  const startMs = (r: RunRow) => Date.parse(r.started_at)
  const started = rows.filter((r) => (r.status === 'completed' || r.status === 'running') && Number.isFinite(startMs(r)))
  const lastStart = started.length ? Math.max(...started.map(startMs)) : null
  if (lastStart !== null && nowMs - lastStart <= STALLED_AFTER_MS) return null

  const done = started.filter((r) => r.status === 'completed').map(startMs)
  const covered = done.length ? Math.max(...done) : null
  const windowMs = windowDays * DAY_MS - APPROVAL_SAFETY_MARGIN_MS
  const deadline = covered === null ? null : covered + windowMs
  const lostThroughMs = deadline !== null && nowMs > deadline ? nowMs - windowMs : null
  return {
    coveredUntil: covered === null ? null : new Date(covered).toISOString(),
    hoursSinceStart: lastStart === null ? null : (nowMs - lastStart) / 3_600_000,
    deadline: deadline === null ? null : new Date(deadline).toISOString(),
    lostThrough: lostThroughMs === null ? null : new Date(lostThroughMs).toISOString(),
  }
}

/** 新西兰时间「11月15日 06:00」——给 PM 看的，不给机器算。 */
function nzTime(iso: string): string {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Pacific/Auckland',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}

const INNGEST_HREF = 'https://app.inngest.com'

function howFor(jobName: string): string {
  const scheduler = CRON_REGISTRY.find((e) => e.jobName === jobName)?.scheduler ?? 'render'
  if (scheduler === 'inngest') {
    return (
      '这个任务由 Inngest 定时启动。打开链接 → 左下角账户 → Billing，看本月执行次数是不是用满了' +
      '（2026-11-15 就是免费额度用满、停了 8 天）。用满了要你拍板：升级付费套餐，或者接受截止日之后的线索报不回去。' +
      '没用满就回我一句「查一下回传任务」'
    )
  }
  return '回我一句「查一下回传任务」，我去查它为什么没开跑'
}

export function buildSignalWindowItem(job: AdSignalWindowJob, v: SignalWindowVerdict): ManualItem {
  const stopped =
    v.hoursSinceStart === null
      ? `${LOOKBACK_DAYS} 天里一次都没开跑`
      : `已经 ${Math.floor(v.hoursSinceStart / 24)} 天 ${Math.floor(v.hoursSinceStart % 24)} 小时没开跑`
  let loss: string
  if (!v.coveredUntil || !v.deadline) {
    loss = `${LOOKBACK_DAYS} 天里没有一次跑完的记录，停了多久之前的线索已经报不回去，查不出来`
  } else if (v.lostThrough) {
    loss =
      `已经开始丢：${nzTime(v.coveredUntil)} 到 ${nzTime(v.lostThrough)} 之间进来的线索永远报不回去了，` +
      '每多停一天再丢一天，广告就少学一天「哪些人是真客人」'
  } else {
    loss =
      `平台只收 ${job.windowDays} 天内的事件：${nzTime(v.coveredUntil)} 之后进来的线索，` +
      `${nzTime(v.deadline)}（新西兰时间）前任务还没恢复就开始永远报不回去`
  }
  return {
    kind: 'ad_signal_window_at_risk',
    client_id: 'infra',
    client_name: 'Magic Engine 后台',
    what: `「${job.label}」的每日任务${stopped}。${loss}`,
    how: howFor(job.jobName),
    href: INNGEST_HREF,
  }
}

/** 读一个任务从某刻起的运行记录（最新在前）。拆出来是为了测试不用伪造整个数据库客户端。 */
export type RunReader = (
  jobName: string,
  sinceIso: string,
) => Promise<{ data: RunRow[] | null; error: { message: string } | null }>

export function supabaseRunReader(supabase: SupabaseClient): RunReader {
  return async (jobName, sinceIso) => {
    const { data, error } = await supabase
      .from('cron_run_logs')
      .select('status, started_at')
      .eq('job_name', jobName)
      .gte('started_at', sinceIso)
      .order('started_at', { ascending: false })
      .limit(50)
    return { data: (data ?? null) as RunRow[] | null, error: error ? { message: error.message } : null }
  }
}

export async function collectAdSignalWindowItems(read: RunReader, now: Date): Promise<ManualItem[]> {
  const items: ManualItem[] = []
  const since = new Date(now.getTime() - LOOKBACK_DAYS * DAY_MS).toISOString()
  for (const job of AD_SIGNAL_WINDOW_JOBS) {
    const { data, error } = await read(job.jobName, since)
    if (error) {
      items.push({
        kind: 'ad_signal_window_check_failed',
        client_id: 'infra',
        client_name: 'Magic Engine 后台',
        what: `「${job.label}」有没有停的检查今天没跑成（${error.message.slice(0, 120)}）—— 没报不等于它在跑`,
        how: '这条不用你动手 —— 是我们这边的查询挂了。回我一句「修一下回传检查」我就去修',
        href: '',
      })
      continue
    }
    const verdict = judgeSignalWindow(data ?? [], now, job.windowDays)
    if (verdict) items.push(buildSignalWindowItem(job, verdict))
  }
  return items
}

export async function pushAdSignalWindowItems(
  supabase: SupabaseClient,
  items: ManualItem[],
  now: Date,
): Promise<void> {
  items.push(...(await collectAdSignalWindowItems(supabaseRunReader(supabase), now)))
}
