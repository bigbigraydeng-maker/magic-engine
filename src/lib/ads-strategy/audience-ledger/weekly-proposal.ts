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
  /** 这组按什么结果判：'lead' 表单 / 'messaging_started' 私信 / null = 不按表单或私信找人（播放、互动、网站转化等），不按合格客人判 */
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
  /** 各组成绩整段读库出错：消息写「读不到」，不写「没有花钱的组」 */
  unitsReadFailed?: boolean
  /** 合格客人那块读库出错（不是客户没设置）：每组写「读不到」 */
  qualifiedReadFailed?: boolean
}

export interface AudienceProposal {
  audience: string
  why: string
  test: string
  refs: string[]
}

export type ModelStatus = 'used' | 'unreadable' | 'all_dropped' | 'skipped'

export type DropReason = 'shape' | 'refs_unknown' | 'refs_no_audience' | 'numbers_audience' | 'numbers_why' | 'numbers_test'

export interface ValidatedProposals {
  kept: AudienceProposal[]
  dropped: number
  /** 每条被丢的提议一个原因代号，顺序同模型原文；只记代号、不记内容 */
  dropReasons?: DropReason[]
  status: ModelStatus
}

/** 钱：'$' + 四舍五入 + 千分位。1234.6 → '$1,235'。 */
export function money(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US')
}

function unitLine(ctx: WeeklyContext, u: WeeklyUnitInput): string {
  const head = `• ${u.name ?? u.id}：${u.lastWeekSpend > 0 ? `上周花 ${money(u.lastWeekSpend)}` : '上周没花钱'}。`
  if (u.resultType === null) {
    return head + '这组不是按表单或私信找人，不按合格客人判。'
  }
  if (ctx.qualifiedReadFailed) {
    return head + '近 30 天客人数这次读不到（读库出错）。'
  }
  if (!ctx.qualifiedConfigured) {
    return head + (u.leads30d === null ? '客户还没定合格客人怎么算。' : `近 30 天带来 ${u.leads30d} 个客人；客户还没定合格客人怎么算。`)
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
    // 分不清是谁的名单（所在账户混着别家的组）不给模型
    audiences: ledger.audiences.filter((a) => !a.ownerUnverified).map((a) => ({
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
    '你是广告「找人」助手，只提议、不动手。根据下面的台账事实，提议本周最值得试的 1 到 2 群人。规则：一、只能从台账里已有的名单、种子、回报档出发，不许编新的名单或人群；二、每条必须写 refs，refs 只能用台账里出现过的 ref 值，而且至少有一个是名单或回报档；三、数字只能照抄台账里的人数、条数、天数、花费，不许写别的数字（包括相似比例、预算、百分比、预计效果），数字一律用阿拉伯数字照抄（例如 1234、56），不要写成一千二百三十四、五十六这样的中文数字，预算由系统另算；四、怎么试：一次只变一个东西、用同一条素材、单开一个组，比的是每个合格客人花多少（合格按客户建档时定的口径），不是表单或私信条数；五、用中文大白话，不用英文缩写；六、只输出 JSON：{"proposals":[{"audience":"试哪群人","why":"为什么","test":"怎么试","refs":["…"]}]}，最多 2 条；没有值得试的就输出 {"proposals":[]}。'
  const user = '台账事实（JSON）：\n' + facts
  return { system, user }
}

/** 核对模型输出用的台账事实：只认数值字段里的数字，名字、编号、日期里的数字不算。 */
interface FactsForCheck {
  numbers: Set<number>
  dates: Set<string>
  /** 名单名、组名、回报档名（长的在前）：模型照抄名字时，名字里的数字不算它写的数字 */
  names: string[]
  /** 名单的 ref（提议至少要指回一份名单或一档回报） */
  audienceRefs: Set<string>
}

const round2 = (n: number): number => Math.round(n * 100) / 100

function factsForCheck(facts: string): FactsForCheck {
  const out: FactsForCheck = { numbers: new Set(), dates: new Set(), names: [], audienceRefs: new Set() }
  let obj: unknown
  try {
    obj = JSON.parse(facts)
  } catch {
    return out
  }
  if (!isRecord(obj)) return out
  const names = new Set<string>()
  const num = (v: unknown) => {
    if (typeof v === 'number' && Number.isFinite(v)) out.numbers.add(round2(v))
  }
  const name = (v: unknown) => {
    if (typeof v === 'string' && v.trim().length > 0) names.add(v)
  }
  const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : [])
  for (const a of list(obj.audiences)) {
    num(a.size)
    num(a.ageDays)
    name(a.name)
    if (typeof a.ref === 'string') out.audienceRefs.add(a.ref)
  }
  for (const a of list(obj.adsets)) {
    num(a.spend30d)
    name(a.name)
  }
  for (const t of list(obj.signals)) {
    num(t.count30d)
    if (typeof t.lastDay === 'string') out.dates.add(t.lastDay)
    if (typeof t.ref === 'string' && t.ref.startsWith('signal:')) name(t.ref.slice('signal:'.length))
  }
  num(obj.missedDays30d)
  out.names = [...names].sort((a, b) => b.length - a.length)
  return out
}

const DATE_RE = /\d{4}-\d{2}-\d{2}/g
/**
 * 台账自己的说法，里面的数字不算模型写的数字：「近 / 过去 / 最近 7 或 30 天（日）」、断点编号 B1–B8、
 * 回报「第几档」（魏征第二轮：这些会把真话误杀）
 */
const OWN_PHRASE_RE = /(?:近|过去|最近)\s*(?:7|30)\s*[天日]|B[1-8](?!\d)|第\s*(?:\d+|[一二三四五六七八九十]+)\s*档/g
/**
 * 不表示数量的固定词，先拿掉再查中文数字。前面紧挨着数字的不算（「一千万」「三万一」「三十分」是数），
 * 「十分之」是分数，「千万」只认「千万别 / 不 / 要 / 记 / 注意 / 小心」这种叮嘱（复审：先拿掉会漏掉真数）
 */
const NUMBERLESS_WORDS_RE = /(?<![\d零〇一二两三四五六七八九十百千万亿])(?:十分(?!之)|千万(?=[别不要记注小务得])|万一(?![\d零〇一二两三四五六七八九十百千万亿]))/g
/**
 * 核对不了的写法，出现就整条不要：全角数字、大写数字、百分号 / 千分号、「百分之」「几分之几」、
 * 小数「几点几」、几倍、几成、「3w」
 */
const SYMBOL_RE = /[０-９%％‰壹贰貳叁肆伍柒捌玖拾佰仟廿卅]|分之|[\d零〇一二两三四五六七八九十]点[\d零〇一二两三四五六七八九]|[\d零〇一二两三四五六七八九十百千万亿]\s*倍|[\d零〇一二两三四五六七八九十百千万亿]\s*成(?![交本功为员立团])|\d\s*[wW](?![A-Za-z])/
/** 换算不了的中文数字（口语省略、约数、连写）整条不要；单个「一」是平常说法 */
const LEFTOVER_CN_RE = /[零〇二两三四五六七八九十百亿]|一{2,}|(?<!\d\s*)[千万]/
/** 阿拉伯数字，认千分位和「万 / 千」：35,000 / 3.5万 / 1.2k */
const NUMBER_RE = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(万|千|[kK])?/g

const CN_DIGITS = new Map([['零', 0], ['〇', 0], ['一', 1], ['二', 2], ['两', 2], ['三', 3], ['四', 4], ['五', 5], ['六', 6], ['七', 7], ['八', 8], ['九', 9]])
const CN_SMALL_UNITS = new Map([['十', 10], ['百', 100], ['千', 1000]])
const CN_BIG_UNITS = new Map([['万', 10_000], ['亿', 100_000_000]])

/** 标准写法的中文数字转成整数；口语省略写法（一千三、一万二、三百六）、重复的「万」有歧义，返回 null */
export function parseChineseNumber(s: string): number | null {
  if (s.length === 0) return null
  if (s === '零' || s === '〇') return 0
  let total = 0
  let section = 0
  let pending: number | null = null
  let lastSmallUnit = Infinity
  let lastBigUnit = Infinity
  let zeroGap = false
  let afterBig = false
  let parsedAny = false
  for (const c of s) {
    const d = CN_DIGITS.get(c)
    const u = CN_SMALL_UNITS.get(c)
    const b = CN_BIG_UNITS.get(c)
    if (d !== undefined) {
      if (pending !== null) return null
      if (d === 0) zeroGap = true
      else pending = d
    } else if (u !== undefined) {
      if (u >= lastSmallUnit) return null
      if (pending === null && !(u === 10 && !parsedAny)) return null
      section += (pending ?? 1) * u
      lastSmallUnit = u
      pending = null
      zeroGap = false
      afterBig = false
    } else if (b !== undefined) {
      section += pending ?? 0
      if (section === 0 || b >= lastBigUnit) return null
      total += section * b
      lastBigUnit = b
      section = 0
      pending = null
      lastSmallUnit = Infinity
      zeroGap = false
      afterBig = true
    } else return null
    parsedAny = true
  }
  // 末尾单个数字只在「三」「十五」「一千零三」「一万零二」这种写法里算个位，「一千三」「一万二」有歧义
  if (pending !== null && !((lastSmallUnit === Infinity && !afterBig) || lastSmallUnit === 10 || zeroGap)) return null
  return total + section + (pending ?? 0)
}

/** 引号片段是某个名字里完整的一段或连续几段（按「 - 」「 · 」「 | 」分段），半截不算 */
function isNameSegmentRun(name: string, frag: string): boolean {
  for (let i = name.indexOf(frag); i !== -1; i = name.indexOf(frag, i + 1)) {
    const before = name.slice(0, i)
    const after = name.slice(i + frag.length)
    if ((before === '' || /\s[-·|]\s$/.test(before)) && (after === '' || /^\s[-·|]\s/.test(after))) return true
  }
  return false
}

/** 模型写的数字都对得上台账事实：日期要在事实里，数字要等于某个数值字段（名字里的数字先去掉）。 */
function numbersCheckOut(text: string, facts: FactsForCheck): boolean {
  let rest = text
  for (const n of facts.names) rest = rest.split(n).join(' ')
  // 引号里是已知名单名完整的一段（如「扩散 20251105」），里面的数字不算模型写的；
  // 片段要带字、要按分隔符整段对上，「20」「1%」「扩散 2025」这种照样核
  rest = rest.replace(/「([^「」]+)」/g, (match, inner: string) => {
    const t = inner.trim()
    if (t.length >= 2 && /[一-鿿A-Za-z]/.test(t) && facts.names.some((n) => isNameSegmentRun(n, t))) return ' '
    return match
  })
  for (const d of rest.match(DATE_RE) ?? []) if (!facts.dates.has(d)) return false
  rest = rest.replace(DATE_RE, ' ').replace(NUMBERLESS_WORDS_RE, ' ')
  if (SYMBOL_RE.test(rest)) return false
  // 中文数字先换成阿拉伯数字，再统一核对
  rest = rest.replace(/[零〇一二两三四五六七八九十百千万亿]+/g, (run: string, offset: number, whole: string) => {
    if (run === '一') return run
    if ((run === '万' || run === '千') && /\d\s*$/.test(whole.slice(0, offset))) return run
    const next = whole.charAt(offset + run.length)
    if (next === '多' || next === '几' || next === '余' || next === '来') return run
    const n = parseChineseNumber(run)
    if (n === null) return run
    return ` ${n} `
  })
  if (LEFTOVER_CN_RE.test(rest)) return false
  rest = rest.replace(OWN_PHRASE_RE, ' ')
  for (const m of rest.matchAll(NUMBER_RE)) {
    const base = Number(m[1].replace(/,/g, '') + (m[2] ? `.${m[2]}` : ''))
    const unit = m[3] === '万' ? 10_000 : m[3] === '千' || m[3] === 'k' || m[3] === 'K' ? 1_000 : 1
    if (!facts.numbers.has(round2(base * unit))) return false
  }
  return true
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

function toProposal(item: unknown, refs: Set<string>, facts: FactsForCheck): { ok: true; proposal: AudienceProposal } | { ok: false; reason: DropReason } {
  if (!isRecord(item)) return { ok: false, reason: 'shape' }
  const { audience, why, test } = item
  if (!nonEmptyString(audience) || !nonEmptyString(why) || !nonEmptyString(test)) return { ok: false, reason: 'shape' }
  const itemRefs = item.refs
  if (!isStringArray(itemRefs) || itemRefs.length === 0) return { ok: false, reason: 'shape' }
  if (!itemRefs.every((r) => refs.has(r))) return { ok: false, reason: 'refs_unknown' }
  // 只指回「账户 / 登记表」这种通用出处，等于凭空出一群人
  if (!itemRefs.some((r) => facts.audienceRefs.has(r) || r.startsWith('signal:'))) return { ok: false, reason: 'refs_no_audience' }
  if (!numbersCheckOut(audience, facts)) return { ok: false, reason: 'numbers_audience' }
  if (!numbersCheckOut(why, facts)) return { ok: false, reason: 'numbers_why' }
  if (!numbersCheckOut(test, facts)) return { ok: false, reason: 'numbers_test' }
  return {
    ok: true,
    proposal: {
      audience: audience.trim(),
      why: why.trim(),
      test: test.trim(),
      refs: itemRefs.map((r) => r.trim()),
    },
  }
}

/** 校验模型输出：refs 必须对得上台账且至少指回一份名单或一档回报，数字必须等于台账的某个数值。 */
export function validateProposals(rawText: string | null, refs: Set<string>, facts: string): ValidatedProposals {
  if (rawText === null) return { kept: [], dropped: 0, dropReasons: [], status: 'unreadable' }
  const items = parseProposals(rawText)
  if (items === null) return { kept: [], dropped: 0, dropReasons: [], status: 'unreadable' }
  if (items.length === 0) return { kept: [], dropped: 0, dropReasons: [], status: 'used' }
  const checks = factsForCheck(facts)
  const kept: AudienceProposal[] = []
  const dropReasons: DropReason[] = []
  let dropped = 0
  for (const item of items) {
    const r = toProposal(item, refs, checks)
    if (!r.ok) {
      dropped += 1
      dropReasons.push(r.reason)
      continue
    }
    if (kept.length < WEEKLY_MAX_PROPOSALS) kept.push(r.proposal)
  }
  return { kept, dropped, dropReasons, status: kept.length > 0 ? 'used' : 'all_dropped' }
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
  if (proposals.status === 'unreadable') {
    return ['这周模型没给出能读的回答，只列断点。']
  }
  if (proposals.status === 'all_dropped') {
    return [`这周模型提了 ${proposals.dropped} 条，都没过核对（数字或出处对不上台账），只列断点。`]
  }
  if (ledger.adsetScope === 'partial') return ['台账这次不全（有账户核实不了哪些组是这个客户的），这周不请模型提议，只列断点。']
  return ['这周没请模型提议，只列断点。']
}

/** 台账看不全的地方，消息里也要说（子牙、魏征第二轮：只写在页面上，消息里会把「没判」读成「没事」） */
function scopeLines(ledger: AudienceLedger): string[] {
  const lines: string[] = []
  if (ledger.adsetScope === 'partial') {
    lines.push('（有账户核实不了哪些广告组是这个客户的，那些组没算进来；B1、B3、B7 这次没判，详见台账页。）')
  }
  const unverified = ledger.audiences.filter((a) => a.ownerUnverified).length
  if (unverified > 0) {
    lines.push(`（有 ${unverified} 份名单所在账户里混着别家的广告组，分不清是不是这个客户的，不算进「能投的相似人群没人用」，也没给模型。）`)
  }
  return lines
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
  const scope = scopeLines(ledger)
  const perfSection = ctx.unitsReadFailed
    ? ['这周各组成绩读不到（读库出错）。']
    : perf.length > 0 ? perf
      : ledger.adsetScope === 'partial' ? ['核实得了归属的组里，上周和近 30 天都没有花钱的。'] : ['上周和近 30 天都没有花钱的组。']
  const headLines: string[] = [
    `【找人 · 每周提议】${ctx.clientLabel}（${ctx.weekLabel}）`,
    // 看不全的地方放在标题下面：太长截断时从后往前砍，这几句不会被砍掉
    ...scope,
    '',
    '一、各组成绩（上周花费 · 近 30 天客人）',
    ...perfSection,
    '',
    '二、找人这条线的断点',
    ...(bpLines.length > 0 ? bpLines : [scope.length > 0 ? '判得了的几条里没发现断点。' : '没发现断点。']),
  ]
  // 第三段、链接、结尾那句永远保留；太长先砍前两段
  const tailLines: string[] = [
    '',
    '三、本周想试',
    ...proposalSection(proposals, ledger, budget),
    '',
    ...(ledgerUrl ? [`完整台账：${ledgerUrl}`, ''] : []),
    PROPOSAL_ENDING,
  ]
  const text = [...headLines, ...tailLines].join('\n')
  if (text.length <= TELEGRAM_MAX_CHARS) return text
  const tail = tailLines.join('\n')
  const note = '…（前面太长截断了，完整的看台账页面）'
  const room = TELEGRAM_MAX_CHARS - tail.length - note.length - 1
  if (room <= 0) return text.slice(0, TELEGRAM_MAX_CHARS - PROPOSAL_ENDING.length - 2) + '\n\n' + PROPOSAL_ENDING
  let head = ''
  for (const line of headLines) {
    if (head.length + line.length + 1 > room) break
    head += line + '\n'
  }
  return head + note + '\n' + tail
}
