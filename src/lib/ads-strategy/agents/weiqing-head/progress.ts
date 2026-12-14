/**
 * 卫青 · 主脑：把读到的原始数算成「目标进度」那一段。纯函数，全部由程序算，模型不碰数。
 *
 * 🔴 读不到 / 算不出的一律 ok:false + 原因，不写 0。
 * 🔴 合格客人有滞后：第一次跟进不满观察期的单独计「还在观察期」，不算成没成。
 * 🔴 每个合格客人花了多少：分子只算收表单的组（按每个组自己的结果种类），分母是这些组带来的合格客人；
 *    开聊、攒播放量、官网点击这类广告带来的人对不上组，它们的钱不进分子（分子分母同口径）。
 */
import type { ClientAdsFrame, FrameChannel } from '../../frame/client-frame'
import { computeGoalPace } from '../../goal-pace'
import { withThinSampleGuard } from '../../portfolio/goal-context'
import type { QualifiedBlock, QualifiedRow } from '../../portfolio/qualified-leads'
import type { CoreMetric } from '../../rules/core-metric'
import type {
  CostPerQualified,
  GoalCard,
  HeadProgress,
  Measured,
  MonthSpend,
  PageLikesProgress,
  QualifiedProgress,
  ResultsProgress,
  SpendProgress,
} from './types'

const DAY_MS = 86_400_000

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
}

/** b - a 的整天数 */
export function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS)
}

/** 每天的广告花费（所有账户合计，账户币种）。from/to 是这份数据覆盖的日期范围（含首尾）。 */
export interface SpendFacts {
  from: string
  to: string
  byDay: Record<string, number>
}

/** 按组的每天花费。byAdset[组编号][日期] = 当天花费（账户币种）。 */
export interface AdsetSpendFacts {
  from: string
  to: string
  byAdset: Record<string, Record<string, number>>
}

/** 一个组是哪种广告：按它自己的目的地和优化目标判（同成绩单）；判不出 = null（播放量、官网转化等）。 */
export interface AdsetType {
  campaignId: string | null
  resultType: CoreMetric | null
  /** 优化目标是主页涨粉（PAGE_LIKES）：按涨了几个粉判，不按留资判。不是 = 不写 */
  pageLikes?: true
}

/** 涨粉组的每天花费和新增粉丝。byAdset[组编号][日期]；likes 读不到 = null（不是 0）。 */
export interface PageLikesFacts {
  from: string
  to: string
  byAdset: Record<string, Record<string, { spend: number; likes: number | null }>>
}

/** 早报里涨粉那一行看最近几天（跟巡察「花钱没结果」同一个窗口长度）。 */
export const PAGE_LIKES_WINDOW_DAYS = 7

/** 收表单的组：带来的客人身上有组的记号，能数进合格客人。 */
const FORM_RESULT: CoreMetric = 'lead'

/**
 * 谷歌账户这个月到数据截止日、按系列类型分开的花费（早报读数那一步当场问谷歌接口）。
 * byChannel 的键是谷歌的系列类型原样（SEARCH / VIDEO / ...）。
 */
export interface GoogleChannelSpendFacts {
  from: string
  to: string
  /** 谷歌账户币种；这段日子一行都没有时是 null */
  currency: string | null
  byChannel: Record<string, number>
}

/** 谷歌的系列类型 → 框里的哪一样。不在表里的类型算「谷歌其他类型」，照样算进已花。 */
const GOOGLE_TYPE_TO_FRAME: Readonly<Record<string, FrameChannel>> = { SEARCH: 'google_search', VIDEO: 'youtube' }

export interface ProgressInput {
  today: string
  dataThrough: string
  goal: Measured<GoalCard>
  /** 目标期内（截到数据截止日）的结果数，口径同目标卡页面 */
  resultsActual: Measured<number>
  spend: Measured<SpendFacts>
  adsetSpend: Measured<AdsetSpendFacts>
  adsetTypes: Measured<Record<string, AdsetType>>
  currency: Measured<string>
  /** 巡察那一行的合格客人块；巡察读不到时是那句原因 */
  qualified: Measured<QualifiedBlock>
  patrolDate: string | null
  patrolNote: string | null
  frame: Measured<ClientAdsFrame | null>
  /** 涨粉组的花费和新增粉丝；没有涨粉组 = null 或不写（早报不出这一行） */
  pageLikes?: Measured<PageLikesFacts> | null
  /** 谷歌这个月的花费；框里没有谷歌那两样 = null 或不写 */
  googleSpend?: Measured<GoogleChannelSpendFacts> | null
}

const fail = <T>(reason: string): Measured<T> => ({ ok: false, reason })

const round2 = (n: number) => Math.round(n * 100) / 100

const mmdd = (iso: string) => iso.slice(5)

/** 广告数据截止日还在目标期开始之前：说清是今天才开始，还是数据还没跟上。 */
export function beforeGoalStartReason(periodStart: string, dataThrough: string, today: string): string {
  if (periodStart >= today) return '目标期今天才开始，还没有一天的广告数据'
  return `目标期 ${mmdd(periodStart)} 才开始，广告数据只到 ${mmdd(dataThrough)}，还没有目标期里的数`
}

function sumSpend(spend: SpendFacts, from: string, to: string): { total: number; days: number } {
  let total = 0
  let days = 0
  for (const [day, v] of Object.entries(spend.byDay)) {
    if (day < from || day > to) continue
    total += v
    days += 1
  }
  return { total: Math.round(total * 100) / 100, days }
}

function goalDays(goal: GoalCard, today: string): { dayIndex: number; totalDays: number } {
  const totalDays = dayDiff(goal.periodStart, goal.periodEnd) + 1
  const dayIndex = Math.min(totalDays, Math.max(1, dayDiff(goal.periodStart, today) + 1))
  return { dayIndex, totalDays }
}

function resultsProgress(input: ProgressInput, goal: GoalCard): Measured<ResultsProgress> {
  if (input.dataThrough < goal.periodStart) return fail(beforeGoalStartReason(goal.periodStart, input.dataThrough, input.today))
  if (!input.resultsActual.ok) return fail(input.resultsActual.reason)
  const end = input.dataThrough < goal.periodEnd ? input.dataThrough : goal.periodEnd
  const dataDays = input.spend.ok ? sumSpend(input.spend.value, goal.periodStart, end).days : 0
  const raw = computeGoalPace({
    targetValue: goal.target,
    baselineValue: goal.baseline,
    periodStart: goal.periodStart,
    periodEnd: goal.periodEnd,
    today: input.today,
    actualToDate: input.resultsActual.value,
    dailyCapCents: null,
    medianCostPerResultCents7d: null,
    dataThrough: input.dataThrough,
  })
  const pace = withThinSampleGuard(raw, null, input.spend.ok ? dataDays : null)
  return {
    ok: true,
    value: {
      actual: input.resultsActual.value,
      expected: pace.expectedToDate === null ? null : Math.round(pace.expectedToDate),
      verdict: pace.verdict,
      reason: pace.reason,
      dataDays,
    },
  }
}

function spendProgress(input: ProgressInput, goal: GoalCard): Measured<SpendProgress> {
  if (!input.spend.ok) return fail(input.spend.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  // 广告数据还没进目标期：花了多少是不知道，不是 0。
  if (input.dataThrough < goal.periodStart) return fail('目标期里还没有广告数据')
  const currency = input.currency.value
  const end = input.dataThrough < goal.periodEnd ? input.dataThrough : goal.periodEnd
  const elapsed = Math.max(0, dayDiff(goal.periodStart, end) + 1)
  const totalDays = dayDiff(goal.periodStart, goal.periodEnd) + 1
  const pctTime = Math.round((elapsed / totalDays) * 100)
  const toDate = sumSpend(input.spend.value, goal.periodStart, end).total
  const mismatch = goal.budget !== null && goal.budgetCurrency !== null && goal.budgetCurrency.toUpperCase() !== currency.toUpperCase()
  const currencyNote = mismatch ? `目标卡写的是 ${goal.budgetCurrency}，广告账户是 ${currency}，不比` : null
  const pctSpent = goal.budget !== null && goal.budget > 0 && !mismatch ? Math.round((toDate / goal.budget) * 100) : null
  return { ok: true, value: { toDate, currency, budget: goal.budget, pctSpent, pctTime, currencyNote } }
}

export function qualifiedProgress(q: Measured<QualifiedBlock>): Measured<QualifiedProgress> {
  if (!q.ok) return fail(q.reason)
  const block = q.value
  if (!block.configured) return fail('这家客户还没设哪些阶段算合格客人')
  const sum = (pick: (r: QualifiedBlock['rows'][number]) => number) => block.rows.reduce((a, r) => a + pick(r), 0)
  return {
    ok: true,
    value: {
      windowStart: block.window.start,
      windowEnd: block.window.end,
      observeDays: block.observeDays,
      adLeads: sum(r => r.leads),
      qualified: sum(r => r.qualified.total),
      observing: sum(r => r.observing),
      noFollowup: sum(r => r.noFollowup),
      unattributed: block.unattributedQualified,
    },
  }
}

/** 合格客人那块的一行是哪种广告：按组记的看那个组；整个系列分钱的，系列下花过钱的组种类一致才算。 */
function rowResultType(row: QualifiedRow, types: Record<string, AdsetType>): CoreMetric | null | undefined {
  if (row.level === 'adset') return types[row.id] ? types[row.id].resultType : undefined
  const kinds = Object.values(types).filter(t => t.campaignId === row.id).map(t => t.resultType)
  if (kinds.length === 0) return undefined
  return kinds.every(k => k === kinds[0]) ? kinds[0] : null
}

function costPerQualified(input: ProgressInput, q: Measured<QualifiedProgress>): Measured<CostPerQualified> {
  if (!q.ok || !input.qualified.ok) return fail(q.ok ? '合格客人那块没读到' : q.reason)
  if (!input.adsetSpend.ok) return fail(input.adsetSpend.reason)
  if (!input.adsetTypes.ok) return fail(input.adsetTypes.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  const { windowStart, windowEnd } = q.value
  const spendFacts = input.adsetSpend.value
  if (spendFacts.from > windowStart || spendFacts.to < windowEnd) return fail('合格客人那段日子的花费没读全')
  const types = input.adsetTypes.value
  let form = 0
  let other = 0
  let unknown = 0
  for (const [adsetId, byDay] of Object.entries(spendFacts.byAdset)) {
    const spent = sumSpend({ from: spendFacts.from, to: spendFacts.to, byDay }, windowStart, windowEnd).total
    if (spent <= 0) continue
    const kind = types[adsetId]
    if (!kind) unknown += spent
    else if (kind.resultType === FORM_RESULT) form += spent
    else other += spent
  }
  let qualified = 0
  let skipped = 0
  for (const row of input.qualified.value.rows) {
    if (rowResultType(row, types) === FORM_RESULT) qualified += row.qualified.total
    else skipped += row.qualified.total
  }
  const spend = round2(form)
  return {
    ok: true,
    value: {
      // 合格 0 人是量到的数，不是没测成：照实写花了多少、一个都还没换来
      value: qualified === 0 ? null : Math.round(spend / qualified),
      spend,
      qualified,
      currency: input.currency.value,
      otherSpend: round2(other),
      unknownSpend: round2(unknown),
      skippedQualified: skipped,
    },
  }
}

function daysInMonth(monthStart: string): number {
  const y = Number(monthStart.slice(0, 4))
  const m = Number(monthStart.slice(5, 7))
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

type GoogleSplit = { ok: true; byFrame: Partial<Record<FrameChannel, number>>; other: number } | { ok: false; reason: string }

/** 谷歌那两样这个月各花了多少。日子、币种对不上一律当没读到，不拿 0 顶。纯函数。 */
export function googleMonthSplit(g: Measured<GoogleChannelSpendFacts> | null | undefined, monthStart: string, through: string, currency: string): GoogleSplit {
  if (!g) return { ok: false, reason: '谷歌的花费这次没读' }
  if (!g.ok) return { ok: false, reason: g.reason }
  const v = g.value
  if (v.from !== monthStart || v.to !== through) return { ok: false, reason: `谷歌读到的是 ${mmdd(v.from)}~${mmdd(v.to)}，跟脸书的日子对不上` }
  if (v.currency !== null && v.currency.toUpperCase() !== currency) return { ok: false, reason: `谷歌账户是 ${v.currency}，框写的是 ${currency}，不比` }
  const byFrame: Partial<Record<FrameChannel, number>> = {}
  let other = 0
  for (const [type, spent] of Object.entries(v.byChannel)) {
    const ch = GOOGLE_TYPE_TO_FRAME[type]
    if (ch) byFrame[ch] = round2((byFrame[ch] ?? 0) + spent)
    else other = round2(other + spent)
  }
  return { ok: true, byFrame, other }
}

/** 本月框里那几样花了多少。框没定每月上限 = null（消息里不写这一行）。 */
export function monthSpend(input: ProgressInput): Measured<MonthSpend> | null {
  if (!input.frame.ok) return fail(input.frame.reason)
  const frame = input.frame.value
  if (!frame || !frame.monthlyCap) return null
  const monthStart = `${input.today.slice(0, 8)}01`
  if (input.dataThrough < monthStart) return fail('这个月还没有广告数据')
  if (!input.spend.ok) return fail(input.spend.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  if (input.currency.value.toUpperCase() !== frame.currency) return fail(`框写的是 ${frame.currency}，广告账户是 ${input.currency.value}，不比`)
  if (input.spend.value.from > monthStart) return fail('这个月的花费没读全')
  const metaSpent = sumSpend(input.spend.value, monthStart, input.dataThrough).total
  const channels = frame.monthlyCap.channels
  const google = channels.some(c => c !== 'meta') ? googleMonthSplit(input.googleSpend, monthStart, input.dataThrough, frame.currency) : null
  const readable: Array<{ channel: FrameChannel; spent: number }> = []
  const unreadable: FrameChannel[] = []
  for (const channel of channels) {
    if (channel === 'meta') readable.push({ channel, spent: metaSpent })
    else if (google?.ok) readable.push({ channel, spent: google.byFrame[channel] ?? 0 })
    else unreadable.push(channel)
  }
  const otherGoogle = google?.ok ? google.other : 0
  const spentReadable = round2(readable.reduce((a, r) => a + r.spent, 0) + otherGoogle)
  const elapsed = dayDiff(monthStart, input.dataThrough) + 1
  return {
    ok: true,
    value: {
      monthStart,
      through: input.dataThrough,
      pctTime: Math.round((elapsed / daysInMonth(monthStart)) * 100),
      cap: frame.monthlyCap.amount,
      currency: frame.currency,
      readable,
      unreadable,
      unreadableReason: unreadable.length === 0 ? null : google && !google.ok ? google.reason : 'ME 还读不到',
      otherGoogle,
      spentReadable,
      remaining: unreadable.length > 0 ? null : round2(frame.monthlyCap.amount - spentReadable),
    },
  }
}

/**
 * 涨粉组最近 7 天：花了多少、主页新增几个粉、每个粉多少钱。没有涨粉组 = null（早报不写这一行）。
 * 有花费的那几天里有一天读不到粉丝数 → 没测成，不拿 0 顶。
 */
export function pageLikesProgress(input: ProgressInput): Measured<PageLikesProgress> | null {
  const facts = input.pageLikes
  if (facts === undefined || facts === null) return null
  if (!facts.ok) return fail(facts.reason)
  if (!input.currency.ok) return fail(input.currency.reason)
  const windowEnd = input.dataThrough
  const windowStart = addDays(windowEnd, -(PAGE_LIKES_WINDOW_DAYS - 1))
  if (facts.value.from > windowStart || facts.value.to < windowEnd) return fail('涨粉组最近 7 天的数没读全')
  let spend = 0
  let likes = 0
  let groups = 0
  for (const byDay of Object.values(facts.value.byAdset)) {
    let groupSpend = 0
    for (const [day, v] of Object.entries(byDay)) {
      if (day < windowStart || day > windowEnd || v.spend <= 0) continue
      if (v.likes === null) return fail(`${mmdd(day)} 那天涨粉组的粉丝数读不到`)
      groupSpend += v.spend
      likes += v.likes
    }
    if (groupSpend > 0) groups += 1
    spend += groupSpend
  }
  if (groups === 0) return null
  const total = round2(spend)
  return {
    ok: true,
    value: { windowStart, windowEnd, groups, spend: total, likes, costPerLike: likes > 0 ? round2(total / likes) : null, currency: input.currency.value },
  }
}

export function buildProgress(input: ProgressInput): HeadProgress {
  const q = qualifiedProgress(input.qualified)
  const likes = pageLikesProgress(input)
  const base = {
    today: input.today,
    dataThrough: input.dataThrough,
    goal: input.goal,
    qualified: q,
    costPerQualified: costPerQualified(input, q),
    frame: input.frame,
    month: monthSpend(input),
    patrolDate: input.patrolDate,
    patrolNote: input.patrolNote,
    ...(likes ? { pageLikes: likes } : {}),
  }
  if (!input.goal.ok) {
    const reason = input.goal.reason
    return { ...base, dayIndex: null, totalDays: null, results: fail(reason), spend: fail(reason) }
  }
  const goal = input.goal.value
  const { dayIndex, totalDays } = goalDays(goal, input.today)
  return { ...base, dayIndex, totalDays, results: resultsProgress(input, goal), spend: spendProgress(input, goal) }
}
