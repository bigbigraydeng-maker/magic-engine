/**
 * 找人 · 每周提议，一个客户跑一遍。分三段，定时函数里各是一步（单步留在网关约 125 秒以内，PITFALLS F8）：
 *   prepareWeekly：读台账（只算客户自己的广告组）+ 断点 + 上周成绩 + 给模型的事实
 *   模型：请模型提 0–2 群（weekly-proposal-model.ts）
 *   finishWeekly：校验 → 拼消息 → （不演练才）推 Telegram → 回执
 *
 * 🔴 只提议：这里不建、不改、不删任何名单，不改广告 / 预算 / 开关。唯一外发 = 给 ME 自己人推一条 Telegram。
 * 🔴 演练（dryRun）只算、只返回消息原文，不推。
 * 🔴 不演练却没推出去（没配机器人 / 没有对话编号 / 发送失败）= 这个客户这次失败，不能记成功。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { loadQualifiedBlock, unitsForQualified } from '@/lib/ads-strategy/portfolio/qualified-leads-loader'
import {
  QUALIFIED_WINDOW_DAYS,
  type QualifiedBlock,
  type QualifiedRow,
  type QualifiedUnitRef,
} from '@/lib/ads-strategy/portfolio/qualified-leads'
import type { DiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/types'
import type { OutcomeStep } from '@/lib/ads-strategy/portfolio/outcome-ladder'
import { resolveCoreMetric } from '@/lib/ads-strategy/rules/core-metric'
import { loadEarlyWarningRecipients } from '@/lib/ads-strategy/monitoring/predictive-early-warning/fde-outreach'
import { loadChatIdsForClientRecipients } from '@/lib/ads-strategy/monitoring/predictive-early-warning/fde-telegram-persist'
import {
  deliverEarlyWarningTelegram,
  type EarlyWarningTelegramStatus,
} from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { ledgerRefs } from './build'
import { shiftDay } from './breakpoints'
import type { LedgerLoad, SpendRow } from './loader'
import { readAudienceLedger } from './read'
import type { AdsetInput, AudienceLedger, Breakpoint } from './types'
import {
  buildModelFacts,
  formatWeeklyMessage,
  suggestedTestDailyBudget,
  validateProposals,
  type ModelStatus,
  type DropReason,
  type ValidatedProposals,
  type WeeklyContext,
  type WeeklyUnitInput,
} from './weekly-proposal'
import { askModelForProposals, type AskModel, type ModelAnswer, type ModelAttempt } from './weekly-proposal-model'

export interface WeeklyRunDeps {
  askModel: AskModel
  loadChatIds: (clientId: string) => Promise<string[]>
  sendTelegram: (chatIds: string[], text: string) => Promise<EarlyWarningTelegramStatus>
}

export interface WeeklyClientReceipt {
  client_id: string
  ok: boolean
  error: string | null
  as_of: string | null
  breakpoints: string[]
  model_status: ModelStatus
  model_error: string | null
  model_cost_usd: number
  proposals_kept: number
  proposals_dropped: number
  /** 每条被丢的提议一个原因代号（只记代号，不记内容）；没有就是空数组 */
  proposals_drop_reasons?: DropReason[]
  /** 模型原话（用上的那次）：只有演练才存，真推时一律 null（跟消息原文同一个规矩） */
  model_raw?: string | null
  /** 有没有带着原因重问模型 */
  model_retried?: boolean
  /** 每次问模型的状态、条数、原因代号（不含原话）；没问过模型为空数组 */
  model_attempts?: ModelAttempt[]
  /** 用的是第几次的回答（从 1 数）；没问过为 null */
  model_chosen_attempt?: number | null
  /** 每次的原话：只有演练才存，真推时一律 null */
  model_raw_attempts?: (string | null)[] | null
  delivery: EarlyWarningTelegramStatus | 'dry_run' | 'not_sent'
  dry_run: boolean
  message_chars: number
  /** 各组成绩读不到的原因；null = 读到了（读不到时消息里也写明了） */
  weekly_error: string | null
  /** 读台账那一步用了多少毫秒（看真实耗时分布，PITFALLS F8）；没跑到为 null */
  prepare_ms: number | null
}

export interface WeeklyClientResult {
  receipt: WeeklyClientReceipt
  message: string | null
  ledger: AudienceLedger | null
  breakpoints: Breakpoint[]
}

/** 第一段的结果。只放能过 JSON 的东西（Inngest 会把步骤返回值存下来）；没有客人个人信息。 */
export interface PreparedWeeklyOk {
  ok: true
  clientId: string
  ledger: AudienceLedger
  breakpoints: Breakpoint[]
  facts: string
  ctx: WeeklyContext
  budget: number | null
  ledgerUrl: string
  weeklyError: string | null
  prepareMs: number
}

export type PreparedWeekly = PreparedWeeklyOk | { ok: false; clientId: string; error: string; prepareMs: number }

/** 后台网址（跟广告日报、预警邮件同一个）。 */
const DASHBOARD_ORIGIN = 'https://app.magicengine.com.au'

/**
 * 推给谁：服务器设置 ADS_ALERT_OPS_CHAT_IDS 里的 ME 自己人 + 这个客户在 ME 的内部负责人（只认内部邮箱）。
 * 跟广告预警同一个取人口径（loadEarlyWarningRecipients）；负责人名单读不到会直接报错，这一步记失败，不当成「没人」。
 */
async function loadInternalChatIds(clientId: string): Promise<string[]> {
  const { fde, opsChatIds } = await loadEarlyWarningRecipients(supabaseAdmin, clientId)
  const fdeChatIds = fde.length === 0
    ? []
    : await loadChatIdsForClientRecipients(supabaseAdmin, clientId, fde.map(r => r.portalUserId))
  return [...new Set([...opsChatIds, ...fdeChatIds])]
}

const defaultDeps: WeeklyRunDeps = {
  askModel: askModelForProposals,
  loadChatIds: loadInternalChatIds,
  sendTelegram: (chatIds, text) => deliverEarlyWarningTelegram(chatIds, text),
}

export function failedClientReceipt(clientId: string, dryRun: boolean, error: string, prepareMs: number | null = null): WeeklyClientReceipt {
  return {
    client_id: clientId, ok: false, error, as_of: null, breakpoints: [], model_status: 'skipped', model_error: null,
    model_cost_usd: 0, proposals_kept: 0, proposals_dropped: 0, proposals_drop_reasons: [], model_raw: null,
    model_retried: false, model_attempts: [], model_chosen_attempt: null, model_raw_attempts: null,
    delivery: 'not_sent', dry_run: dryRun, message_chars: 0,
    weekly_error: null, prepare_ms: prepareMs,
  }
}

function sumSpend(rows: SpendRow[], adsetIds: ReadonlySet<string>, from: string, to: string): number {
  return rows
    .filter(r => adsetIds.has(r.adsetId) && r.day >= from && r.day <= to)
    .reduce((s, r) => s + r.spend, 0)
}

export interface WeeklyUnitsResult {
  units: WeeklyUnitInput[]
  qualifiedConfigured: boolean
  qualifiedReadFailed: boolean
}

/**
 * 上周成绩（纯）：跟成绩单合格块同一套「预算单位」（整系列控预算的按系列，否则按组），单位已按归属切过。
 * 合格块读到了、某个单位没有对应行 = 近 30 天 0 个客人（合格块只给有客人的单位出行），不是「读不到」。
 */
export function toWeeklyUnits(args: {
  units: QualifiedUnitRef[]
  block: QualifiedBlock | { error: string }
  adsets: AdsetInput[]
  spendRows: SpendRow[]
  asOf: string
  clientPrimary: OutcomeStep | null
}): WeeklyUnitsResult {
  const { block, asOf } = args
  const readFailed = 'error' in block
  const configured = !readFailed && block.configured
  const rows = new Map<string, QualifiedRow>(readFailed ? [] : block.rows.map(r => [r.id, r]))
  const adsetById = new Map(args.adsets.map(a => [a.id, a]))
  const units = args.units.map((u): WeeklyUnitInput => {
    const ids = new Set(u.adsetIds)
    const resultType = u.adsetIds
      .map(id => adsetById.get(id))
      .map(a => (a ? resolveCoreMetric({ destinationType: a.destinationType, optimizationGoal: a.optimizationGoal, clientPrimary: args.clientPrimary }) : null))
      .find(m => m !== null) ?? null
    const row = rows.get(u.id)
    return {
      id: u.id,
      name: u.name,
      lastWeekSpend: sumSpend(args.spendRows, ids, shiftDay(asOf, -7), shiftDay(asOf, -1)),
      resultType,
      leads30d: configured ? (row?.leads ?? 0) : (row ? row.leads : null),
      qualified30d: configured ? (row?.qualified.total ?? 0) : null,
      // 跟合格客人同一段日子：成绩单按昨天往前 30 天算
      spend30d: sumSpend(args.spendRows, ids, shiftDay(asOf, -QUALIFIED_WINDOW_DAYS), shiftDay(asOf, -1)),
    }
  })
  return { units, qualifiedConfigured: configured, qualifiedReadFailed: readFailed }
}

async function loadWeeklyUnits(diagnosis: DiagnosisInput | null, load: LedgerLoad): Promise<WeeklyUnitsResult & { error: string | null }> {
  const empty = { units: [], qualifiedConfigured: false, qualifiedReadFailed: false }
  if (diagnosis === null) return { ...empty, error: '读成绩单数据出错' }
  try {
    const block = await loadQualifiedBlock(diagnosis)
    const units = unitsForQualified(diagnosis)
    return {
      ...toWeeklyUnits({
        units, block, adsets: load.input.adsets, spendRows: load.spendRows, asOf: load.input.asOfDate,
        clientPrimary: diagnosis.outcome.primary,
      }),
      error: null,
    }
  } catch (e) {
    console.error('[audience-ledger] weekly units failed', { clientId: diagnosis.clientId, message: e instanceof Error ? e.message : String(e) })
    return { ...empty, error: '读各组成绩出错' }
  }
}

function weekLabel(asOf: string): string {
  return `${shiftDay(asOf, -7).slice(5)} ~ ${shiftDay(asOf, -1).slice(5)}`
}

/** 第一段：读台账 + 断点 + 上周成绩 + 给模型的事实。永不抛。 */
export async function prepareWeekly(clientId: string, opts: { nowMs: number }): Promise<PreparedWeekly> {
  const t0 = Date.now()
  try {
    const read = await readAudienceLedger(clientId, { nowMs: opts.nowMs, fetchDetails: true })
    if ('error' in read) return { ok: false, clientId, error: read.error, prepareMs: Date.now() - t0 }
    const weekly = await loadWeeklyUnits(read.diagnosis, read.load)
    const ctx: WeeklyContext = {
      clientLabel: read.clientLabel,
      weekLabel: weekLabel(read.ledger.asOfDate),
      qualifiedConfigured: weekly.qualifiedConfigured,
      units: weekly.units,
      unitsReadFailed: weekly.error !== null,
      qualifiedReadFailed: weekly.qualifiedReadFailed,
    }
    return {
      ok: true, clientId, ledger: read.ledger, breakpoints: read.breakpoints,
      facts: buildModelFacts(read.ledger, read.breakpoints), ctx, budget: suggestedTestDailyBudget(weekly.units),
      ledgerUrl: `${DASHBOARD_ORIGIN}/dashboard/clients/${encodeURIComponent(clientId)}/ads-health/audience-ledger`,
      weeklyError: weekly.error, prepareMs: Date.now() - t0,
    }
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200)
    return { ok: false, clientId, error, prepareMs: Date.now() - t0 }
  }
}

async function deliver(deps: WeeklyRunDeps, clientId: string, message: string, dryRun: boolean): Promise<WeeklyClientReceipt['delivery']> {
  if (dryRun) return 'dry_run'
  try {
    return await deps.sendTelegram(await deps.loadChatIds(clientId), message)
  } catch {
    return 'send_failed'
  }
}

/**
 * 台账不全（有账户核实不了哪些组是这个客户的）时不请模型：模型会把「没算进来」读成「没人用」，
 * 提议去试其实正在用的名单（子牙、魏征第二轮）。
 */
export function modelSkipped(p: PreparedWeeklyOk): boolean {
  return p.ledger.adsetScope === 'partial'
}

/** 没请模型时的「回答」：不花钱、不算错。 */
export const SKIPPED_MODEL_ANSWER: ModelAnswer = { text: null, costUsd: 0, error: null }

/** 第三段：校验模型提议 → 拼消息 → （不演练才）推 → 回执。 */
export async function finishWeekly(
  p: PreparedWeeklyOk,
  answer: ModelAnswer,
  opts: { dryRun: boolean; deps?: Partial<WeeklyRunDeps> },
): Promise<WeeklyClientResult> {
  const deps: WeeklyRunDeps = { ...defaultDeps, ...opts.deps }
  const proposals: ValidatedProposals = modelSkipped(p)
    ? { kept: [], dropped: 0, status: 'skipped' }
    : validateProposals(answer.text, ledgerRefs(p.ledger), p.facts)
  const message = formatWeeklyMessage({
    ctx: p.ctx, ledger: p.ledger, breakpoints: p.breakpoints, proposals, budget: p.budget, ledgerUrl: p.ledgerUrl,
  })
  const delivery = await deliver(deps, p.clientId, message, opts.dryRun)
  const undelivered = !opts.dryRun && delivery !== 'sent' && delivery !== 'partial_sent'
  const receipt: WeeklyClientReceipt = {
    client_id: p.clientId, ok: !undelivered, error: undelivered ? `消息没推出去：${delivery}` : null,
    as_of: p.ledger.asOfDate, breakpoints: p.breakpoints.map(b => b.code),
    model_status: proposals.status, model_error: answer.error, model_cost_usd: answer.costUsd,
    proposals_kept: proposals.kept.length, proposals_dropped: proposals.dropped,
    proposals_drop_reasons: proposals.dropReasons ?? [],
    model_raw: opts.dryRun && answer.text !== null ? answer.text.slice(0, 4000) : null,
    model_retried: (answer.attempts?.length ?? 0) > 1,
    model_attempts: answer.attempts ?? [],
    model_chosen_attempt: answer.chosenAttempt ?? null,
    model_raw_attempts: opts.dryRun ? (answer.rawAttempts ?? []).map(t => (t === null ? null : t.slice(0, 4000))) : null,
    delivery, dry_run: opts.dryRun,
    message_chars: message.length, weekly_error: p.weeklyError, prepare_ms: p.prepareMs,
  }
  return { receipt, message, ledger: p.ledger, breakpoints: p.breakpoints }
}

/** 一口气跑完三段（不分步骤；定时函数里是分开的三步）。永不抛：出错写进回执。 */
export async function runWeeklyProposalForClient(
  clientId: string,
  opts: { nowMs: number; dryRun: boolean; deps?: Partial<WeeklyRunDeps> },
): Promise<WeeklyClientResult> {
  const deps: WeeklyRunDeps = { ...defaultDeps, ...opts.deps }
  const prepared = await prepareWeekly(clientId, { nowMs: opts.nowMs })
  if (!prepared.ok) {
    return { receipt: failedClientReceipt(clientId, opts.dryRun, prepared.error, prepared.prepareMs), message: null, ledger: null, breakpoints: [] }
  }
  const answer = modelSkipped(prepared) ? SKIPPED_MODEL_ANSWER : await deps.askModel(prepared.facts)
  return finishWeekly(prepared, answer, { dryRun: opts.dryRun, deps })
}
