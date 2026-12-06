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

export type DropReason =
  | 'shape'
  | 'refs_unknown'
  | 'refs_no_audience'
  | 'numbers_audience'
  | 'numbers_why'
  | 'numbers_test'
  | 'test_duration'

/** 被丢的那条踩了哪里：只用来重问模型时指给它看，不进回执、不进消息 */
export interface DropDetail {
  /** 第几条（从 0 数，顺序同模型原文） */
  index: number
  reason: DropReason
  detail: string
}

export interface ValidatedProposals {
  kept: AudienceProposal[]
  dropped: number
  /** 每条被丢的提议一个原因代号，顺序同模型原文；只记代号、不记内容 */
  dropReasons?: DropReason[]
  /** 同上，带踩线片段（只给重问用） */
  dropDetails?: DropDetail[]
  /** 读不出来时 JSON 哪里坏了（只给重问用） */
  parseError?: string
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
    '你是广告「找人」助手，只提议、不动手。根据下面的台账事实，提议本周最值得试的 1 到 2 群人。规则：' +
    '一、只能从台账里已有的名单、种子、回报档出发，不许编新的名单或人群；' +
    '二、每条必须写 refs，refs 只能用台账里出现过的 ref 值，而且至少有一个是名单或回报档；编号（账户号、名单编号、组编号、ref）只放在 refs 里，audience / why / test 里一个编号也不写；要提某份名单或某个组，就用「」把它的名字整段照抄；' +
    '三、数字只能照抄台账里的人数、条数、天数、花费，不许写别的数字（包括相似比例、百分比、预算、预计效果），数字一律用阿拉伯数字照抄（例如 1234、56），不要写成一千二百三十四、五十六这样的中文数字；「一个组」「一条素材」这种说法照常写汉字「一」；' +
    '四、怎么试：一次只变一个东西、用同一条素材、单开一个组，比的是每个合格客人花多少（合格按客户建档时定的口径），不是表单或私信条数；测试跑几天、花多少预算都由系统定，test 里不写天数、周数和预算；' +
    '五、用中文大白话，不用英文缩写；' +
    '六、只输出合法 JSON：{"proposals":[{"audience":"试哪群人","why":"为什么","test":"怎么试","refs":["…"]}]}，最多 2 条；字符串里引用名字或说法一律用「」，不要用英文双引号；没有值得试的就输出 {"proposals":[]}。'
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
  /** 台账里出现过的编号（名单、组、账户，账户带不带 act_ 都算）：正文里整段等于它的，当编号不当数字 */
  ids: Set<string>
}

const round2 = (n: number): number => Math.round(n * 100) / 100

function factsForCheck(facts: string): FactsForCheck {
  const out: FactsForCheck = { numbers: new Set(), dates: new Set(), names: [], audienceRefs: new Set(), ids: new Set() }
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
  const id = (v: unknown) => {
    if (typeof v !== 'string' || v.length === 0) return
    out.ids.add(v)
    if (v.startsWith('act_')) out.ids.add(v.slice('act_'.length))
  }
  for (const v of [obj.accounts, obj.spendingAccounts]) if (Array.isArray(v)) v.forEach(id)
  for (const a of list(obj.audiences)) {
    num(a.size)
    num(a.ageDays)
    name(a.name)
    id(a.ref)
    id(a.account)
    if (typeof a.ref === 'string') out.audienceRefs.add(a.ref)
  }
  for (const a of list(obj.adsets)) {
    num(a.spend30d)
    name(a.name)
    id(a.ref)
    id(a.account)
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
const NUMBERLESS_WORDS_RE = /(?<![\d零〇一二两三四五六七八九十百千万亿])(?:十分(?!之)|千万(?=[别不要记注小务得])|万一(?![\d零〇一二两三四五六七八九十百千万亿])|从零(?=开始|起步|起|找|做|搭|建|试|拉))/g
/**
 * 核对不了的写法，出现就整条不要：全角数字、大写数字、百分号 / 千分号、「百分之」「几分之几」、
 * 小数「几点几」、几倍、几成、「3w」
 */
const SYMBOL_RE = /[０-９%％‰壹贰貳叁肆伍柒捌玖拾佰仟廿卅]|分之|[\d零〇一二两三四五六七八九十]点[\d零〇一二两三四五六七八九]|[\d零〇一二两三四五六七八九十百千万亿]\s*倍|[\d零〇一二两三四五六七八九十百千万亿]\s*成(?![交本功为员立团])|\d\s*[wW](?![A-Za-z])/
/** 换算不了的中文数字（口语省略、约数、连写）整条不要；单个「一」是平常说法 */
const LEFTOVER_CN_RE = /[零〇二两三四五六七八九十百亿]|一{2,}|(?<!\d\s*)[千万]/
/** 正文里的编号：六位以上的数字（可带 act_）。整段等于台账里某个编号的当编号，不当数字 */
const ID_RE = /(?<![\w.])(?:act_)?\d{6,}(?![\w.])/g
/** 「怎么试」里写测试跑多久（几天 / 几周 / 几个月）：跑多久由系统定，模型不许定 */
// 「近30天 / 过去30天 / 建好、已建、建了、有152天」是回看台账，「同一天 / 每天 / 第一天」是说哪天，都不是测试跑多久；
// 前面也不能紧挨着数字（免得从一个数的中间起头）
const TEST_DURATION_RE = /(?<!(?:[近去前好已建有同每第\d零〇一二两三四五六七八九十百]|建了)\s*)[\d零〇一二两三四五六七八九十百]+\s*(?:天|日|周|星期|个月|个星期)/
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

/**
 * 模型写的数字都对得上台账事实：日期要在事实里，数字要等于某个数值字段（名字、编号里的数字先去掉）。
 * 对得上返回 null；对不上返回出问题的那一小段（重问模型时指给它看）。
 */
function numbersProblem(text: string, facts: FactsForCheck): string | null {
  let rest = text
  for (const n of facts.names) rest = rest.split(n).join(' ')
  // 引号里是已知名单名完整的一段（如「扩散 20251105」），里面的数字不算模型写的；
  // 片段要带字、要按分隔符整段对上，「20」「1%」「扩散 2025」这种照样核
  rest = rest.replace(/「([^「」]+)」/g, (match, inner: string) => {
    const t = inner.trim()
    if (t.length >= 2 && /[一-鿿A-Za-z]/.test(t) && facts.names.some((n) => isNameSegmentRun(n, t))) return ' '
    return match
  })
  // 整段等于台账里某个编号的，是编号不是数字（照抄的编号对得上台账，不算编；对不上的留着照样核）
  rest = rest.replace(ID_RE, (m: string) => (facts.ids.has(m) ? ' ' : m))
  for (const d of rest.match(DATE_RE) ?? []) if (!facts.dates.has(d)) return d
  rest = rest.replace(DATE_RE, ' ').replace(NUMBERLESS_WORDS_RE, ' ')
  const symbol = SYMBOL_RE.exec(rest)
  if (symbol !== null) return symbol[0]
  // 中文数字先换成阿拉伯数字，再统一核对；记下原写法，报问题时指回原文
  const cnOrigin = new Map<string, string>()
  rest = rest.replace(/[零〇一二两三四五六七八九十百千万亿]+/g, (run: string, offset: number, whole: string) => {
    if (run === '一') return run
    if ((run === '万' || run === '千') && /\d\s*$/.test(whole.slice(0, offset))) return run
    const next = whole.charAt(offset + run.length)
    if (next === '多' || next === '几' || next === '余' || next === '来') return run
    const n = parseChineseNumber(run)
    if (n === null) return run
    cnOrigin.set(String(n), run)
    return ` ${n} `
  })
  const leftover = LEFTOVER_CN_RE.exec(rest)
  if (leftover !== null) return leftover[0]
  rest = rest.replace(OWN_PHRASE_RE, ' ')
  for (const m of rest.matchAll(NUMBER_RE)) {
    const base = Number(m[1].replace(/,/g, '') + (m[2] ? `.${m[2]}` : ''))
    const unit = m[3] === '万' ? 10_000 : m[3] === '千' || m[3] === 'k' || m[3] === 'K' ? 1_000 : 1
    if (!facts.numbers.has(round2(base * unit))) return cnOrigin.get(m[0].trim()) ?? m[0].trim()
  }
  return null
}

/** 在原文里找到出问题的那一小段，前后各带几个字，方便模型定位；找不到就只给那一小段 */
function around(text: string, token: string): string {
  const at = text.indexOf(token)
  if (at < 0) return `「${token}」`
  return `「${text.slice(Math.max(0, at - 12), at + token.length + 12)}」`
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

/** JSON.parse 的报错 + 出错位置附近的原文 */
function jsonErrorNote(slice: string, e: unknown): string {
  const msg = (e instanceof Error ? e.message : String(e)).slice(0, 160)
  const pos = /position (\d+)/.exec(msg)
  if (pos === null) return msg
  const at = Number(pos[1])
  return `${msg}；出错位置附近：…${slice.slice(Math.max(0, at - 40), at + 10)}…`
}

function parseProposals(rawText: string): { items: unknown[] } | { error: string } {
  const start = rawText.indexOf('{')
  const end = rawText.lastIndexOf('}')
  if (start < 0 || end < start) return { error: '回答里找不到 JSON（没有花括号）' }
  const slice = rawText.slice(start, end + 1)
  let parsed: unknown
  try {
    parsed = JSON.parse(slice)
  } catch (e) {
    return { error: jsonErrorNote(slice, e) }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.proposals)) return { error: '最外层不是 {"proposals":[…]}' }
  return { items: parsed.proposals }
}

type Problem = { reason: DropReason; detail: string }
type ProposalCheck = { ok: true; proposal: AudienceProposal } | { ok: false; problems: Problem[] }

const TEST_DURATION_ALL_RE = new RegExp(TEST_DURATION_RE.source, 'g')
/** 「单开1个组 / 1条素材 / 只变1个东西」跟汉字「一个组」一样是说怎么试，只在 test 里放行；why 里的「1个组在用」是事实，照样核 */
const TEST_ONE_UNIT_RE = /(?<![\d.])1\s*[个条]\s*(?:新的?)?\s*(?:广告组|组|素材|变量|东西)/g

function refsProblem(itemRefs: string[], refs: Set<string>, facts: FactsForCheck): Problem | null {
  const unknown = itemRefs.filter((r) => !refs.has(r))
  if (unknown.length > 0) return { reason: 'refs_unknown', detail: `台账里没有这些编号：${unknown.join('、')}` }
  // 只指回「账户 / 登记表」这种通用出处，等于凭空出一群人
  if (!itemRefs.some((r) => facts.audienceRefs.has(r) || r.startsWith('signal:'))) {
    return { reason: 'refs_no_audience', detail: 'refs 里没有任何一份名单或一档回报' }
  }
  return null
}

/** 一条提议里的全部问题（每个字段最多报一处），重问时一次指全，免得改了这处又踩那处 */
function textProblems(audience: string, why: string, test: string, facts: FactsForCheck): Problem[] {
  const out: Problem[] = []
  // 跑多久由系统定：单独报这个原因，核数字时把这几处拿掉，免得同一处报两遍
  const duration = TEST_DURATION_RE.exec(test)
  if (duration !== null) out.push({ reason: 'test_duration', detail: around(test, duration[0]) })
  const fields = [
    [audience, 'numbers_audience'],
    [why, 'numbers_why'],
    [test.replace(TEST_DURATION_ALL_RE, ' ').replace(TEST_ONE_UNIT_RE, ' '), 'numbers_test'],
  ] as const
  for (const [text, reason] of fields) {
    const bad = numbersProblem(text, facts)
    if (bad !== null) out.push({ reason, detail: around(reason === 'numbers_test' ? test : text, bad) })
  }
  return out
}

function toProposal(item: unknown, refs: Set<string>, facts: FactsForCheck): ProposalCheck {
  const shape: ProposalCheck = { ok: false, problems: [{ reason: 'shape', detail: '缺 audience / why / test / refs 里的某一项，或类型不对' }] }
  if (!isRecord(item)) return shape
  const { audience, why, test } = item
  if (!nonEmptyString(audience) || !nonEmptyString(why) || !nonEmptyString(test)) return shape
  const itemRefs = item.refs
  if (!isStringArray(itemRefs) || itemRefs.length === 0) return shape
  const refsBad = refsProblem(itemRefs, refs, facts)
  const problems = [...(refsBad === null ? [] : [refsBad]), ...textProblems(audience, why, test, facts)]
  if (problems.length > 0) return { ok: false, problems }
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

/** 模型能引用的编号：跟 ledgerRefs 同一套（台账事实里给了模型的名单、组、回报档，加三个通用出处） */
export function knownRefsFromFacts(facts: string): Set<string> {
  const refs = new Set<string>(['ledger:registry', 'ledger:accounts', 'ledger:signals'])
  let obj: unknown
  try {
    obj = JSON.parse(facts)
  } catch {
    return refs
  }
  if (!isRecord(obj)) return refs
  for (const key of ['audiences', 'adsets', 'signals'] as const) {
    const list = obj[key]
    if (!Array.isArray(list)) continue
    for (const x of list) if (isRecord(x) && typeof x.ref === 'string') refs.add(x.ref)
  }
  return refs
}

/** 校验模型输出：refs 必须对得上台账且至少指回一份名单或一档回报，数字必须等于台账的某个数值。 */
export function validateProposals(rawText: string | null, refs: Set<string>, facts: string): ValidatedProposals {
  const empty = { kept: [], dropped: 0, dropReasons: [], dropDetails: [] }
  if (rawText === null) return { ...empty, status: 'unreadable', parseError: '没拿到模型回答' }
  const parsed = parseProposals(rawText)
  if ('error' in parsed) return { ...empty, status: 'unreadable', parseError: parsed.error }
  if (parsed.items.length === 0) return { ...empty, status: 'used' }
  const checks = factsForCheck(facts)
  const kept: AudienceProposal[] = []
  const dropReasons: DropReason[] = []
  const dropDetails: DropDetail[] = []
  parsed.items.forEach((item, index) => {
    const r = toProposal(item, refs, checks)
    if (!r.ok) {
      // 回执每条被丢的提议记一个原因（第一处）；给重问用的细节记全
      dropReasons.push(r.problems[0].reason)
      for (const p of r.problems) dropDetails.push({ index, reason: p.reason, detail: p.detail })
      return
    }
    if (kept.length < WEEKLY_MAX_PROPOSALS) kept.push(r.proposal)
  })
  return { kept, dropped: dropReasons.length, dropReasons, dropDetails, status: kept.length > 0 ? 'used' : 'all_dropped' }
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
