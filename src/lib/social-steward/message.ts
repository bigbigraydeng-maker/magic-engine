/**
 * 社媒总管 · 每天早上推给 PM 的那一条消息（纯函数）。社媒这条线每天只推这一条。
 *
 * 只写必须 PM 本人做的事，没有就一句「今天不用你动手」（PM 2026-12-14：「这个问题持续没有修复好」——
 * 之前每天把 AI 该审的片、几周后的图文、设计上就不发的 YouTube 都算在他头上）。算他的只有四种：
 *   1. 审片：只有客户没开 AI 审片时
 *   2. 点周卡：到了批卡日（周卡授权只认人点）
 *   3. 重新连授权：平台真的断了（要能管账号的人登录）
 *   4. 开着电脑和 Chrome：本机定时窗口两次都没挂上纪录片
 * 其余要有人管的（agentItems）归 AI 窗口，写进运行记录，不进消息。
 *
 * 照 PM 的说话规矩写：中文、先结论、不用黑话、每一件带直达链接。读不到的一块照实说，不说成「不用你动手」。
 * 客户名从库里读，代码里不写任何客户的事实。
 */

import { WEEKDAY_ZH, nzCalendar, nzDateKey } from '@/lib/social/week-pack/cadence'
import { imagePostsHref, reviewHref, socialConnectionsHref, weekCardHref } from './links'
import type { StewardAgentItem, StewardClientFacts, StewardFilm, StewardWeekCard, StewardYouTube } from './types'

/** Telegram 一条最多 4096 字，留点余量。 */
export const STEWARD_MESSAGE_MAX = 3900
/** 私享版传好超过这么久还没挂纪录片：本机定时窗口一天两次，两次都没挂上 = 多半电脑没开或 Chrome 没连。 */
export const STALE_LINK_HOURS = 14

interface Todo {
  text: string
  href: string | null
}

const mmdd = (isoDate: string) => isoDate.slice(5, 10)
const weekday = (isoDate: string) => WEEKDAY_ZH[nzCalendar(new Date(`${isoDate}T12:00:00+12:00`)).weekday] ?? ''
const weekSpan = (c: { week_start: string; week_end: string }) => `下一周（${mmdd(c.week_start)}～${mmdd(c.week_end)}）`
const reviewCount = (r: { pending: number; capped: boolean }) => (r.capped ? `${r.pending} 条以上` : `${r.pending} 条`)

function staleLinks(y: StewardYouTube | 'unread', now: Date): StewardFilm[] {
  if (y === 'unread' || y.state !== 'on') return []
  const cutoff = now.getTime() - STALE_LINK_HOURS * 3_600_000
  return y.films.filter((f) => f.state === 'needs_link' && f.since !== null && Date.parse(f.since) < cutoff)
}

/** 周卡今天该不该点（今天就是批卡日，或批卡日已过、那一周还没开始）。 */
function cardDue(card: StewardWeekCard, today: string): card is Exclude<StewardWeekCard, { state: 'off' }> {
  return card.state === 'open' && today >= card.approve_on && today < card.week_start
}

/** 必须 PM 本人做的事。 */
function pmTodos(f: StewardClientFacts, now: Date, tag: string): Todo[] {
  const today = nzDateKey(now.toISOString())
  const todos: Todo[] = []
  if (f.review !== 'unread' && f.review.by === 'pm' && f.review.pending > 0) {
    todos.push({ text: `审片${tag}：${reviewCount(f.review)}等你审`, href: f.review.href })
  }
  const card = f.week_card
  if (card !== 'unread' && cardDue(card, today)) {
    const when = today === card.approve_on ? '今天该点了' : `${weekday(card.approve_on)} ${mmdd(card.approve_on)} 就该点了，还没点`
    const follows = f.youtube !== 'unread' && f.youtube.state === 'on' && f.youtube.card_mode === 'scheduled'
    todos.push({ text: `点周卡${tag}：${weekSpan(card)}的周卡${when}${follows ? '；不点，那一周的片 YouTube 不会跟着发' : ''}`, href: card.href })
  }
  for (const p of f.platform_asks.filter((a) => a.ask === 'pm_reconnect')) {
    todos.push({
      text: `重新连一次 ${p.label}${tag}：授权断了或权限不全，要用能管理这个账号的人登录，AI 代替不了`,
      href: socialConnectionsHref(f.client_id),
    })
  }
  const stale = staleLinks(f.youtube, now)
  if (stale.length > 0) {
    todos.push({
      text: `开着电脑和 Chrome${tag}：${stale.length} 条片私享版传好超过 ${STALE_LINK_HOURS} 小时还没挂上纪录片，多半是电脑没开或 Chrome 没连；开着，下一次本机定时窗口会去挂`,
      href: null,
    })
  }
  return todos
}

/** 可能藏着 PM 的事、今天却没读到的那几块。 */
function unreadBlocks(f: StewardClientFacts, tag: string): Todo[] {
  const out: Todo[] = []
  if (f.review === 'unread') out.push({ text: `有没有片要你审${tag}`, href: reviewHref(f.client_id) })
  if (f.week_card === 'unread') out.push({ text: `周卡该不该点${tag}`, href: weekCardHref(f.client_id) })
  if (f.youtube === 'unread') out.push({ text: `纪录片挂没挂好${tag}`, href: null })
  return out
}

function youtubeAgentItems(y: StewardYouTube | 'unread'): Array<Pick<StewardAgentItem, 'what' | 'how' | 'due'>> {
  if (y === 'unread' || y.state !== 'on') return []
  const items = y.films
    .filter((film) => film.state === 'stopped')
    .map((film) => ({ what: `下周的片「${film.title.trim()}」YouTube 被拦下：${film.text}`, how: '片名对不上纪录片是设计上不发，不用处理；别的原因要查', due: film.scheduled_on }))
  if (y.hour_runs === 'unread') return [...items, { what: '没读到昨天到点的片 YouTube 跟没跟上', how: '查 youtube_publish_receipts', due: null }]
  const missed = y.hour_runs
    .filter((run) => !run.followed)
    .map((run) => ({ what: `昨天到点的片「${run.title?.trim() ?? run.work_order_id}」YouTube 没跟上：${run.text}`, how: '按原因处理；没走周卡同意的片不跟是设计', due: null }))
  return [...items, ...missed]
}

function imageAgentItems(images: StewardClientFacts['image_posts']): Array<Pick<StewardAgentItem, 'what' | 'how' | 'due'>> {
  if (images === undefined) return []
  if (images === 'unread') return [{ what: '没读到图文自动发布最近一轮的检查结果', how: '查每小时那一轮（daily-plan-auto-publish）有没有跑完', due: null }]
  if (images.state === 'off') return []
  const practice = images.practice ? [{ what: '图文常设授权开着，但真发总开关没开，到点只演练、不会发', how: '查服务器上的真发总开关', due: null }] : []
  return [...practice, ...images.issues.map((i) => ({ what: `图文${i.dates.length > 0 ? ` ${i.dates.map(mmdd).join('、')}` : ''}：${i.what}`, how: i.how, due: i.dates[0] ?? null }))]
}

/** 一个客户里归 AI 窗口办的事：写进运行记录，不进给 PM 的消息。 */
function clientAgentItems(f: StewardClientFacts): StewardAgentItem[] {
  const base = { client_id: f.client_id, client_name: f.client_name }
  const items: StewardAgentItem[] = []
  if (f.review !== 'unread' && f.review.by === 'agent' && f.review.pending > 0) {
    items.push({ ...base, kind: 'film_review', what: `${reviewCount(f.review)}片等 AI 审`, how: '有发布日子的先审；作废的、被替换的撤下来', href: f.review.href, due: null })
  }
  for (const i of imageAgentItems(f.image_posts)) items.push({ ...base, kind: 'image_post', href: imagePostsHref(f.client_id), ...i })
  for (const p of f.platform_asks.filter((a) => a.ask === 'agent_check')) {
    items.push({ ...base, kind: 'platform_check', what: `${p.label}：${p.word}`, how: '查这之后有没有真发出去、真收到过；查实断了再请 PM 重新连', href: socialConnectionsHref(f.client_id), due: null })
  }
  if (f.broken_station) items.push({ ...base, kind: 'station_broken', what: `社媒线自测断在${f.broken_station}`, how: '看同一条运行记录里这一站的凭据', href: null, due: null })
  for (const i of youtubeAgentItems(f.youtube)) items.push({ ...base, kind: 'youtube', href: null, ...i })
  for (const u of unreadBlocks(f, '')) items.push({ ...base, kind: 'unread', what: `没读到：${u.text}`, how: '查读库报错', href: u.href, due: null })
  return items
}

export function buildAgentItems(facts: readonly StewardClientFacts[]): StewardAgentItem[] {
  return facts.flatMap(clientAgentItems)
}

function headline(todoCount: number, unreadCount: number, now: Date): string {
  const today = nzCalendar(now)
  const date = `${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')} ${WEEKDAY_ZH[today.weekday] ?? ''}`
  if (todoCount > 0) return `社媒总管｜${date}：今天要你做 ${todoCount} 件事`
  return unreadCount > 0 ? `社媒总管｜${date}：读到的部分没有要你动手的，有 ${unreadCount} 项今天没读到` : `社媒总管｜${date}：今天不用你动手`
}

const withLink = (t: Todo) => `${t.text}${t.href ? ` → ${t.href}` : ''}`

/** 没有客户开着每周社媒循环时，就推自测那一行。 */
export function buildStewardMessage(facts: readonly StewardClientFacts[], now: Date, emptyLine: string): string {
  if (facts.length === 0) return emptyLine
  const tagOf = (f: StewardClientFacts) => (facts.length > 1 ? `（${f.client_name}）` : '')
  const todos = facts.flatMap((f) => pmTodos(f, now, tagOf(f)))
  const unread = facts.flatMap((f) => unreadBlocks(f, tagOf(f)))
  const lines = [headline(todos.length, unread.length, now), ...todos.map((t, i) => `${i + 1}. ${withLink(t)}`)]
  if (unread.length > 0) lines.push('', '今天没读到（不代表没有）：', ...unread.map((t) => `· ${withLink(t)}`))
  return capMessage(lines.join('\n'))
}

export function capMessage(text: string): string {
  if (text.length <= STEWARD_MESSAGE_MAX) return text
  const tail = '\n…（太长，后面省略；全文在运行记录里）'
  return text.slice(0, STEWARD_MESSAGE_MAX - tail.length) + tail
}
