/**
 * 广告线六站自测 · 一轮怎么跑（编排，依赖全部注入，测试用假的）。
 *
 * 开记录 → 喂题 → 查第 1、3–6 站 → 推那一行（第 2 站）→ 收题 → 写回执。
 * 每一步出错都收成数据写进回执，不让整轮卡死：PM 每天早上必须收到一行，收不到本身就是「坏了」。
 *
 * 运行记录的状态只看「自测这台机器」有没有跑好（喂上题、推出去、收干净）；
 * 某站「断」是自测查出来的结果，不算任务失败——不然在接线完成前，每天都会多一条失败把真故障淹掉。
 */

import { cronRunIdFromInngestRun, type CronRunFinishOpts } from '@/lib/cron/run-logger'
import { examEvalDate, SELFTEST_CLIENT_ID } from './exam'
import { buildLine, deliveryFix, deliveryPassed, summarize } from './line'
import type { SeedResult, SeedTable } from './seed'
import { chainStations, station } from './stations'
import type { DeliveryStatus, SelftestReceipt, StationResult } from './types'

export interface SelftestDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  seed(now: Date): Promise<SeedResult>
  clear(): Promise<Record<SeedTable, number>>
  checkDiscovery(evalDate: string, evaluatedAt: string): Promise<StationResult>
  checkLater(roundStartedAt: string): Promise<StationResult[]>
  /** 把那一行推给 ME 自己人；返回现成 Telegram 发送的状态值 */
  sendLine(text: string): Promise<Exclude<DeliveryStatus, 'dry_run'>>
  now(): Date
}

export interface StepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
}

export interface SelftestRequest {
  trigger: 'cron' | 'manual'
  /** 演练：照样喂题、查站、收题，只是不推 Telegram */
  dryRun: boolean
}

function errorText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 300)
}

type SeedStep = { ok: true; evalDate: string; seeded: Record<string, number> } | { ok: false; evalDate: string; error: string }

async function seedStep(deps: SelftestDeps, roundStartedAt: string): Promise<SeedStep> {
  try {
    const r = await deps.seed(new Date(roundStartedAt))
    return { ok: true, evalDate: r.evalDate, seeded: r.seeded }
  } catch (err) {
    return { ok: false, evalDate: examEvalDate(new Date(roundStartedAt)), error: errorText(err) }
  }
}

async function checkStep(deps: SelftestDeps, seeded: SeedStep, roundStartedAt: string): Promise<StationResult[]> {
  const first = seeded.ok
    ? await deps.checkDiscovery(seeded.evalDate, roundStartedAt)
    : station(1, 'break', `题没喂上：${seeded.error}`, { seed_error: seeded.error })
  return [first, ...(await deps.checkLater(roundStartedAt))]
}

/** 第 2 站：推出去了才算通；演练记「断」并写明没推。 */
function deliveryStation(delivery: DeliveryStatus): StationResult {
  if (deliveryPassed(delivery)) return station(2, 'pass', delivery === 'sent' ? '那一行推到了 Telegram' : '那一行推到了部分 Telegram 对话', { delivery })
  if (delivery === 'dry_run') return station(2, 'break', '演练，没推送', { delivery })
  return station(2, 'break', deliveryFix(delivery)?.what ?? '那一行没推出去', { delivery })
}

async function deliverStep(deps: SelftestDeps, raw: StationResult[], dryRun: boolean): Promise<{ line: string; delivery: DeliveryStatus }> {
  // 推之前先按「推成了」拼那一行；推不成，PM 本来也看不到这一行，回执里按真实结果记
  const assumed = dryRun ? deliveryStation('dry_run') : station(2, 'pass', '假定推成')
  const line = buildLine(chainStations([...raw, assumed]), dryRun)
  if (dryRun) return { line, delivery: 'dry_run' }
  try {
    return { line, delivery: await deps.sendLine(line) }
  } catch {
    return { line, delivery: 'send_failed' }
  }
}

async function clearStep(deps: SelftestDeps): Promise<SelftestReceipt['cleanup']> {
  try {
    return { ok: true, removed: await deps.clear(), error: null }
  } catch (err) {
    return { ok: false, removed: {}, error: errorText(err) }
  }
}

function machineErrors(seeded: SeedStep, delivery: DeliveryStatus, cleanup: SelftestReceipt['cleanup']): string[] {
  const out: string[] = []
  if (!seeded.ok) out.push(`喂题失败：${seeded.error}`)
  if (delivery !== 'dry_run' && !deliveryPassed(delivery)) out.push(`推送失败：${delivery}`)
  if (!cleanup.ok) out.push(`收题失败：${cleanup.error}`)
  return out
}

export function finishOptsFor(receipt: SelftestReceipt): CronRunFinishOpts {
  const opts: CronRunFinishOpts = {
    processed: receipt.stations.length,
    completed: receipt.passed_count,
    failed: 0,
    summary: { ...receipt },
  }
  if (receipt.machine_errors.length > 0) opts.error = receipt.machine_errors.join('；').slice(0, 500)
  return opts
}

/** 跑一轮。返回回执（也写进运行记录的 summary）。 */
export async function runSelftestRound(step: StepTools, deps: SelftestDeps, runId: string, request: SelftestRequest): Promise<SelftestReceipt> {
  const started = await step.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    const now = deps.now()
    return { runLogId, startedAtMs: now.getTime(), roundStartedAt: now.toISOString() }
  })
  const seeded = await step.run('seed-exam', () => seedStep(deps, started.roundStartedAt))
  const raw = await step.run('check-stations', () => checkStep(deps, seeded, started.roundStartedAt))
  const sent = await step.run('deliver-line', () => deliverStep(deps, raw, request.dryRun))
  const cleanup = await step.run('clear-exam', () => clearStep(deps))

  const stations = chainStations([...raw, deliveryStation(sent.delivery)])
  const { passedCount, brokenAt } = summarize(stations)
  const receipt: SelftestReceipt = {
    request_id: started.runLogId,
    client_id: SELFTEST_CLIENT_ID,
    round_started_at: started.roundStartedAt,
    eval_date: seeded.evalDate,
    trigger: request.trigger,
    dry_run: request.dryRun,
    seeded: seeded.ok ? seeded.seeded : {},
    stations,
    passed_count: passedCount,
    broken_at: brokenAt,
    line: sent.line,
    delivery: sent.delivery,
    delivery_fix: deliveryFix(sent.delivery),
    cleanup,
    machine_errors: machineErrors(seeded, sent.delivery, cleanup),
    no_ad_platform_calls: true,
    no_customer_messages: true,
  }
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOptsFor(receipt))
    return null
  })
  return receipt
}
