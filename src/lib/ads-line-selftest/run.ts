/**
 * 广告线六站自测 · 一轮怎么跑（编排，依赖全部注入，测试用假的）。
 *
 * 开记录 → 【体检演示客户 → 喂题 → 查第 1 站 → 卫青主脑考一题（留决定记录）→ 查第 3–6 站 → 收题】
 * （同一步，收题写在 finally 里）→ 推那一行（第 2 站）→ 写回执。
 *
 * 🔴 先收题、再推送：推送卡住或重试时，假数据已经不在库里了（魏征 / 子牙 12-05 复审 P1）。
 * 🔴 体检不过、喂题失败、收题失败 = 自测这台机器自己坏了：整步抛错，让 Inngest 重跑这一步；
 *    重跑还不行就走 onFailure（再删一次假题、运行记录记失败、给 PM 推「今天这轮没跑完」）。
 *    不把它们记成「断在第 1 站」——那会让 PM 以为是广告线的诊断坏了。
 *
 * 运行记录的状态只看自测机器有没有跑好（目前回执里能出现的只剩「推送失败」）；
 * 某站「断」是自测查出来的结果，不算任务失败——不然接线完成前每天都会多一条失败，把真故障淹掉。
 */

import { cronRunIdFromInngestRun, type CronRunFinishOpts } from '@/lib/cron/run-logger'
import { SELFTEST_CLIENT_ID } from './exam'
import { buildLine, deliveryFix, deliveryPassed, summarize } from './line'
import type { Diagnosis } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import type { SeedResult, SeedTable } from './seed'
import { chainStations, station, type DiscoveryResult } from './stations'
import type { DeliveryStatus, SelftestReceipt, StationResult } from './types'

export interface SelftestDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  /** 演示旅行社还是干净的考试用客户；不是就抛 */
  checkExamClient(): Promise<void>
  seed(now: Date): Promise<SeedResult>
  clear(): Promise<Record<SeedTable, number>>
  checkDiscovery(evalDate: string, evaluatedAt: string): Promise<DiscoveryResult>
  /** 卫青主脑拿第 1 站的诊断结果考一题、留下决定记录（走主脑正式那条路，只是不调模型、不推送） */
  decide(input: { diagnoses: Diagnosis[]; evalDate: string; roundStartedAt: string }): Promise<void>
  /** decideError = 主脑考试入口报的错（没报错 = null），第 3 站写进依据 */
  checkLater(roundStartedAt: string, decideError: string | null): Promise<StationResult[]>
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

interface ExamRound {
  evalDate: string
  seeded: Record<string, number>
  /** 第 1、3–6 站（第 2 站在推送之后才知道） */
  raw: StationResult[]
  removed: Record<string, number>
}

/** 主脑考一题。它出错不让整轮挂掉：错因交给第 3 站写进依据（那是广告线的事，不是自测机器坏了）。 */
async function decideOrError(deps: SelftestDeps, input: Parameters<SelftestDeps['decide']>[0]): Promise<string | null> {
  try {
    await deps.decide(input)
    return null
  } catch (err) {
    return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 200)
  }
}

/** 喂题 → 查站 → 收题。收题在 finally 里：查站出什么事都先删；删不掉就抛（盖过别的错），让这一步重跑。 */
async function examRound(deps: SelftestDeps, roundStartedAt: string): Promise<ExamRound> {
  await deps.checkExamClient()
  let removed: Record<string, number> = {}
  let result: Omit<ExamRound, 'removed'>
  try {
    const seeded = await deps.seed(new Date(roundStartedAt))
    const first = await deps.checkDiscovery(seeded.evalDate, roundStartedAt)
    const decideError = await decideOrError(deps, { diagnoses: first.diagnoses, evalDate: seeded.evalDate, roundStartedAt })
    result = { evalDate: seeded.evalDate, seeded: seeded.seeded, raw: [first.station, ...(await deps.checkLater(roundStartedAt, decideError))] }
  } finally {
    removed = await deps.clear()
  }
  return { ...result, removed }
}

/** 第 2 站：推出去了才算通；演练记「断」并写明没推。 */
function deliveryStation(delivery: DeliveryStatus): StationResult {
  if (deliveryPassed(delivery)) return station(2, 'pass', delivery === 'sent' ? '那一行推到了 Telegram' : '那一行推到了部分 Telegram 对话', { delivery })
  if (delivery === 'dry_run') return station(2, 'break', '演练，没推送', { delivery })
  return station(2, 'break', deliveryFix(delivery)?.what ?? '那一行没推出去', { delivery })
}

/** 推送用的那一行按「推成了」拼——推成了，PM 看到的就是真实结果；推不成，回执里的 line 另按真实结果记。 */
async function deliverStep(deps: SelftestDeps, raw: StationResult[], dryRun: boolean): Promise<{ lineSent: string | null; delivery: DeliveryStatus }> {
  if (dryRun) return { lineSent: null, delivery: 'dry_run' }
  const lineSent = buildLine(chainStations([...raw, station(2, 'pass', '假定推成')]))
  try {
    return { lineSent, delivery: await deps.sendLine(lineSent) }
  } catch {
    return { lineSent, delivery: 'send_failed' }
  }
}

/** 推送失败的一句话：带上缺什么、去哪填，运行记录的报错里直接能看懂。 */
function machineErrors(delivery: DeliveryStatus): string[] {
  if (delivery === 'dry_run' || deliveryPassed(delivery)) return []
  const fix = deliveryFix(delivery)
  return [fix ? `推送失败（${delivery}）：${fix.what}。${fix.how}` : `推送失败（${delivery}）`]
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
  const exam = await step.run('exam-round', () => examRound(deps, started.roundStartedAt))
  const sent = await step.run('deliver-line', () => deliverStep(deps, exam.raw, request.dryRun))

  const stations = chainStations([...exam.raw, deliveryStation(sent.delivery)])
  const { passedCount, brokenAt } = summarize(stations)
  const receipt: SelftestReceipt = {
    request_id: started.runLogId,
    client_id: SELFTEST_CLIENT_ID,
    round_started_at: started.roundStartedAt,
    eval_date: exam.evalDate,
    trigger: request.trigger,
    dry_run: request.dryRun,
    seeded: exam.seeded,
    stations,
    passed_count: passedCount,
    broken_at: brokenAt,
    line: buildLine(stations, request.dryRun),
    line_sent: sent.lineSent,
    delivery: sent.delivery,
    delivery_fix: deliveryFix(sent.delivery),
    cleanup: { ok: true, removed: exam.removed },
    machine_errors: machineErrors(sent.delivery),
    by_design: { no_ad_platform_calls: true, no_customer_messages: true },
  }
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOptsFor(receipt))
    return null
  })
  return receipt
}
