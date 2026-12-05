/**
 * 找人 · 每周提议，一个客户跑一遍：读库 → 台账 → 断点 → 上周成绩 → 模型提议 → 校验 → 拼消息 → （不演练才）推 Telegram。
 *
 * 🔴 只提议：这里不建、不改、不删任何名单，不改广告 / 预算 / 开关。唯一外发 = 给这个客户的 ME 内部负责人推一条 Telegram。
 * 🔴 演练（dryRun）只算、只返回消息原文，不推。
 */

import { supabaseAdmin } from '@/lib/supabase'
import { loadDiagnosisInput } from '@/lib/ads-strategy/portfolio/diagnostics/loader'
import { loadQualifiedBlock, unitsForQualified } from '@/lib/ads-strategy/portfolio/qualified-leads-loader'
import { QUALIFIED_WINDOW_DAYS, type QualifiedRow } from '@/lib/ads-strategy/portfolio/qualified-leads'
import { resolveCoreMetric } from '@/lib/ads-strategy/rules/core-metric'
import { listFdePortalRecipients } from '@/lib/ads-strategy/monitoring/predictive-early-warning/fde-outreach'
import { loadChatIdsForClientRecipients } from '@/lib/ads-strategy/monitoring/predictive-early-warning/fde-telegram-persist'
import {
  deliverEarlyWarningTelegram,
  type EarlyWarningTelegramStatus,
} from '@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram'
import { buildLedger, ledgerRefs } from './build'
import { detectBreakpoints, shiftDay } from './breakpoints'
import { loadLedgerInput, type LedgerLoad } from './loader'
import type { AudienceLedger, Breakpoint } from './types'
import {
  buildModelFacts,
  formatWeeklyMessage,
  suggestedTestDailyBudget,
  validateProposals,
  type ModelStatus,
  type WeeklyContext,
  type WeeklyUnitInput,
} from './weekly-proposal'
import { askModelForProposals, type AskModel } from './weekly-proposal-model'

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
  delivery: EarlyWarningTelegramStatus | 'dry_run' | 'not_sent'
  dry_run: boolean
  message_chars: number
}

export interface WeeklyClientResult {
  receipt: WeeklyClientReceipt
  message: string | null
  ledger: AudienceLedger | null
  breakpoints: Breakpoint[]
}

/** 后台网址（跟广告日报、预警邮件同一个）。 */
const DASHBOARD_ORIGIN = 'https://app.magicengine.com.au'

/** ME 自己人的 Telegram 对话编号（服务器设置，逗号隔开）。跟广告线自测共用一个设置。 */
export const OPS_CHAT_IDS_ENV = 'ADS_ALERT_OPS_CHAT_IDS'

export function readOpsChatIds(raw: string | undefined): string[] {
  return (raw ?? '').split(',').map(s => s.trim()).filter(s => /^-?\d+$/.test(s))
}

/** 推给谁：服务器设置里的 ME 自己人 + 这个客户在 ME 的内部负责人（只认内部邮箱，见 listFdePortalRecipients）。 */
async function loadInternalChatIds(clientId: string): Promise<string[]> {
  const ops = readOpsChatIds(process.env[OPS_CHAT_IDS_ENV])
  const recipients = await listFdePortalRecipients(supabaseAdmin, clientId)
  const fde = recipients.length === 0
    ? []
    : await loadChatIdsForClientRecipients(supabaseAdmin, clientId, recipients.map(r => r.portalUserId))
  return [...new Set([...ops, ...fde])]
}

const defaultDeps: WeeklyRunDeps = {
  askModel: askModelForProposals,
  loadChatIds: loadInternalChatIds,
  sendTelegram: (chatIds, text) => deliverEarlyWarningTelegram(chatIds, text),
}

export function failedClientReceipt(clientId: string, dryRun: boolean, error: string): WeeklyClientReceipt {
  return {
    client_id: clientId, ok: false, error, as_of: null, breakpoints: [], model_status: 'skipped', model_error: null,
    model_cost_usd: 0, proposals_kept: 0, proposals_dropped: 0, delivery: 'not_sent', dry_run: dryRun, message_chars: 0,
  }
}

function sumSpend(load: LedgerLoad, adsetIds: ReadonlySet<string>, from: string, to: string): number {
  return load.spendRows
    .filter(r => adsetIds.has(r.adsetId) && r.day >= from && r.day <= to)
    .reduce((s, r) => s + r.spend, 0)
}

/** 上周成绩用的「预算单位」：跟成绩单合格块同一套单位（整系列控预算的按系列，否则按组）。 */
async function loadWeeklyUnits(clientId: string, load: LedgerLoad, nowMs: number): Promise<{ units: WeeklyUnitInput[]; qualifiedConfigured: boolean }> {
  const asOf = load.input.asOfDate
  const input = await loadDiagnosisInput(clientId, shiftDay(asOf, -1), new Date(nowMs).toISOString())
  const block = await loadQualifiedBlock(input)
  const rows = new Map<string, QualifiedRow>('error' in block ? [] : block.rows.map(r => [r.id, r]))
  const adsetById = new Map(load.input.adsets.map(a => [a.id, a]))
  const units = unitsForQualified(input).map((u): WeeklyUnitInput => {
    const ids = new Set(u.adsetIds)
    const resultType = u.adsetIds
      .map(id => adsetById.get(id))
      .map(a => (a ? resolveCoreMetric({ destinationType: a.destinationType, optimizationGoal: a.optimizationGoal, clientPrimary: input.outcome.primary }) : null))
      .find(m => m !== null) ?? null
    const row = rows.get(u.id)
    return {
      id: u.id,
      name: u.name,
      lastWeekSpend: sumSpend(load, ids, shiftDay(asOf, -7), shiftDay(asOf, -1)),
      resultType,
      leads30d: row ? row.leads : null,
      qualified30d: row ? row.qualified.total : null,
      // 跟合格客人同一段日子：成绩单按昨天往前 30 天算
      spend30d: sumSpend(load, ids, shiftDay(asOf, -QUALIFIED_WINDOW_DAYS), shiftDay(asOf, -1)),
    }
  })
  return { units, qualifiedConfigured: !('error' in block) && block.configured }
}

function weekLabel(asOf: string): string {
  return `${shiftDay(asOf, -7).slice(5)} ~ ${shiftDay(asOf, -1).slice(5)}`
}

async function deliver(deps: WeeklyRunDeps, clientId: string, message: string, dryRun: boolean): Promise<WeeklyClientReceipt['delivery']> {
  if (dryRun) return 'dry_run'
  try {
    return await deps.sendTelegram(await deps.loadChatIds(clientId), message)
  } catch {
    return 'send_failed'
  }
}

/** 跑一个客户。永不抛：出错写进回执。 */
export async function runWeeklyProposalForClient(
  clientId: string,
  opts: { nowMs: number; dryRun: boolean; deps?: Partial<WeeklyRunDeps> },
): Promise<WeeklyClientResult> {
  const deps: WeeklyRunDeps = { ...defaultDeps, ...opts.deps }
  const load = await loadLedgerInput(clientId, { nowMs: opts.nowMs, fetchDetails: true })
  if ('error' in load) return { receipt: failedClientReceipt(clientId, opts.dryRun, load.error), message: null, ledger: null, breakpoints: [] }
  const ledger = buildLedger(load.input)
  const breakpoints = detectBreakpoints(ledger)
  const weekly = await loadWeeklyUnits(clientId, load, opts.nowMs).catch(() => ({ units: [], qualifiedConfigured: false }))
  const facts = buildModelFacts(ledger, breakpoints)
  const answer = await deps.askModel(facts)
  const proposals = validateProposals(answer.text, ledgerRefs(ledger), facts)
  const ctx: WeeklyContext = { clientLabel: load.clientLabel, weekLabel: weekLabel(ledger.asOfDate), ...weekly }
  const ledgerUrl = `${DASHBOARD_ORIGIN}/dashboard/clients/${encodeURIComponent(clientId)}/ads-health/audience-ledger`
  const message = formatWeeklyMessage({ ctx, ledger, breakpoints, proposals, budget: suggestedTestDailyBudget(weekly.units), ledgerUrl })
  const delivery = await deliver(deps, clientId, message, opts.dryRun)
  const receipt: WeeklyClientReceipt = {
    client_id: clientId, ok: true, error: null, as_of: ledger.asOfDate, breakpoints: breakpoints.map(b => b.code),
    model_status: proposals.status, model_error: answer.error, model_cost_usd: answer.costUsd,
    proposals_kept: proposals.kept.length, proposals_dropped: proposals.dropped, delivery, dry_run: opts.dryRun,
    message_chars: message.length,
  }
  return { receipt, message, ledger, breakpoints }
}
