/**
 * 卫青 · 主脑在客户框里自己动手：从今天排好的 1–3 件事里，挑出 AI 可以自己做的那几件。纯函数。
 *
 * PM 2026-12-08「开工」时看到的口径：早报里暂停、减钱这类建议，只要不碰框里那几件不许碰的事，AI 直接做，
 * 做完在 Telegram 告诉他，他回「撤」就改回；新开广告、新受众、新素材照旧先问他。
 *
 * 这一刀只做两种「只会让花费变少」的动作：
 *   · 花钱没结果（D3）→ 停掉这个组
 *   · 单次成本连续偏高（cost_high）→ 这个组的日预算减两成
 * 加钱、挪钱这一刀不自己做，原因有两条：① 挪钱要给另一个组加预算，内核现在规定 AI 自动加钱一律要 PM 批；
 * ② 框管的是脸书、谷歌搜索、YouTube 三样本月合计，后两样的花费系统还读不全，核不了「加完会不会超」。
 * 照旧等 PM 定（下一刀再放）。
 *
 * 🔴 框没开「框里的事 AI 自己做」、读不到框、没有生效的目标卡 → 一件都不做，整份照旧只提议。
 * 🔴 一天最多动两处、最多停一个组；停完至少还要有一个组在投（框里「不许把广告全部关掉」）。
 *    跨轮也算：今天早些时候主脑已经交过的单照样计数；36 小时内主脑动过的组不再动、停过的组按不在投算。
 *    内核在碰平台之前还会按刚抓的快照再查一次「停完还有没有别的组在投」，这里只是第一道。
 * 🔴 巡察标了「只提醒、不自动停」的组不停；框里「不许碰」写到的组不动。
 * 🔴 只动预算挂在广告组自己身上的组；预算挂在系列上的这一刀不碰。
 * 🔴 这里只挑；放不放行由内核定（框、±20%、72 小时、日上限、实验、撤回处理），内核拒了照实写进早报。
 */
import { menuFor } from './candidates'
import type { ClientAdsFrame } from '../../frame/client-frame'
import type { GoalCard, HeadCandidate, Measured, RankOutcome } from './types'

/** 一天最多自己动几处 */
export const MAX_ACTIONS_PER_DAY = 2
/** 一天最多自己停几个组 */
export const MAX_PAUSES_PER_DAY = 1
/** 减预算一次减多少（内核信封上限也是两成，向上取整保证不超） */
export const CUT_RATIO = 0.2
/** 减完低于这个数（分）就不减了：再减等于停，交给 PM */
export const MIN_BUDGET_AFTER_CUT_MINOR = 100
/** 广告组设置快照超过这么多小时没更新，就不按它动手 */
export const LIVE_MAX_AGE_HOURS = 36

export const MONEY_UP_REASON = '加钱、挪钱还没放开给 AI 自己做：要给组加预算，系统现在规定 AI 加钱一律要你批；谷歌和 YouTube 的花费也还读不全，核不了月合计会不会超框。照旧等你定'
export const ASK_FIRST_REASON = '新素材、新受众照旧先问你'
export const NOT_A_MOVE_REASON = '这件不是停组或减预算，AI 不自己做'

/** 广告组现在的设置（最新一份快照）。 */
export interface LiveAdset {
  id: string
  adAccountId: string
  status: string | null
  /** 'abo' = 预算在组上；'cbo' = 预算在系列上 */
  budgetLevel: string | null
  dailyBudgetMinor: number | null
  capturedAt: string
}

/** 主脑自己最近交过的一单（从 action_runs 读回来）。 */
export interface RecentAct {
  adsetId: string
  kind: ActKind
  /** action_runs.status 原样 */
  status: string
  /** 哪天的早报交的（input.cycle_date）；读不到 = null */
  cycleDate: string | null
  createdAt: string
}

export type LiveView =
  | { ok: true; adsets: LiveAdset[]; recentActs: RecentAct[] }
  | { ok: false; reason: string }

export type ActKind = 'pause' | 'cut_budget'

export interface PlannedAction {
  /** 早报里给 PM 看的编号（回「撤 1」用） */
  no: number
  candidateId: string
  code: string
  kind: ActKind
  adsetId: string
  adsetName: string | null
  adAccountId: string
  /** 改前日预算（分） */
  beforeCents: number
  /** 改后日预算（分）；停组 = 0 */
  afterCents: number
  /** 为什么做（早报里那条的判断 + 看到的数） */
  why: string
}

export interface SkippedPick {
  candidateId: string
  target: string
  reason: string
}

export interface ActPlan {
  /** 整份不动手的原因；能动 = null */
  blocked: string | null
  actions: PlannedAction[]
  skipped: SkippedPick[]
}

export interface PlanInput {
  frame: Measured<ClientAdsFrame | null>
  goal: Measured<GoalCard>
  candidates: readonly HeadCandidate[]
  rank: RankOutcome
  live: LiveView
  now: Date
  /** 今天（新西兰日期 YYYY-MM-DD），用来数今天已经交过几单 */
  today: string
}

const MONEY_UP_CODES = new Set(['O1', 'O3', 'goal_behind', 'D5'])
const KIND_BY_CODE: Readonly<Record<string, ActKind>> = { D3: 'pause', cost_high: 'cut_budget' }

/** 整份不动手的原因；能动 = null。 */
export function blockedReason(frame: PlanInput['frame'], goal: PlanInput['goal']): string | null {
  if (!frame.ok) return `框读不到（${frame.reason}），AI 不自己动手`
  if (!frame.value) return '这家客户还没定框，AI 不自己动手'
  if (!frame.value.aiActsInside) return '框还没开「框里的事 AI 自己做」，下面只是提议'
  if (!goal.ok) return `没有生效的目标卡（${goal.reason}），AI 不自己动手`
  if (goal.value.status !== 'active') return '目标卡还是草稿，AI 不自己动手'
  return null
}

function nameOf(c: HeadCandidate): string {
  const named = c.targets.find(t => t.name)
  if (named?.name) return named.name
  const first = c.targets[0]
  return !first || first.level === 'client' ? '整个客户' : first.id
}

/** 这条建议能不能变成一种 AI 自己做的动作；不能 → 原因。 */
function kindFor(c: HeadCandidate): { kind: ActKind } | { reason: string } {
  const kind = KIND_BY_CODE[c.code]
  if (kind) return { kind }
  if (MONEY_UP_CODES.has(c.code) || c.suggestion.includes('加预算')) return { reason: MONEY_UP_REASON }
  const duty = menuFor(c.code).duty
  if (duty === 'creative' || duty === 'audience') return { reason: ASK_FIRST_REASON }
  return { reason: NOT_A_MOVE_REASON }
}

function ageHours(iso: string, now: Date): number {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? (now.getTime() - t) / 3_600_000 : Number.POSITIVE_INFINITY
}

/** 这个组现在能不能被这一刀动；不能 → 原因。 */
function liveProblem(a: LiveAdset | undefined, now: Date): string | null {
  if (!a) return '读不到这个组现在的设置，不动'
  if (ageHours(a.capturedAt, now) > LIVE_MAX_AGE_HOURS) return `这个组的设置超过 ${LIVE_MAX_AGE_HOURS} 小时没更新，不按旧数动`
  if (a.status !== 'ACTIVE') return '这个组现在不在投，不用动'
  if (a.budgetLevel !== 'abo') return '这个组的预算挂在系列上，这一刀只动组自己的预算'
  if (!Number.isSafeInteger(a.dailyBudgetMinor) || (a.dailyBudgetMinor as number) <= 0) return '读不到这个组的日预算，不动'
  return null
}

/**
 * 建议指的那个组现在已经不在投（组或所在系列停了）→ 这条不用做，先说这个，免得 PM 以为还要他定。
 * 只认够新的快照：抓快照的任务断了时，旧快照里的「停了」不能拿来对 PM 说「不用动」。
 */
function stoppedTarget(c: HeadCandidate, live: ReadonlyMap<string, LiveAdset>, now: Date): string | null {
  if (c.targets.length !== 1 || c.targets[0].level !== 'adset') return null
  const a = live.get(c.targets[0].id)
  if (!a || a.status === 'ACTIVE' || ageHours(a.capturedAt, now) > LIVE_MAX_AGE_HOURS) return null
  return '这个组现在已经不在投（组或所在系列停了），这条不用动'
}

/** 内核没放行、被别的单顶掉的，等于没动过；其余（含等你批、出错）一律按动过算，宁可少做。 */
const NOT_COUNTED = new Set(['denied', 'superseded'])

/** 今天已经用掉几处、还剩几个组在投、哪些组近 36 小时动过。 */
interface Tally { actions: number; pauses: number; active: number; adsets: Set<string> }

function startTally(live: { adsets: readonly LiveAdset[]; recentActs: readonly RecentAct[] }, now: Date, today: string): Tally {
  const recent = live.recentActs.filter(r => !NOT_COUNTED.has(r.status) && ageHours(r.createdAt, now) <= LIVE_MAX_AGE_HOURS)
  const todays = recent.filter(r => r.cycleDate === today)
  const paused = new Set(recent.filter(r => r.kind === 'pause').map(r => r.adsetId))
  const active = live.adsets.filter(a => a.status === 'ACTIVE' && ageHours(a.capturedAt, now) <= LIVE_MAX_AGE_HOURS && !paused.has(a.id)).length
  return {
    actions: todays.length,
    pauses: todays.filter(r => r.kind === 'pause').length,
    active,
    adsets: new Set(recent.map(r => r.adsetId)),
  }
}

function capProblem(kind: ActKind, tally: Tally): string | null {
  if (tally.actions >= MAX_ACTIONS_PER_DAY) return `今天已经动了 ${MAX_ACTIONS_PER_DAY} 处，一天最多这么多，其余留给你看`
  if (kind !== 'pause') return null
  if (tally.pauses >= MAX_PAUSES_PER_DAY) return '今天已经停了一个组，一天最多停一个'
  if (tally.active - 1 < 1) return '这是最后一个在投的组，停了广告就全关了（框里不许）'
  return null
}

/** 这条建议本身不让 AI 动的原因（巡察只提醒、框里写了不许碰）。 */
function candidateProblem(c: HeadCandidate, kind: ActKind, target: { id: string; name: string | null }, noTouch: readonly string[]): string | null {
  if (kind === 'pause' && c.autoPauseEligible === false) return '巡察标了这个组「只提醒、不自动停」，AI 不自己停，交给你定'
  const name = target.name?.trim()
  if (noTouch.some(t => t.includes(target.id) || (name ? t.includes(name) : false))) return '框里「不许碰」写到了这个组，AI 不动'
  return null
}

function cutAfter(before: number): number | null {
  const after = Math.ceil(before * (1 - CUT_RATIO))
  return after < before && after >= MIN_BUDGET_AFTER_CUT_MINOR ? after : null
}

export function planFrameActions(input: PlanInput): ActPlan {
  const plan: ActPlan = { blocked: blockedReason(input.frame, input.goal), actions: [], skipped: [] }
  if (plan.blocked || input.rank.method === 'none' || input.rank.picks.length === 0) return plan
  if (!input.live.ok) return { ...plan, blocked: `读不到广告组现在的设置（${input.live.reason}），AI 不自己动手` }
  const live = new Map(input.live.adsets.map(a => [a.id, a]))
  const byId = new Map(input.candidates.map(c => [c.id, c]))
  const tally = startTally(input.live, input.now, input.today)
  const noTouch = input.frame.ok && input.frame.value ? input.frame.value.noTouch : []
  const skip = (c: HeadCandidate, reason: string) => plan.skipped.push({ candidateId: c.id, target: nameOf(c), reason })

  for (const pick of [...input.rank.picks].sort((a, b) => a.rank - b.rank)) {
    const c = byId.get(pick.candidateId)
    if (!c) continue
    const stopped = stoppedTarget(c, live, input.now)
    if (stopped) { skip(c, stopped); continue }
    const mapped = kindFor(c)
    if ('reason' in mapped) { skip(c, mapped.reason); continue }
    const adsets = c.targets.filter(t => t.level === 'adset')
    if (adsets.length !== 1 || c.targets.length !== 1) { skip(c, '这件涉及的不是单独一个广告组，AI 不自己做'); continue }
    const target = adsets[0]
    const a = live.get(target.id)
    const problem = candidateProblem(c, mapped.kind, target, noTouch)
      ?? liveProblem(a, input.now)
      ?? (tally.adsets.has(target.id) ? `这个组 ${LIVE_MAX_AGE_HOURS} 小时内 AI 已经自己动过，先看效果` : null)
      ?? capProblem(mapped.kind, tally)
    if (problem || !a) { skip(c, problem ?? '读不到这个组现在的设置，不动'); continue }
    const before = a.dailyBudgetMinor as number
    const after = mapped.kind === 'cut_budget' ? cutAfter(before) : 0
    if (after === null) { skip(c, '这个组的预算已经很低，再减等于停，交给你定'); continue }
    tally.adsets.add(target.id)
    tally.actions += 1
    if (mapped.kind === 'pause') { tally.pauses += 1; tally.active -= 1 }
    plan.actions.push({
      no: plan.actions.length + 1,
      candidateId: c.id,
      code: c.code,
      kind: mapped.kind,
      adsetId: target.id,
      adsetName: target.name,
      adAccountId: a.adAccountId,
      beforeCents: before,
      afterCents: after,
      why: `${c.judgment}（${c.seen}）`,
    })
  }
  return plan
}
