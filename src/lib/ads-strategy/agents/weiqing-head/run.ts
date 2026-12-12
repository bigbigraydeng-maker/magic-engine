/**
 * 卫青 · 主脑：一轮怎么跑（编排，依赖全部注入，测试用假的）。
 *
 * 开记录 → 【每个配置了的客户：读数 → 算进度 → 拼候选 → 排先后（模型，失败走固定规则）→ 拼消息】
 * → 在客户框里动手（框放行才做，只停组 / 减预算，经注入的口子交给内核；演练只挑不交）
 * → 推给 ME 自己人（演练不推）→ 写回执（cron_run_logs.summary，job = ads-weiqing-head）。
 *
 * 🔴 主脑这边不碰内核、不碰广告平台、不写库：动手的口子由 Inngest 那一层注入（deps.act），没注入就一件都不做。
 * 🔴 挑和交分开两步、每件各一步：重跑时已经交过的那件直接拿回旧结果，不会再交一次。
 * 🔴 推送跟决定分两步：Telegram 重试不会再调一次模型、不会再花一次钱。
 * 🔴 某个客户读数抛错不拖累别的客户；那家客户照样给 PM 推一行「今天没跑成」，运行记录记失败。
 */
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { cronRunIdFromInngestRun } from '@/lib/cron/run-logger'
import { deliveryFix } from '@/lib/ads-line-selftest/line'
import type { EarlyWarningTelegramStatus } from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { nzToday } from '../../promo-window'
import { buildCandidates } from './candidates'
import { WEIQING_HEAD_CLIENTS, type HeadClientConfig } from './client-config'
import type { HeadFacts } from './facts'
import { buildMessage, withActSection } from './message'
import { dryRunOutcomes, executionOf, planForDraft, submitOne, submitRequestFor, type ActOutcome, type HeadActDeps, type HeadActRecord } from './act'
import type { ActPlan } from './act-plan'
import { actFooter, actLines } from './act-message'
import { buildProgress } from './progress'
import { rankCandidates, type ModelCaller } from './rank'
import type { HeadClientRecord, HeadDelivery, HeadReceipt, RankOutcome } from './types'

export const HEAD_SUBJECT = '卫青早报'

export type HeadDraft = Omit<HeadClientRecord, 'delivery' | 'delivery_fix'>

type ClientFacts = Pick<HeadClientConfig, 'clientId' | 'label'>

export interface DecideArgs {
  cfg: ClientFacts
  facts: HeadFacts
  caller: ModelCaller | null
  /** caller 为 null 时写进记录和消息的原因 */
  noModelReason: string
}

const NO_RANK: RankOutcome = { method: 'none', picks: [], model: null, usage: null, fallbackReason: null }

/** 一家客户的决定。正式跑和考试走同一个函数，只是读数来源不同（考试的读数来自假题诊断）。 */
export async function decideFromFacts(args: DecideArgs): Promise<HeadDraft> {
  const { cfg, facts } = args
  const progress = buildProgress({
    today: facts.today,
    dataThrough: facts.dataThrough,
    goal: facts.goal,
    resultsActual: facts.resultsActual,
    spend: facts.spend,
    adsetSpend: facts.adsetSpend,
    adsetTypes: facts.adsetTypes,
    pageLikes: facts.pageLikes ?? null,
    googleSpend: facts.googleSpend ?? null,
    currency: facts.currency,
    qualified: facts.patrol.qualified,
    patrolDate: facts.patrol.date,
    patrolNote: facts.patrol.note,
    frame: facts.frame,
  })
  const usable = facts.patrol.usable
  const candidates = usable
    ? buildCandidates({
        problems: facts.patrol.problems,
        opportunities: facts.patrol.opportunities,
        patrolCost: facts.patrol.patrolCost,
        units: facts.patrol.units,
        progress,
        zeroSpendDay: facts.zeroSpendDay,
        followup: facts.followup,
      })
    : []
  const rank = usable ? await rankCandidates(progress, candidates, args.caller, args.noModelReason) : NO_RANK
  const message = buildMessage({ label: cfg.label, progress, candidates, rank, patrolUnusable: !usable })
  return { client_id: cfg.clientId, label: cfg.label, progress, candidates, rank, message, execution: 'proposal_only_not_executed', act: null }
}

export interface HeadDeps {
  startRun(runLogId: string): Promise<void>
  finishRun(runLogId: string, startedAtMs: number, opts: CronRunFinishOpts): Promise<void>
  loadFacts(clientId: string, now: Date): Promise<HeadFacts>
  /** 拿调模型的函数；没配 → caller null + 原因 */
  modelCaller(): { caller: ModelCaller | null; reason: string }
  /** 推给 ME 自己人（只认 ADS_ALERT_OPS_CHAT_IDS） */
  send(text: string): Promise<EarlyWarningTelegramStatus>
  now(): Date
  /** 默认 WEIQING_HEAD_CLIENTS；测试可换 */
  clients?: readonly HeadClientConfig[]
  /** 在客户框里动手的口子（读广告组现状 + 交给内核）；不给 = 一件都不做 */
  act?: HeadActDeps
}

export interface StepTools {
  run<T>(id: string, fn: () => Promise<T>): Promise<T>
}

export interface HeadRequest {
  trigger: 'cron' | 'manual'
  /** 演练：照样读数、调模型、拼消息，只是不推 Telegram */
  dryRun: boolean
}

interface Decided {
  drafts: HeadDraft[]
  errors: Array<{ client_id: string; label: string; error: string }>
}

function errText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 200)
}

async function decideAll(deps: HeadDeps, now: Date): Promise<Decided> {
  const out: Decided = { drafts: [], errors: [] }
  const model = deps.modelCaller()
  for (const cfg of deps.clients ?? WEIQING_HEAD_CLIENTS) {
    try {
      const facts = await deps.loadFacts(cfg.clientId, now)
      out.drafts.push(await decideFromFacts({ cfg, facts, caller: model.caller, noModelReason: model.reason }))
    } catch (err) {
      out.errors.push({ client_id: cfg.clientId, label: cfg.label, error: errText(err) })
    }
  }
  return out
}

async function safeSend(deps: HeadDeps, text: string, dryRun: boolean): Promise<HeadDelivery> {
  if (dryRun) return 'dry_run'
  try {
    return await deps.send(text)
  } catch {
    return 'send_failed'
  }
}

function fixFor(delivery: HeadDelivery): HeadClientRecord['delivery_fix'] {
  return delivery === 'dry_run' || delivery === 'not_sent_exam' ? null : deliveryFix(delivery, HEAD_SUBJECT)
}

export function errorLine(label: string, today: string, error: string): string {
  return `${HEAD_SUBJECT} · ${label} · ${today.slice(5)}：今天没跑成——${error}。只是早报缺一期，广告没动。`
}

async function deliverAll(deps: HeadDeps, decided: Decided, dryRun: boolean, today: string) {
  const clients: HeadClientRecord[] = []
  for (const d of decided.drafts) {
    const delivery = await safeSend(deps, d.message, dryRun)
    clients.push({ ...d, delivery, delivery_fix: fixFor(delivery) })
  }
  const errors: HeadReceipt['client_errors'] = []
  for (const e of decided.errors) {
    errors.push({ ...e, delivery: await safeSend(deps, errorLine(e.label, today, e.error), dryRun) })
  }
  return { clients, errors }
}

async function planAll(deps: HeadDeps, decided: Decided, now: Date, today: string): Promise<Array<ActPlan | null>> {
  const plans: Array<ActPlan | null> = []
  for (const d of decided.drafts) plans.push(await planForDraft(d, deps.act, now, today))
  return plans
}

/** 按挑好的交给内核（每件一步），再把动手那一段接进早报。 */
async function actAll(
  step: StepTools, deps: HeadDeps, decided: Decided, plans: ReadonlyArray<ActPlan | null>,
  dryRun: boolean, ctx: { runLogId: string; today: string },
): Promise<Decided> {
  const drafts: HeadDraft[] = []
  for (const [i, d] of decided.drafts.entries()) {
    const plan = plans[i] ?? null
    const act = deps.act
    if (!plan || !act) { drafts.push(d); continue }
    const outcomes: ActOutcome[] = dryRun ? dryRunOutcomes(plan) : []
    if (!dryRun) {
      for (const a of plan.actions) {
        outcomes.push(await step.run(`act-${d.client_id}-${a.no}`, () => submitOne(act, submitRequestFor(d, a, ctx), a)))
      }
    }
    const record: HeadActRecord = { mode: dryRun ? 'dry_run' : 'acted', blocked: plan.blocked, outcomes, skipped: plan.skipped }
    drafts.push({
      ...d,
      act: record,
      execution: executionOf(record),
      message: withActSection(d.message, actLines(record, d.progress, d.rank.picks.length > 0), actFooter(record, d.client_id)),
    })
  }
  return { drafts, errors: decided.errors }
}

/** 这一轮实际碰没碰东西，照实算。 */
export function byDesignOf(clients: readonly HeadClientRecord[]): HeadReceipt['by_design'] {
  const submitted = clients.some(c => c.act?.mode === 'acted' && c.act.outcomes.length > 0)
  const proposalOnly = clients.every(c => c.execution === 'proposal_only_not_executed')
  return { proposal_only: proposalOnly, no_kernel_actions: !submitted, no_ad_platform_calls: !submitted, no_customer_messages: true }
}

const DELIVERED: readonly HeadDelivery[] = ['sent', 'partial_sent', 'dry_run']

/** 运行记录：读数抛错的客户和没推出去的早报都算失败，「自动任务体检」会把它放进今日待办。 */
export function finishOptsFor(receipt: HeadReceipt): CronRunFinishOpts {
  const undelivered = receipt.clients.filter(c => !DELIVERED.includes(c.delivery))
  const problems = [
    ...receipt.client_errors.map(e => `${e.label} 没跑成：${e.error}`),
    ...undelivered.map(c => `${c.label} 早报没推出去（${c.delivery}）${c.delivery_fix ? `：${c.delivery_fix.what}。${c.delivery_fix.how}` : ''}`),
  ]
  const opts: CronRunFinishOpts = {
    processed: receipt.clients.length + receipt.client_errors.length,
    completed: receipt.clients.length - undelivered.length,
    failed: receipt.client_errors.length + undelivered.length,
    summary: { ...receipt },
  }
  if (problems.length > 0) opts.error = problems.join('；').slice(0, 500)
  return opts
}

export async function runHeadRound(step: StepTools, deps: HeadDeps, runId: string, request: HeadRequest): Promise<HeadReceipt> {
  const started = await step.run('log-start', async () => {
    const runLogId = cronRunIdFromInngestRun(runId)
    await deps.startRun(runLogId)
    const now = deps.now()
    return { runLogId, startedAtMs: now.getTime(), startedAt: now.toISOString() }
  })
  const decided = await step.run('decide', () => decideAll(deps, new Date(started.startedAt)))
  const today = nzToday(started.startedAtMs)
  const plans = await step.run('plan-act', () => planAll(deps, decided, new Date(started.startedAt), today))
  const acted = await actAll(step, deps, decided, plans, request.dryRun, { runLogId: started.runLogId, today })
  const delivered = await step.run('deliver', () => deliverAll(deps, acted, request.dryRun, today))
  const receipt: HeadReceipt = {
    request_id: started.runLogId,
    trigger: request.trigger,
    dry_run: request.dryRun,
    started_at: started.startedAt,
    client_ids: [...delivered.clients.map(c => c.client_id), ...delivered.errors.map(e => e.client_id)],
    exam_round_started_at: null,
    clients: delivered.clients,
    client_errors: delivered.errors,
    by_design: byDesignOf(delivered.clients),
  }
  await step.run('log-finish', async () => {
    await deps.finishRun(started.runLogId, started.startedAtMs, finishOptsFor(receipt))
    return null
  })
  return receipt
}
