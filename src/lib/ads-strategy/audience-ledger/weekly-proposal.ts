/**
 * 广告「找人」台账 · 每周提议（纯函数）。
 *
 * 输入台账 + 断点，输出：各组成绩、断点、本周想试的人群。
 * 🔴 纯：不联网、不读库、不取当前时间、不 import '@/lib/…'。
 * 🔴 只提议、不动手：模型只出 JSON，数字和 refs 都要对得上台账。
 */

import type { AudienceLedger, Breakpoint } from './types'
import { TELEGRAM_MAX_CHARS, WEEKLY_MAX_PROPOSALS, WEEKLY_MIN_QUALIFIED_SAMPLE, WEEKLY_TEST_BUDGET_SHARE } from './thresholds'

export interface WeeklyUnitInput {
  id: string
  name: string | null
  /** 上周 7 天花费 */
  lastWeekSpend: number
  /** 这组按什么结果判：'lead' 表单 / 'messaging_started' 私信 / null = 攒播放量、互动等，不按合格客人判 */
  resultType: 'lead' | 'messaging_started' | null
  /** 近 30 天这组带来的客人；读不到 null */
  leads30d: number | null
  /** 近 30 天合格客人；读不到 null */
  qualified30d: number | null
  /** 近 30 天花费 */
  spend30d: number
}

export interface WeeklyContext {
  clientLabel: string
  weekLabel: string
  qualifiedConfigured: boolean
  units: WeeklyUnitInput[]
}

export interface AudienceProposal {
  audience: string
  why: string
  test: string
  refs: string[]
}

export type ModelStatus = 'used' | 'unreadable' | 'all_dropped' | 'skipped'

export interface ValidatedProposals {
  kept: AudienceProposal[]
  dropped: number
  status: ModelStatus
}

/** 钱：'$' + 四舍五入 + 千分位。1234.6 → '$1,235'。 */
export function money(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US')
}

function unitLine(ctx: WeeklyContext, u: WeeklyUnitInput): string {
  const head = `• ${u.name ?? u.id}：${u.lastWeekSpend > 0 ? `上周花 ${money(u.lastWeekSpend)}` : '上周没花钱'}。`
  if (u.resultType === null) {
    return head + '这组攒播放量、互动，不按合格客人判。'
  }
  if (!ctx.qualifiedConfigured) {
    return head + `近 30 天带来 ${u.leads30d ?? '读不到'} 个客人；客户还没定合格客人怎么算。`
  }
  if (u.leads30d === null || u.qualified30d === null) {
    return head + '近 30 天客人数读不到。'
  }
  if (u.qualified30d < WEEKLY_MIN_QUALIFIED_SAMPLE) {
    return head + `近 30 天 ${u.leads30d} 个客人、合格 ${u.qualified30d} 个，样本不够，先不算每个合格客人花多少。`
  }
  return head + `近 30 天 ${u.leads30d} 个客人、合格 ${u.qualified30d} 个，每个合格客人花 ${money(u.spend30d / u.qualified30d)}。`
}

/** 各组成绩，一行一组；上周和近 30 天都没花的跳过。 */
export function performanceLines(ctx: WeeklyContext): string[] {
  const active = ctx.units.filter((u) => !(u.lastWeekSpend === 0 && u.spend30d === 0))
  const sorted = [...active].sort((a, b) => {
    if (b.lastWeekSpend !== a.lastWeekSpend) return b.lastWeekSpend - a.lastWeekSpend
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
  })
  return sorted.map((u) => unitLine(ctx, u))
}

/** 建议试验日预算 = 上周日均花费 × 20%，四舍五入；不足 1 元返回 null。 */
export function suggestedTestDailyBudget(units: WeeklyUnitInput[]): number | null {
  const total = units.reduce((sum, u) => sum + u.lastWeekSpend, 0)
  const v = Math.round((total / 7) * WEEKLY_TEST_BUDGET_SHARE)
  return v >= 1 ? v : null
}

/** 给模型看的台账事实（JSON 字符串）。 */
export function buildModelFacts(ledger: AudienceLedger, breakpoints: Breakpoint[]): string {
  const obj = {
    accounts: ledger.accounts,
    spendingAccounts: ledger.spendingAccounts,
    audiences: ledger.audiences.map((a) => ({
      ref: a.id,
      name: a.name,
      kind: a.kind,
      account: a.adAccountId,
      size: a.size ?? '读不到',
      deliverable: a.deliverable === null ? '读不到' : a.deliverable,
      ageDays: a.ageDays ?? '读不到',
      seeds: a.seedIds ?? '读不到',
      usedBy: a.includedBy.map((x) => x.id),
      excludedBy: a.excludedBy.map((x) => x.id),
      registered: a.registered,
    })),
    adsets: ledger.adsets.map((s) => ({
      ref: s.id,
      name: s.name,
      account: s.adAccountId,
      spend30d: Math.round(s.spend30d),
      findGoal: s.findGoal,
      includes: s.includedAudienceIds,
      excludes: s.excludedAudienceIds,
    })),
    signalMode: ledger.signals.mode,
    signals: ledger.signals.tiers.map((t) => ({
      ref: `signal:${t.eventName}`,
      count30d: t.count30d,
      lastDay: t.lastDay,
    })),
    missedDays30d: ledger.signals.jobMissedDays.length,
    breakpoints: breakpoints.map((b) => ({ code: b.code, title: b.title, refs: b.refs })),
  }
  return JSON.stringify(obj)
}

/** 给模型的系统提示 + 用户消息。 */
export function buildModelPrompt(facts: string): { system: string; user: string } {
  const system =
    '你是广告「找人」助手，只提议、不动手。根据下面的台账事实，提议本周最值得试的 1 到 2 群人。规则：一、只能从台账里已有的名单、种子、回报档出发，不许编新的名单或人群；二、每条必须写 refs，refs 只能用台账里出现过的 ref 值；三、不许写台账里没有的数字（包括相似比例、预算、百分比），预算由系统另算；四、怎么试：一次只变一个东西、用同一条素材、单开一个组，比的是每个合格客人花多少（合格按客户建档时定的口径），不是表单或私信条数；五、用中文大白话，不用英文缩写；六、只输出 JSON：{"proposals":[{"audience":"试哪群人","why":"为什么","test":"怎么试","refs":["…"]}]}，最多 2 条；没有值得试的就输出 {"proposals":[]}。'
  const user = '台账事实（JSON）：\n' + facts
  return { system, user }
}

/** 文本里出现的所有数字，逐个归一化（'04' → '4'）。 */
export function numbersIn(text: string): string[] {
  const matches = text.match(/\d+(?:\.\d+)?/g)
  if (matches === null) return []
  return matches.map((m) => String(Number(m)))
}

/** 台账事实里允许出现的数字集合。 */
export function allowedNumbers(facts: string): Set<string> {
  return new Set(numbersIn(facts))
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function nonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0
}

function parseProposals(rawText: string): unknown[] | null {
  const start = rawText.indexOf('{')
  const end = rawText.lastIndexOf('}')
  if (start < 0 || end < start) return null
  const slice = rawText.slice(start, end + 1)
  let parsed: unknown
  try {
    parsed = JSON.parse(slice)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const proposals = parsed.proposals
  if (!Array.isArray(proposals)) return null
  return proposals
}

function toProposal(item: unknown, refs: Set<string>, allowed: Set<string>): AudienceProposal | null {
  if (!isRecord(item)) return null
  const { audience, why, test } = item
  if (!nonEmptyString(audience) || !nonEmptyString(why) || !nonEmptyString(test)) return null
  const itemRefs = item.refs
  if (!isStringArray(itemRefs) || itemRefs.length === 0) return null
  if (!itemRefs.every((r) => refs.has(r))) return null
  const nums = numbersIn(audience + ' ' + why + ' ' + test)
  if (!nums.every((n) => allowed.has(n))) return null
  return {
    audience: audience.trim(),
    why: why.trim(),
    test: test.trim(),
    refs: itemRefs.map((r) => r.trim()),
  }
}

/** 校验模型输出：refs 必须对得上台账，数字必须在事实里出现过。 */
export function validateProposals(rawText: string | null, refs: Set<string>, facts: string): ValidatedProposals {
  if (rawText === null) return { kept: [], dropped: 0, status: 'unreadable' }
  const items = parseProposals(rawText)
  if (items === null) return { kept: [], dropped: 0, status: 'unreadable' }
  if (items.length === 0) return { kept: [], dropped: 0, status: 'used' }
  const allowed = allowedNumbers(facts)
  const kept: AudienceProposal[] = []
  let dropped = 0
  for (const item of items) {
    const p = toProposal(item, refs, allowed)
    if (p === null) {
      dropped += 1
      continue
    }
    if (kept.length < WEEKLY_MAX_PROPOSALS) kept.push(p)
  }
  return { kept, dropped, status: kept.length > 0 ? 'used' : 'all_dropped' }
}

/** 把 ref 翻成人话。 */
export function refLabel(ref: string, ledger: AudienceLedger): string {
  const audience = ledger.audiences.find((a) => a.id === ref)
  if (audience !== undefined) return `名单「${audience.name ?? audience.id}」`
  const adset = ledger.adsets.find((s) => s.id === ref)
  if (adset !== undefined) return `组「${adset.name ?? adset.id}」`
  if (ref.startsWith('signal:')) return `回报「${ref.slice('signal:'.length)}」`
  if (ref === 'ledger:registry') return 'ME 名单登记表'
  if (ref === 'ledger:accounts') return '广告账户'
  if (ref === 'ledger:signals') return '回报'
  return ref
}

export const PROPOSAL_ENDING = '以上是提议，开投要你点头。'

function proposalSection(proposals: ValidatedProposals, ledger: AudienceLedger, budget: number | null): string[] {
  if (proposals.status === 'used') {
    if (proposals.kept.length === 0) return ['这周模型看完台账，没提出值得试的人群。']
    const lines: string[] = []
    proposals.kept.forEach((p, i) => {
      lines.push(`${i + 1}. 试：${p.audience}`)
      lines.push(`   为什么：${p.why}`)
      lines.push(`   怎么试：${p.test}`)
      const share = Math.round(WEEKLY_TEST_BUDGET_SHARE * 100)
      if (budget !== null) lines.push(`   建议日预算：${money(budget)}（上周日均花费的 ${share}%）`)
      lines.push(`   出处：${p.refs.map((r) => refLabel(r, ledger)).join('、')}`)
    })
    return lines
  }
  if (proposals.status === 'unreadable' || proposals.status === 'all_dropped') {
    return ['这周模型读不到 / 对不上台账，只列断点。']
  }
  return ['这周没请模型提议，只列断点。']
}

/** 每周提议的整条消息（Telegram 用）。结尾那句永远是最后一行。 */
export function formatWeeklyMessage(args: {
  ctx: WeeklyContext
  ledger: AudienceLedger
  breakpoints: Breakpoint[]
  proposals: ValidatedProposals
  budget: number | null
  /** 台账页面直达链接；有就放在结尾那句之前 */
  ledgerUrl?: string
}): string {
  const { ctx, ledger, breakpoints, proposals, budget, ledgerUrl } = args
  const perf = performanceLines(ctx)
  const bpLines = breakpoints.map((b) => `• ${b.title}：${b.detail}`)
  const lines: string[] = [
    `【找人 · 每周提议】${ctx.clientLabel}（${ctx.weekLabel}）`,
    '',
    '一、各组成绩（上周花费 · 近 30 天客人）',
    ...(perf.length > 0 ? perf : ['上周和近 30 天都没有花钱的组。']),
    '',
    '二、找人这条线的断点',
    ...(bpLines.length > 0 ? bpLines : ['没发现断点。']),
    '',
    '三、本周想试',
    ...proposalSection(proposals, ledger, budget),
    '',
    ...(ledgerUrl ? [`完整台账：${ledgerUrl}`, ''] : []),
    PROPOSAL_ENDING,
  ]
  const text = lines.join('\n')
  if (text.length <= TELEGRAM_MAX_CHARS) return text
  const head = text.slice(0, text.length - PROPOSAL_ENDING.length)
  const cut = head.slice(0, TELEGRAM_MAX_CHARS - 60)
  return cut + '\n…（太长截断了，完整的看台账页面）\n\n' + PROPOSAL_ENDING
}
