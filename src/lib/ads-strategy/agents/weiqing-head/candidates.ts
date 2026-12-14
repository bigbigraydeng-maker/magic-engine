/**
 * 卫青 · 主脑：从巡察已判「成立」的发现 + 两条主脑自己的确定性检查，拼出今天的候选清单。纯函数。
 *
 * 🔴 只收 status = 'hit' 的发现：判不了的（结果种类对不上、样本不够……）巡察那边就是 not_comparable，这里不捡。
 * 🔴 「看到的数」按每个广告组自己的结果种类（留资 / 开聊）写，不拿客户主结果一刀切。
 *    单次成本灯是巡察按客户主结果算的：只收结果种类跟主结果一样的组，种类不一样的不捡（数字对不上名词）。
 * 🔴 线索跟进率不到 80% 时，加钱类建议改口「先补跟进，暂不建议加预算」，跟广告健康页同一道闸（war-map/followup.ts）。
 * 🔴 建议从固定菜单里取，模型不能改；任何建议都只是提议，不会自动动。
 */
import { CORE_METRIC_NOUN, type CoreMetric } from '../../rules/core-metric'
import type { Diagnosis, DiagnosisUnit } from '../../portfolio/diagnostics/types'
import type { ScorecardUnit } from '../../portfolio/scorecard'
import type { PatrolCostVerdict } from '../patrol-cost'
import { budgetHoldFor, withBudgetHold, type FollowupInput } from '../../war-map/followup'
import type { CandidateSource, CandidateTarget, HeadCandidate, HeadDuty, HeadProgress } from './types'

/** 模型一次最多看这么多条（按固定先后截）。 */
export const MAX_CANDIDATES = 12

interface MenuItem { duty: HeadDuty; priority: number; label: string; suggestion: string }

const NOT_AUTO = '（只提议，不会自动动）'
const MONEY_PM = '（只提议，加钱只认 PM 本人）'

/**
 * 固定先后 + 建议菜单。数字越小越急：
 * 昨天一分钱没花 > 授权/数据断了 > 投不出去 > 花钱没结果 > 线索没人跟进 / 版位漏钱 > 单次成本连续偏高
 * > 素材累了/点进去变差 > 预算和结果错配 > 目标进度落后 > 受众池的事 > 可以加力的地方。
 */
export const MENU: Readonly<Record<string, MenuItem>> = {
  zero_spend: { duty: 'guard', priority: 1, label: '昨天一分钱没花', suggestion: `先看广告是不是都停了、账户能不能付款；该投的恢复投放${NOT_AUTO}` },
  D7: { duty: 'guard', priority: 2, label: '授权或数据断了', suggestion: '先把授权或数据接回来；修好之前别按这几天的数字下结论' },
  D8: { duty: 'guard', priority: 2, label: '授权或数据断了', suggestion: '先把授权或数据接回来；修好之前别按这几天的数字下结论' },
  D1: { duty: 'guard', priority: 3, label: '投不出去', suggestion: '打开广告后台看钱为什么花不出去（单日花费上限、付款方式、广告审核）' },
  D3: { duty: 'guard', priority: 4, label: '花钱没结果', suggestion: `确认这个组该停、该降预算，还是先换素材再看${NOT_AUTO}` },
  followup_backlog: { duty: 'guard', priority: 5, label: '线索没人跟进', suggestion: '打开客人名单逐条联系' },
  D9: { duty: 'guard', priority: 5, label: '版位漏钱', suggestion: `看看要不要把漏钱的版位关掉${NOT_AUTO}` },
  cost_high: { duty: 'money', priority: 6, label: '单次成本连续偏高', suggestion: `先看是不是素材看腻了或竞价变贵，确认后换新素材或降预算${NOT_AUTO}` },
  D2: { duty: 'creative', priority: 7, label: '素材累了', suggestion: '准备新素材替换（新素材要 PM 批）' },
  D10: { duty: 'creative', priority: 7, label: '点进去之后变差', suggestion: '看落地页或表单是不是出了问题，再决定换不换素材' },
  D5: { duty: 'money', priority: 8, label: '预算和结果错配', suggestion: `把预算往出结果的单位挪一点${MONEY_PM}` },
  goal_behind: { duty: 'money', priority: 9, label: '目标进度落后', suggestion: '按现在的速度到不了目标：加预算、换素材还是调目标，由 PM 定' },
  D4: { duty: 'audience', priority: 10, label: '攒下的受众没收割', suggestion: '看看要不要给攒下的受众开再营销（找人那边以后会出具体提议）' },
  D11: { duty: 'audience', priority: 10, label: '受众池断供', suggestion: '看看受众池要不要补（找人那边以后会出具体提议）' },
  O2: { duty: 'audience', priority: 10, label: '漏斗缺位', suggestion: '看看要不要补一个再营销组（找人那边以后会出具体提议）' },
  O1: { duty: 'creative', priority: 11, label: '潜在爆款', suggestion: `这条素材可以多给一点量${MONEY_PM}` },
  O3: { duty: 'money', priority: 11, label: '可以加力的地方', suggestion: `可以考虑给它加一点预算${MONEY_PM}` },
}

const OTHER: MenuItem = { duty: 'guard', priority: 12, label: '其它', suggestion: '先看一眼再决定要不要动' }

export function menuFor(code: string): MenuItem {
  return MENU[code] ?? OTHER
}

export interface CandidateInput {
  problems: readonly Diagnosis[]
  opportunities: readonly Diagnosis[]
  patrolCost: PatrolCostVerdict | null
  units: readonly ScorecardUnit[]
  progress: HeadProgress
  /** 广告线索跟进情况（读法同广告健康页）；没读（考试）= null */
  followup: FollowupInput | null
  /** 昨天在目标期内、巡察已经拉过那天的数、而且全客户花费是 0 → 那一天；否则 null */
  zeroSpendDay: string | null
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? n.toLocaleString('en-US') : n.toLocaleString('en-US', { maximumFractionDigits: 2 })
}

function toTarget(u: DiagnosisUnit): CandidateTarget {
  return { level: u.level, id: u.id, name: u.name }
}

function unitSpend(units: readonly ScorecardUnit[], targets: readonly CandidateTarget[]): number | null {
  const ids = new Set(targets.map(t => t.id))
  const hit = units.filter(u => ids.has(u.id))
  return hit.length === 0 ? null : Math.round(hit.reduce((a, u) => a + u.spend, 0) * 100) / 100
}

function fromDiagnosis(d: Diagnosis, source: CandidateSource, units: readonly ScorecardUnit[]): HeadCandidate {
  const menu = menuFor(d.code)
  const targets = d.units.map(toTarget)
  const sample = d.sample.map(s => `${s.label} ${fmtNum(s.value)}`).join('；')
  return {
    id: `${d.code}:${targets.map(t => t.id).join('+') || 'client'}`,
    duty: menu.duty,
    source,
    code: d.code,
    priority: menu.priority,
    targets,
    seen: sample || '（巡察没附样本数）',
    judgment: d.title,
    suggestion: d.manualTask?.how ?? menu.suggestion,
    spend: unitSpend(units, targets),
    href: d.manualTask?.href ?? null,
    ...(d.autoPauseEligible === undefined ? {} : { autoPauseEligible: d.autoPauseEligible }),
  }
}

/**
 * 成本灯是按客户主结果算的。成绩单里这个组的 targetCost 不是 null = 它自己的结果种类就是主结果，名词跟着它写；
 * 成绩单里有这个组、但种类跟主结果不一样或判不了 → 这盏灯的数对不上它，不捡（返回 null）；
 * 成绩单里没有这个组（比如预算在系列层）→ 照收，名词写「按主要结果算」。
 */
function costNoun(units: readonly ScorecardUnit[], adsetId: string): string | null {
  const u = units.find(x => x.id === adsetId)
  if (!u) return '按主要结果算的单次成本'
  if (u.targetCost === null || u.separate !== null || u.resultType === null) return null
  return `每条${CORE_METRIC_NOUN[u.resultType as CoreMetric]}`
}

function fromCostFlags(cost: PatrolCostVerdict | null, units: readonly ScorecardUnit[]): HeadCandidate[] {
  if (!cost || cost.status !== 'ok') return []
  const menu = MENU.cost_high
  return cost.flags.flatMap(f => {
    const noun = costNoun(units, f.adsetId)
    if (noun === null) return []
    const cur = f.currency ? `${f.currency} ` : ''
    const targets: CandidateTarget[] = [{ level: 'adset', id: f.adsetId, name: f.adsetName }]
    return [{
      id: `cost_high:${f.adsetId}`,
      duty: menu.duty,
      source: 'patrol_cost' as const,
      code: 'cost_high',
      priority: menu.priority,
      targets,
      seen: `近 3 天${noun}约 ${cur}${fmtNum(f.rollingCpl)}，目标 ${cur}${fmtNum(f.targetCpl)}（截至 ${f.windowEnd}）`,
      judgment: '单次成本连续偏高',
      suggestion: menu.suggestion,
      spend: unitSpend(units, targets),
      href: null,
    }]
  })
}

/**
 * 线索没人跟进：只报近 7 天里真要员工打电话的人。
 * AI 已经发过目录信、在等回信的不算（PM 12-12：AI 接手直到客人回信）；更早的老积压 PM 定过不补发，早报不再报。
 * 名字、广告组名都不进这一条（广告组名会被读成建议的一部分）。AI 发没发过信读不到 → 全算要打电话的，并写明没读到。
 */
function fromFollowup(f: FollowupInput | null): HeadCandidate[] {
  if (!f || f.unreadable || f.inWindow <= 0) return []
  const ai = f.aiCatalogue
  const known = typeof ai === 'number'
  const toCall = known ? Math.max(f.inWindow - ai, 0) : f.inWindow
  if (toCall <= 0) return []
  const m = MENU.followup_backlog
  const rate = f.rateWithin24h === null ? '' : `；24 小时内跟进率 ${Math.round(f.rateWithin24h * 100)}%`
  const split = known
    ? `AI 已经发过目录信、在等回信的 ${ai} 人；需要员工打电话的 ${toCall} 人`
    : `AI 有没有给他们发过目录信没读到，先全算成需要员工打电话的 ${toCall} 人`
  return [{
    id: 'followup_backlog', duty: m.duty, source: 'head_check', code: 'followup_backlog', priority: m.priority,
    targets: [{ level: 'client', id: 'client', name: null }],
    seen: `近 7 天的广告线索里，超过 24 小时还没有员工联系的 ${f.inWindow} 人：${split}${rate}`,
    judgment: '这几个人还没人打过电话，再拖就凉了',
    suggestion: `员工今天在 CRM「今天要联系」里把这 ${toCall} 个人打一遍`,
    spend: null, href: null,
  }]
}

/** 加钱类建议：潜在爆款、可以加力、目标落后，或建议里写了「加预算」。 */
function addsMoney(c: HeadCandidate): boolean {
  return c.code === 'O1' || c.code === 'O3' || c.code === 'goal_behind' || c.suggestion.includes('加预算')
}

function headChecks(input: CandidateInput): HeadCandidate[] {
  const out: HeadCandidate[] = []
  const goal = input.progress.goal
  const clientTarget: CandidateTarget[] = [{ level: 'client', id: 'client', name: null }]
  if (input.zeroSpendDay) {
    const m = MENU.zero_spend
    out.push({
      id: 'zero_spend', duty: m.duty, source: 'head_check', code: 'zero_spend', priority: m.priority, targets: clientTarget,
      seen: `${input.zeroSpendDay} 全部广告账户花费 0`, judgment: '目标期内整天没投出去', suggestion: m.suggestion, spend: null, href: null,
    })
  }
  const r = input.progress.results
  if (goal.ok && r.ok && (r.value.verdict === 'behind' || r.value.verdict === 'unreachable_within_caps')) {
    const m = MENU.goal_behind
    const expected = r.value.expected === null ? '' : ` / 按节奏该到 ${fmtNum(r.value.expected)}`
    out.push({
      id: 'goal_behind', duty: m.duty, source: 'head_check', code: 'goal_behind', priority: m.priority, targets: clientTarget,
      seen: `${goal.value.metricLabel}已到 ${fmtNum(r.value.actual)}${expected}（目标 ${fmtNum(goal.value.target)}）`,
      judgment: r.value.reason, suggestion: m.suggestion, spend: null, href: null,
    })
  }
  return out
}

/** 固定先后：priority 小的在前，同级花费大的在前，再按编号，保证可复现。 */
export function byFixedOrder(a: HeadCandidate, b: HeadCandidate): number {
  if (a.priority !== b.priority) return a.priority - b.priority
  const sa = a.spend ?? -1
  const sb = b.spend ?? -1
  if (sa !== sb) return sb - sa
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function buildCandidates(input: CandidateInput): HeadCandidate[] {
  const all = [
    ...headChecks(input),
    ...input.problems.filter(d => d.status === 'hit').map(d => fromDiagnosis(d, 'patrol_problem', input.units)),
    ...fromCostFlags(input.patrolCost, input.units),
    ...input.opportunities.filter(d => d.status === 'hit').map(d => fromDiagnosis(d, 'patrol_opportunity', input.units)),
    ...fromFollowup(input.followup),
  ]
  const hold = budgetHoldFor(input.followup ?? undefined)
  const seen = new Set<string>()
  const unique = all
    .filter(c => (seen.has(c.id) ? false : (seen.add(c.id), true)))
    .map(c => (hold && addsMoney(c) ? { ...c, suggestion: withBudgetHold(c.suggestion, true) } : c))
  return unique.sort(byFixedOrder).slice(0, MAX_CANDIDATES)
}
