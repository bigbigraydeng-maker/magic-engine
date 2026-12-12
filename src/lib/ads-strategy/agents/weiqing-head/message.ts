/**
 * 卫青 · 主脑：拼每天早上推给 PM 的那一条。纯函数。
 *
 * 规矩（设计文档第 2 节）：先进度、后建议；每条建议三段「看到的数 / 据此判断 / 建议」；
 * 读不到的写「没测成」；没有值得做的写「今天不用动」；AI 没排成写明按固定规则列。
 */
import { APP_BASE } from '@/lib/pm-todo/binding-request-items'
import { FRAME_CHANNEL_LABEL, type FrameChannel } from '../../frame/client-frame'
import type { CandidateTarget, CostPerQualified, HeadCandidate, HeadProgress, RankOutcome } from './types'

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

/** 框里每个合格客人的上限：没配写「还没定」，读不到照实写，绝不混成一句。 */
function targetText(p: HeadProgress): string {
  if (!p.frame.ok) return `目标：没测成（${p.frame.reason}）`
  const cap = p.frame.value?.maxCostPerQualified
  if (!p.frame.value || !cap) return '目标：还没定'
  if (!cap.judgedChannels.includes('meta')) return '目标：框里这条上限不拿来判脸书'
  return `目标：${money(cap.amount, p.frame.value.currency)}`
}

/** 跟框里的上限比：贵了多少 / 没超。比不了（没定、币种不同）就说清。 */
function verdictText(p: HeadProgress, c: CostPerQualified): string {
  if (!p.frame.ok || !p.frame.value) return ''
  const frame = p.frame.value
  const cap = frame.maxCostPerQualified
  if (!cap || !cap.judgedChannels.includes('meta')) return ''
  if (frame.currency !== c.currency.toUpperCase()) return `（框写的是 ${frame.currency}，广告账户是 ${c.currency}，不比）`
  if (c.value !== null) return c.value > cap.amount ? `（贵了 ${money(c.value - cap.amount, c.currency)}）` : '（没超）'
  return c.spend > cap.amount ? '（一个合格客人还没换来，花的钱已经超过一个人的上限）' : ''
}

function costNow(c: CostPerQualified): string {
  if (c.value === null && c.spend === 0 && c.qualified === 0) return '这段日子没有收表单的广告在花钱，算不了'
  if (c.value === null) return `算不出——同一段日子收表单的广告花 ${money(c.spend, c.currency)}，合格客人还是 0（观察期的人还没算进来）`
  return `约 ${money(c.value, c.currency)}（只算收表单的广告：同一段日子花 ${money(c.spend, c.currency)} ÷ 它们带来的合格 ${c.qualified} 人；观察期的人还没算进来，这个数偏高）`
}

/** 没算进去的钱和人，各说一句，免得 PM 以为全算了。 */
function leftOut(c: CostPerQualified): string {
  const parts: string[] = []
  if (c.otherSpend > 0) parts.push(`开聊、攒播放量、官网点击这些广告同一段花了 ${money(c.otherSpend, c.currency)}，带来的人对不上组，没算进去`)
  if (c.unknownSpend > 0) parts.push(`另有 ${money(c.unknownSpend, c.currency)} 花在认不出种类的组上，也没算`)
  if (c.skippedQualified > 0) parts.push(`另有 ${c.skippedQualified} 个合格客人来自不收表单的组，没算进来`)
  return parts.length > 0 ? `\n  （${parts.join('；')}）` : ''
}

function costLine(p: HeadProgress): string {
  const c = p.costPerQualified
  if (!c.ok) return `· 每个合格客人花了：没测成（${c.reason}）；${targetText(p)}`
  return `· 每个合格客人花了：${costNow(c.value)}；${targetText(p)}${verdictText(p, c.value)}${leftOut(c.value)}`
}

/** 每个粉多少钱：一般是几块钱，取整会把 6.3 写成 6，所以保留一位小数。 */
function perLike(amount: number, currency: string): string {
  const code = currency.trim().toUpperCase()
  const prefix = CURRENCY_PREFIX[code]
  const n = amount.toFixed(1)
  if (prefix) return `${prefix}${n}`
  return code ? `${code} ${n}` : n
}

/** 涨粉组那一行：按涨了几个粉判，不按留资判。没有涨粉组花过钱就不写。 */
function pageLikesLine(p: HeadProgress): string[] {
  const pl = p.pageLikes
  if (!pl) return []
  if (!pl.ok) return [`· 涨粉广告：没测成（${pl.reason}）`]
  const v = pl.value
  const head = `· 涨粉广告（${mmdd(v.windowStart)}~${mmdd(v.windowEnd)}，按涨了几个粉判，不按留资判）`
  const each = v.costPerLike === null ? '，花了钱一个粉都没涨' : `，每个约 ${perLike(v.costPerLike, v.currency)}`
  return [`${head}：花了 ${money(v.spend, v.currency)}，主页新增粉丝 ${v.likes} 个${each}`]
}

const channelNames = (cs: readonly FrameChannel[]) => cs.map(ch => FRAME_CHANNEL_LABEL[ch]).join('、')

/**
 * 本月框里那几样合计花了多少、还剩多少。框没定每月上限就不写这一行。
 * 有一样没读到就只报读到的，并且不写「还剩多少」——只算一部分的剩余会让人以为还能加钱。
 */
function monthLine(p: HeadProgress): string[] {
  if (p.month === null) return []
  if (!p.month.ok) return [`· 本月花钱：没测成（${p.month.reason}）`]
  const m = p.month.value
  const head = `· 本月花钱（${channelNames([...m.readable.map(r => r.channel), ...m.unreadable])} 合计每月最多 ${money(m.cap, m.currency)}，截至 ${mmdd(m.through)}，本月过去 ${m.pctTime}%）`
  const parts = m.readable.map(r => `${FRAME_CHANNEL_LABEL[r.channel]} ${money(r.spent, m.currency)}`)
  if (m.otherGoogle > 0) parts.push(`谷歌其他类型 ${money(m.otherGoogle, m.currency)}`)
  const detail = parts.length > 1 ? `（${parts.join('、')}）` : ''
  if (m.remaining === null) {
    const got = m.readable.length > 0 ? `读到的已花 ${money(m.spentReadable, m.currency)}${detail}` : '一样都没读到'
    return [`${head}：${got}；${channelNames(m.unreadable)} 没读到（${m.unreadableReason ?? '原因不明'}），没算进去，算不出还剩多少`]
  }
  const left = m.remaining >= 0 ? `还剩 ${money(m.remaining, m.currency)}` : `已超上限 ${money(-m.remaining, m.currency)}`
  return [`${head}：已花 ${money(m.spentReadable, m.currency)}${detail}，${left}`]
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
    ...monthLine(p),
    ...qualifiedLines(p),
    ...pageLikesLine(p),
    ...(p.patrolNote && !input.patrolUnusable ? [`（${p.patrolNote}）`] : []),
    ...picksSection(input.candidates, input.rank, p.patrolNote, input.patrolUnusable),
  ].join('\n')
  // 太长只截中间，末尾「只提议，没动任何广告」那一行永远留着
  if (body.length + FOOTER.length + 1 <= MAX_CHARS) return `${body}\n${FOOTER}`
  return `${cutAt(body, MAX_CHARS - FOOTER.length - CUT_MARK.length - 2)}\n${CUT_MARK}\n${FOOTER}`
}

/**
 * 把「AI 在框里动手」那一段接到已经拼好的早报后面，换掉最后一行。
 * 太长先截前面的正文：动手那段和最后一行（怎么撤）永远留着。
 */
export function withActSection(message: string, lines: readonly string[], footer: string): string {
  if (lines.length === 0 && footer === FOOTER) return message
  const noFooter = message.endsWith(`\n${FOOTER}`) ? message.slice(0, -(FOOTER.length + 1)) : message
  // 正文早就截过一次的，先把那行「截断了」拿掉再截，免得出现两行
  const wasCut = noFooter.endsWith(`\n${CUT_MARK}`)
  const body = wasCut ? noFooter.slice(0, -(CUT_MARK.length + 1)) : noFooter
  const tail = [...lines, footer].join('\n')
  if (!wasCut && body.length + tail.length + 1 <= MAX_CHARS) return `${body}\n${tail}`
  const room = Math.min(body.length, MAX_CHARS - tail.length - CUT_MARK.length - 2)
  return `${cutAt(body, room)}\n${CUT_MARK}\n${tail}`
}

/** 截到 n 个字以内，不把 emoji 这类两格的字切成半个（半个字 Telegram 会拒收）。 */
function cutAt(text: string, n: number): string {
  const code = text.charCodeAt(n - 1)
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? n - 1 : n)
}
