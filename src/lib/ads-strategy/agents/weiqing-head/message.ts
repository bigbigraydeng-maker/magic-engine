/**
 * 卫青 · 主脑：拼每天早上推给 PM 的那一条。纯函数。
 *
 * 规矩（设计文档第 2 节）：先进度、后建议；每条建议三段「看到的数 / 据此判断 / 建议」；
 * 读不到的写「没测成」；没有值得做的写「今天不用动」；AI 没排成写明按固定规则列。
 */
import { APP_BASE } from '@/lib/pm-todo/binding-request-items'
import type { CandidateTarget, HeadCandidate, HeadProgress, RankOutcome } from './types'

/** Telegram 单条上限 4096 字，留点余量。 */
const MAX_CHARS = 3900

const CURRENCY_PREFIX: Readonly<Record<string, string>> = { NZD: 'NZ$', AUD: 'A$', USD: 'US$' }

export function money(amount: number, currency: string): string {
  const n = Math.round(amount).toLocaleString('en-US')
  const code = currency.trim().toUpperCase()
  const prefix = CURRENCY_PREFIX[code]
  if (prefix) return `${prefix}${n}`
  return code ? `${code} ${n}` : n
}

function mmdd(iso: string): string {
  return iso.slice(5)
}

function goalSection(p: HeadProgress): string[] {
  if (!p.goal.ok) return [`【目标】${p.goal.reason}`]
  const g = p.goal.value
  const draft = g.status === 'draft' ? '（目标卡还是草稿，先按草稿数字算）' : ''
  const day = p.dayIndex !== null && p.totalDays !== null ? `第 ${p.dayIndex}/${p.totalDays} 天` : ''
  const lines = [`【目标】${g.title}${draft}`]
  if (p.results.ok) {
    const exp = p.results.value.expected === null ? '' : `，按节奏该到 ${p.results.value.expected}`
    lines.push(`· ${g.metricLabel}：已到 ${p.results.value.actual} / 目标 ${g.target}（${day}${exp}）`)
  } else {
    lines.push(`· ${g.metricLabel}：没测成（${p.results.reason}）；目标 ${g.target}（${day}）`)
  }
  lines.push(spendLine(p))
  return lines
}

function spendLine(p: HeadProgress): string {
  if (!p.spend.ok) {
    const g = p.goal.ok ? p.goal.value : null
    const budget = g && g.budget !== null ? `；这笔钱 ${money(g.budget, g.budgetCurrency ?? '')}` : ''
    return `· 花钱：没测成（${p.spend.reason}）${budget}`
  }
  const s = p.spend.value
  const spent = `已花 ${money(s.toDate, s.currency)}`
  if (s.budget === null) return `· 花钱：${spent}（目标卡没写这笔钱）`
  const budgetCur = p.goal.ok && p.goal.value.budgetCurrency ? p.goal.value.budgetCurrency : s.currency
  const pct = s.pctSpent === null ? '' : `${s.pctSpent}%；`
  const note = s.currencyNote ? `；${s.currencyNote}` : ''
  return `· 花钱：${spent} / 这笔钱 ${money(s.budget, budgetCur)}（${pct}时间过去 ${s.pctTime}%）${note}`
}

function qualifiedLines(p: HeadProgress): string[] {
  if (!p.qualified.ok) return [`· 合格客人：没测成（${p.qualified.reason}）`]
  const q = p.qualified.value
  const head = `· 合格客人（${mmdd(q.windowStart)}~${mmdd(q.windowEnd)}，第一次跟进满 ${q.observeDays} 天才算得准）`
  const lines = [`${head}：广告带来 ${q.adLeads} 人，合格 ${q.qualified} 人；还在观察期 ${q.observing} 人、没人跟进过 ${q.noFollowup} 人，这两拨还不能算没成`]
  lines.push(costLine(p))
  return lines
}

function costLine(p: HeadProgress): string {
  const c = p.costPerQualified
  const cur = c.ok ? c.value.currency : p.spend.ok ? p.spend.value.currency : p.history?.currency ?? ''
  const target = p.targetCostPerQualified === null ? '目标：还没定' : `目标：${money(p.targetCostPerQualified, cur)}`
  const history = p.history ? `；历史参考 ${money(p.history.value, p.history.currency)}（${p.history.source}）` : ''
  const now = !c.ok
    ? `没测成（${c.reason}）`
    : c.value.value === null
      ? `算不出——同一段日子广告花 ${money(c.value.spend, c.value.currency)}，合格客人还是 0（观察期的人还没算进来）`
      : `约 ${money(c.value.value, c.value.currency)}（同一段日子广告花 ${money(c.value.spend, c.value.currency)} ÷ 合格 ${c.value.qualified} 人；观察期的人还没算进来，这个数偏高）`
  return `· 每个合格客人花了：${now}；${target}${history}`
}

function targetNames(targets: readonly CandidateTarget[]): string {
  if (targets.length === 0 || targets.every(t => t.level === 'client')) return '整个客户'
  // 账户级的发现名字常常就是一串账户号，前面说清这是广告账户。
  return targets.map(t => (t.level === 'account' ? `广告账户 ${t.name ?? t.id.replace(/^act_/, '')}` : t.name ?? t.id)).join('、')
}

function picksSection(candidates: readonly HeadCandidate[], rank: RankOutcome, patrolNote: string | null, staleBlocks: boolean): string[] {
  if (staleBlocks) return [`【今天】${patrolNote ?? '巡察结果没拿到'}，今天不排建议。`]
  if (rank.method === 'none' || rank.picks.length === 0) return ['【今天】今天不用动：巡察和主脑都没发现要紧的事。']
  const byId = new Map(candidates.map(c => [c.id, c]))
  const how = rank.method === 'model' ? '（AI 排的先后）' : `（AI 今天没排成，按固定规则列：${(rank.fallbackReason ?? '').slice(0, 60)}）`
  const lines = [`【今天建议做的 ${rank.picks.length} 件事】${how}`]
  for (const pick of rank.picks) {
    const c = byId.get(pick.candidateId)
    if (!c) continue
    lines.push(`${pick.rank}. ${targetNames(c.targets)}`)
    lines.push(`   看到的数：${c.seen}`)
    lines.push(`   据此判断：${c.judgment}`)
    lines.push(`   建议：${c.suggestion}`)
    if (rank.method === 'model') lines.push(`   为什么先做：${pick.why}`)
    if (c.href) lines.push(`   直达：${c.href.startsWith('/') ? `${APP_BASE}${c.href}` : c.href}`)
  }
  return lines
}

export interface MessageInput {
  label: string
  progress: HeadProgress
  candidates: readonly HeadCandidate[]
  rank: RankOutcome
  /** 巡察结果读不到或太旧：不排建议 */
  patrolUnusable: boolean
}

export const FOOTER = '只提议，没动任何广告。要纠正哪条，到 Claude 窗口说一句（这个机器人不收回复）。'
const CUT_MARK = '…（太长，截断了）'

export function buildMessage(input: MessageInput): string {
  const p = input.progress
  const body = [
    `卫青早报 · ${input.label} · ${mmdd(p.today)}（广告数据截至 ${mmdd(p.dataThrough)}）`,
    ...goalSection(p),
    ...qualifiedLines(p),
    ...(p.patrolNote && !input.patrolUnusable ? [`（${p.patrolNote}）`] : []),
    ...picksSection(input.candidates, input.rank, p.patrolNote, input.patrolUnusable),
  ].join('\n')
  // 太长只截中间，末尾「只提议，没动任何广告」那一行永远留着
  if (body.length + FOOTER.length + 1 <= MAX_CHARS) return `${body}\n${FOOTER}`
  return `${cutAt(body, MAX_CHARS - FOOTER.length - CUT_MARK.length - 2)}\n${CUT_MARK}\n${FOOTER}`
}

/** 截到 n 个字以内，不把 emoji 这类两格的字切成半个（半个字 Telegram 会拒收）。 */
function cutAt(text: string, n: number): string {
  const code = text.charCodeAt(n - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}
