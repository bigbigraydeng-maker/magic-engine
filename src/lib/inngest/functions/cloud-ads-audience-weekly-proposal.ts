/**
 * 广告「找人」每周提议（每周一新西兰 08:30）：给开着的客户各算一遍找人台账 + 断点 + 上周成绩，
 * 请模型提 0–2 群「本周想试」，校验后推一条 Telegram 给 ME 自己人。结尾固定「以上是提议，开投要你点头。」
 * 图纸：docs/specs/2026-12-05-ads-audience-ledger-v1.md。
 *
 * 🔴 只提议：不建、不改、不删任何名单，不改广告 / 预算 / 开关 / 找人目标，不花广告钱。
 * 🔴 开着哪些客户只看 ADS_AUDIENCE_LEDGER_CLIENT_IDS（逗号隔开）；没填 = 一个都不跑，回执写「没有客户开着」。
 * 🔴 只有 Inngest 定时器叫醒（inngest/scheduled.timer）才真推；别的叫醒——手动事件
 *    ads/audience.weekly_proposal.requested、后台 Invoke、重跑——一律看 data.dry_run，不写 = 演练（只算、消息原文进回执、不推）。
 *    data.clientId 只跑那一个客户。演练也会调一次模型（每客户一次，有少量花费）。
 * 🔴 每个客户分三步（读台账 / 问模型 / 拼消息并推），单步留在网关约 125 秒以内（PITFALLS F8）；
 *    编排 retries: 2 只重跑挂掉的那一步；重试耗尽 onFailure 把停在「在跑」的运行记录收成失败。
 * 回执：cron_run_logs（job_name = ads-audience-weekly-proposal），每个客户一行；真推时不存消息原文。
 * 新增函数部署后必须去 Inngest 后台 Sync 一次。
 */
import type { GetStepTools } from 'inngest'
import { inngest, CLOUD_FN_PREFIX } from '../client'
import { cronRunHandle, failOpenCronRuns, startCronRunId } from '@/lib/cron/run-logger'
import {
  failedClientReceipt,
  finishWeekly,
  modelSkipped,
  prepareWeekly,
  SKIPPED_MODEL_ANSWER,
  type PreparedWeekly,
  type PreparedWeeklyOk,
  type WeeklyClientReceipt,
} from '@/lib/ads-strategy/audience-ledger/run'
import { askModelForProposals, type ModelAnswer } from '@/lib/ads-strategy/audience-ledger/weekly-proposal-model'

export const AUDIENCE_WEEKLY_FUNCTION_ID = `${CLOUD_FN_PREFIX}ads-audience-weekly-proposal`
/** 每周一新西兰 08:30（PM 早上看得到）。登记表里抄这一条、去掉 TZ 前缀。 */
export const AUDIENCE_WEEKLY_CRON = 'TZ=Pacific/Auckland 30 8 * * 1'
export const AUDIENCE_WEEKLY_EVENT = 'ads/audience.weekly_proposal.requested'
export const AUDIENCE_WEEKLY_JOB = 'ads-audience-weekly-proposal'
export const AUDIENCE_WEEKLY_CLIENTS_ENV = 'ADS_AUDIENCE_LEDGER_CLIENT_IDS'
/** Inngest 定时器叫醒时的事件名。只有它算「定时」。 */
export const SCHEDULED_TIMER_EVENT = 'inngest/scheduled.timer'

export interface AudienceClientRun extends WeeklyClientReceipt {
  /** 演练时本该发出去的消息原文；真推时为 null（原文已经在 Telegram 里，不再存进运行记录） */
  message: string | null
}

export interface AudienceWeeklyReceipt {
  kind: 'tick'
  status: 'done' | 'no_clients'
  trigger: 'cron' | 'event'
  dry_run: boolean
  clients: AudienceClientRun[]
  failures: string[]
  note: string | null
}

export interface AudienceWeeklyDeps {
  now: () => Date
  enabledClientIds: () => string[]
  /** 第一步：读台账 + 断点 + 上周成绩 */
  prepare: (clientId: string, nowMs: number) => Promise<PreparedWeekly>
  /** 第二步：问模型 */
  ask: (facts: string) => Promise<ModelAnswer>
  /** 第三步：校验 → 拼消息 → 推 → 回执 */
  finish: (prepared: PreparedWeeklyOk, answer: ModelAnswer, dryRun: boolean) => Promise<AudienceClientRun>
  startRun: () => Promise<string>
  finishRun: (input: { runId: string; startedAt: number; processed: number; completed: number; failed: number; summary: Record<string, unknown>; error?: string }) => Promise<void>
}

type StepLike = GetStepTools<typeof inngest>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 逗号隔开的客户编号；不是编号的丢掉。 */
export function parseClientIds(raw: string | undefined): string[] {
  return [...new Set((raw ?? '').split(',').map(s => s.trim()).filter(s => UUID_RE.test(s)))]
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 非定时叫醒：clientId 只跑一个（必须在开着的名单里）；dry_run 不写 = 演练。 */
export function requestFromEvent(data: unknown, enabled: string[]): { ids: string[]; dryRun: boolean; note: string | null } {
  const d = isRecord(data) ? data : {}
  const dryRun = d.dry_run !== false
  if (typeof d.clientId !== 'string') return { ids: enabled, dryRun, note: null }
  if (!enabled.includes(d.clientId)) return { ids: [], dryRun, note: `客户 ${d.clientId} 不在开着的名单里` }
  return { ids: [d.clientId], dryRun, note: null }
}

async function runOne(deps: AudienceWeeklyDeps, step: StepLike, id: string, nowMs: number, dryRun: boolean): Promise<AudienceClientRun> {
  const prepared = (await step.run(`ledger-${id}`, () => deps.prepare(id, nowMs))) as PreparedWeekly
  if (!prepared.ok) return { ...failedClientReceipt(id, dryRun, prepared.error, prepared.prepareMs), message: null }
  // 台账不全时不请模型（也就没有这一步）
  const answer = modelSkipped(prepared)
    ? SKIPPED_MODEL_ANSWER
    : ((await step.run(`model-${id}`, () => deps.ask(prepared.facts))) as ModelAnswer)
  return (await step.run(`send-${id}`, () => deps.finish(prepared, answer, dryRun))) as AudienceClientRun
}

async function tick(deps: AudienceWeeklyDeps, step: StepLike, trigger: 'cron' | 'event', data: unknown): Promise<AudienceWeeklyReceipt> {
  // 「现在」在步骤里取一次：重跑时跟第一次一样，台账算的还是同一周
  const started = await step.run('start-run', async () => ({ runId: await deps.startRun(), startedAt: deps.now().getTime() }))
  const enabled = deps.enabledClientIds()
  const req = trigger === 'cron' ? { ids: enabled, dryRun: false, note: null } : requestFromEvent(data, enabled)
  const clients: AudienceClientRun[] = []
  for (const id of req.ids) clients.push(await runOne(deps, step, id, started.startedAt, req.dryRun))
  const failures = clients.filter(c => !c.ok).map(c => `${c.client_id}:${c.error ?? 'unknown'}`)
  const receipt: AudienceWeeklyReceipt = {
    kind: 'tick', status: req.ids.length === 0 ? 'no_clients' : 'done', trigger, dry_run: req.dryRun, clients, failures,
    note: req.note ?? (enabled.length === 0 ? `没有客户开着（${AUDIENCE_WEEKLY_CLIENTS_ENV} 没填）` : null),
  }
  await step.run('finish-run', async () => {
    await deps.finishRun({
      runId: started.runId, startedAt: started.startedAt, processed: clients.length,
      completed: clients.filter(c => c.ok).length, failed: failures.length,
      summary: { ...receipt }, error: failures.length > 0 ? failures.join('; ').slice(0, 500) : undefined,
    })
    return null
  })
  return receipt
}

export function createAudienceWeeklyFunction(deps: AudienceWeeklyDeps, failOpen: typeof failOpenCronRuns = failOpenCronRuns) {
  return inngest.createFunction(
    {
      id: AUDIENCE_WEEKLY_FUNCTION_ID,
      name: 'Ads audience ledger: weekly propose-only "which audiences to try" (read-only)',
      concurrency: { limit: 1 },
      // 编排函数：只重跑挂掉的那一步（已跑完的步骤不重跑，不会重复推）
      retries: 2,
      onFailure: async ({ event, error }) => {
        const message = error?.message
          || (event.data as { error?: { message?: string } } | undefined)?.error?.message
          || '未知错误'
        const ts = (event as { ts?: number }).ts
        await failOpen(AUDIENCE_WEEKLY_JOB, `重试耗尽后仍失败：${message}`, { startedBefore: new Date(typeof ts === 'number' ? ts : Date.now()) })
      },
    },
    [{ cron: AUDIENCE_WEEKLY_CRON }, { event: AUDIENCE_WEEKLY_EVENT }],
    async ({ event, step }) => tick(deps, step, event.name === SCHEDULED_TIMER_EVENT ? 'cron' : 'event', event.data),
  )
}

/** 生产实例。 */
export const adsAudienceWeeklyProposal = createAudienceWeeklyFunction({
  now: () => new Date(),
  enabledClientIds: () => parseClientIds(process.env[AUDIENCE_WEEKLY_CLIENTS_ENV]),
  prepare: (clientId, nowMs) => prepareWeekly(clientId, { nowMs }),
  ask: askModelForProposals,
  finish: async (prepared, answer, dryRun) => {
    try {
      const r = await finishWeekly(prepared, answer, { dryRun })
      return { ...r.receipt, message: dryRun ? r.message : null }
    } catch (e) {
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 200)
      return { ...failedClientReceipt(prepared.clientId, dryRun, error, prepared.prepareMs), message: null }
    }
  },
  startRun: () => startCronRunId(AUDIENCE_WEEKLY_JOB),
  finishRun: async ({ runId, startedAt, ...rest }) => {
    await cronRunHandle(AUDIENCE_WEEKLY_JOB, runId, startedAt).finish(rest)
  },
})
