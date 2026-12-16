/**
 * 社媒线六站自测 · 一轮怎么跑（编排，依赖全部注入，测试用假的）。
 *
 * 开记录 → 【读开着每周社媒循环的客户 → 每个客户读事实、判六站、体检四平台】
 *   → 【社媒总管：每个客户读等审条数、下一张周卡、周卡上的片在 YouTube 走到哪】→ 推一条 → 写回执。
 * 社媒这条线每天只推 PM 这一条，而且只写必须他本人做的事（src/lib/social-steward/message.ts）；
 * 自测那一行、归 AI 办的事都只进回执。
 *
 * 🔴 只读：整轮只 select ME 自己的库，不调任何平台接口，不发布，不给客户发东西，不往业务表写东西。
 *    唯一的写是运行记录（cron_run_logs）自己那一行。
 * 🔴 读库失败 = 自测这台机器自己坏了：整步抛错让 Inngest 重跑；重跑还不行走 onFailure（给 PM 推「今天这轮没跑完」、
 *    运行记录记失败）。不把它记成「断在第 X 站」——那会让 PM 以为社媒线坏了。
 *
 * 运行记录的状态只看自测机器有没有跑好（目前只有「推送失败」会记失败，名单没填也算）；
 * 某站「断」是查出来的结果，不算任务失败。
 */

import { cronRunIdFromInngestRun, type CronRunFinishOpts } from '@/lib/cron/run-logger'
import { deliveryFix, deliveryPassed } from '@/lib/ads-line-selftest/line'
import { buildAgentItems, buildStewardMessage } from '@/lib/social-steward/message'
import type { StewardClientFacts, StewardInput, StewardPlatformAsk } from '@/lib/social-steward/types'
import type { LineFacts } from './facts'
import { buildSocialLine, clientLine } from './line'
import { checkPlatforms, platformAsk } from './platforms'
import { judgeAllStations, summarize } from './stations'
import type { ClientExam, DeliveryStatus, SocialSelftestReceipt } from './types'

export interface SocialSelftestDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  /** 开着每周社媒循环的客户编号 */
  listClients(): Promise<string[]>
  /** 一个客户的全部事实；读不到就抛 */
  loadFacts(clientId: string, now: Date): Promise<LineFacts>
  /** 把那一条推给 ME 自己人；返回现成 Telegram 发送的状态值 */
  sendLine(text: string): Promise<Exclude<DeliveryStatus, 'dry_run'>>
  /** 社媒总管：一个客户今天早上要说的事实；读不到的块是 'unread'，不抛。没配就只推自测那一行。 */
  loadSteward?(input: StewardInput, now: Date): Promise<StewardClientFacts>
  now(): Date
}

export interface StepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
}

export interface SocialSelftestRequest {
  trigger: 'cron' | 'manual'
  /** 演练：照样读库、判站，只是不推 Telegram */
  dryRun: boolean
}

/** 一个客户：判六站 + 体检四平台。纯函数。 */
export function examineClient(facts: LineFacts, now: Date): ClientExam {
  const stations = judgeAllStations(facts, now)
  const platforms = checkPlatforms(facts, now)
  const { passedCount, brokenAt } = summarize(stations)
  return {
    client_id: facts.client_id,
    client_name: facts.client_name,
    stations,
    passed_count: passedCount,
    broken_at: brokenAt,
    platforms,
    line: clientLine(stations, platforms),
  }
}

async function examRound(deps: SocialSelftestDeps, roundStartedAt: string): Promise<ClientExam[]> {
  const now = new Date(roundStartedAt)
  const exams: ClientExam[] = []
  for (const clientId of await deps.listClients()) {
    exams.push(examineClient(await deps.loadFacts(clientId, now), now))
  }
  return exams
}

function platformAsks(exam: ClientExam): StewardPlatformAsk[] {
  return exam.platforms.flatMap(check => {
    const ask = platformAsk(check)
    return ask ? [{ label: check.label, word: check.word, ask }] : []
  })
}

/** 真断了才算（「还没到时候」「这周没排短视频」「样本还不够」都不是断）。 */
function brokenStation(exam: ClientExam): string | null {
  const stop = exam.stations.find(s => s.station === exam.broken_at)
  return stop?.status === 'break' ? `第 ${stop.station} 站「${stop.name}」` : null
}

/** 社媒自测里 YouTube 那个词是「通」= 授权有效（总管不再读一次连接表）。 */
function stewardInput(exam: ClientExam): StewardInput {
  return {
    client_id: exam.client_id,
    client_name: exam.client_name,
    platform_asks: platformAsks(exam),
    broken_station: brokenStation(exam),
    youtube_connected: exam.platforms.find(p => p.platform === 'youtube')?.word === '通',
  }
}

/** 读不到也不拖垮自测：这个客户的总管事实整块记「读不到」，消息照推、照实说没读到。 */
function unreadSteward(input: StewardInput): StewardClientFacts {
  return {
    client_id: input.client_id,
    client_name: input.client_name,
    review: 'unread',
    week_card: 'unread',
    youtube: 'unread',
    image_posts: 'unread',
    platform_asks: input.platform_asks,
    broken_station: input.broken_station,
  }
}

async function stewardRound(deps: SocialSelftestDeps, exams: ClientExam[], roundStartedAt: string): Promise<StewardClientFacts[] | null> {
  const load = deps.loadSteward
  if (!load) return null
  const now = new Date(roundStartedAt)
  const out: StewardClientFacts[] = []
  for (const exam of exams) {
    const input = stewardInput(exam)
    out.push(await load(input, now).catch(() => unreadSteward(input)))
  }
  return out
}

/** 推给 PM 的那一条：有总管就是总管消息，没有就是自测那一行。 */
export function messageFor(exams: ClientExam[], steward: StewardClientFacts[] | null, roundStartedAt: string): string {
  return steward ? buildStewardMessage(steward, new Date(roundStartedAt), buildSocialLine(exams)) : buildSocialLine(exams)
}

async function deliverStep(deps: SocialSelftestDeps, message: string, dryRun: boolean): Promise<{ lineSent: string | null; delivery: DeliveryStatus }> {
  if (dryRun) return { lineSent: null, delivery: 'dry_run' }
  try {
    return { lineSent: message, delivery: await deps.sendLine(message) }
  } catch {
    return { lineSent: message, delivery: 'send_failed' }
  }
}

/** 推送失败的一句话：带上缺什么、去哪填，运行记录的报错里直接能看懂。名单没填也算没推出去。 */
function machineErrors(delivery: DeliveryStatus): string[] {
  if (delivery === 'dry_run' || deliveryPassed(delivery)) return []
  const fix = deliveryFix(delivery)
  return [fix ? `没推出去（${delivery}）：${fix.what}。${fix.how}` : `没推出去（${delivery}）`]
}

export function finishOptsFor(receipt: SocialSelftestReceipt): CronRunFinishOpts {
  const opts: CronRunFinishOpts = {
    processed: receipt.clients.length,
    completed: receipt.clients.length,
    failed: 0,
    summary: { ...receipt },
  }
  if (receipt.machine_errors.length > 0) opts.error = receipt.machine_errors.join('；').slice(0, 500)
  return opts
}

/** 跑一轮。返回回执（也写进运行记录的 summary）。 */
export async function runSocialSelftestRound(step: StepTools, deps: SocialSelftestDeps, runId: string, request: SocialSelftestRequest): Promise<SocialSelftestReceipt> {
  const started = await step.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    const now = deps.now()
    return { runLogId, startedAtMs: now.getTime(), roundStartedAt: now.toISOString() }
  })
  const exams = await step.run('exam-round', () => examRound(deps, started.roundStartedAt))
  const steward = await step.run('steward-round', () => stewardRound(deps, exams, started.roundStartedAt))
  const message = messageFor(exams, steward, started.roundStartedAt)
  const sent = await step.run('deliver-line', () => deliverStep(deps, message, request.dryRun))

  const receipt: SocialSelftestReceipt = {
    request_id: started.runLogId,
    round_started_at: started.roundStartedAt,
    trigger: request.trigger,
    dry_run: request.dryRun,
    client_source: 'weekly_loop_enabled',
    clients: exams,
    line: buildSocialLine(exams, request.dryRun),
    steward,
    message,
    agent_items: steward ? buildAgentItems(steward) : [],
    line_sent: sent.lineSent,
    delivery: sent.delivery,
    delivery_fix: deliveryFix(sent.delivery),
    machine_errors: machineErrors(sent.delivery),
    by_design: { read_only: true, no_platform_calls: true, no_publishing: true, no_customer_messages: true },
  }
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOptsFor(receipt))
    return null
  })
  return receipt
}
