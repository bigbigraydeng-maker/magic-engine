/**
 * 社媒总管 · 每天早上推给 PM 的那一条消息（纯函数）。社媒这条线每天只推这一条：自测那一行也并在里面。
 *
 * 照 PM 的说话规矩写：中文、先结论（第一行就说今天要不要你动手、几件事）、不用黑话、
 * 要你动手的每一件都带直达链接。读不到的一块照实说「读不到」，不当成没有。
 * 客户名从库里读，代码里不写任何客户的事实。
 */

import { WEEKDAY_ZH, nzCalendar, nzDateKey } from '@/lib/social/week-pack/cadence'
import { reviewHref } from './links'
import type { StewardClientFacts, StewardFilm, StewardFilmState, StewardImagePosts, StewardWeekCard, StewardYouTube } from './types'

/** 图文要人动手的最多列这么多件，再多写「还有 N 件」。 */
export const IMAGE_ISSUE_CAP = 8

/** Telegram 一条最多 4096 字，留点余量。 */
export const STEWARD_MESSAGE_MAX = 3900
/** 私享版传好超过这么久还没挂纪录片：本机定时窗口一天两次，两次都没挂上 = 多半电脑没开或 Chrome 没连。 */
export const STALE_LINK_HOURS = 14
/** 周卡片名本身最长 40 字（reelTitle），这里不再多截，免得看不出是哪一条。 */
const TITLE_MAX = 40

interface Todo {
  text: string
  href: string | null
}

const mmdd = (isoDate: string) => isoDate.slice(5, 10)
const weekday = (isoDate: string) => WEEKDAY_ZH[nzCalendar(new Date(`${isoDate}T12:00:00+12:00`)).weekday] ?? ''
/** The card already cuts titles at 40 with no mark; a title that long was most likely cut, so say so with「…」. */
const quote = (title: string) => {
  const cut = title.length >= TITLE_MAX
  return `「${cut ? `${title.slice(0, TITLE_MAX).trimEnd()}…` : title.trim()}」`
}
const weekSpan = (c: { week_start: string; week_end: string }) => `下一周（${mmdd(c.week_start)}～${mmdd(c.week_end)}）`

function staleLinks(y: StewardYouTube | 'unread', now: Date): StewardFilm[] {
  if (y === 'unread' || y.state !== 'on') return []
  const cutoff = now.getTime() - STALE_LINK_HOURS * 3_600_000
  return y.films.filter((f) => f.state === 'needs_link' && f.since !== null && Date.parse(f.since) < cutoff)
}

/** 周卡今天该不该点（今天就是批卡日，或批卡日已过、那一周还没开始）。 */
function cardDue(card: StewardWeekCard | 'unread', today: string): boolean {
  return card !== 'unread' && card.state === 'open' && today >= card.approve_on && today < card.week_start
}

function clientTodos(f: StewardClientFacts, now: Date, tag: string): Todo[] {
  const today = nzDateKey(now.toISOString())
  const todos: Todo[] = []
  if (f.review !== 'unread' && f.review.pending > 0) {
    todos.push({ text: `审片${tag}：${f.review.capped ? `${f.review.pending} 条以上` : `${f.review.pending} 条`}等你审`, href: f.review.href })
  }
  const card = f.week_card
  if (card !== 'unread' && card.state === 'open' && cardDue(card, today)) {
    const when = today === card.approve_on ? '今天该点了' : `${weekday(card.approve_on)} ${mmdd(card.approve_on)} 就该点了，还没点`
    todos.push({ text: `点周卡${tag}：${weekSpan(card)}的周卡${when}`, href: card.href })
  }
  const images = f.image_posts
  if (images !== undefined && images !== 'unread' && images.state === 'on' && images.issues.length > 0) {
    todos.push({ text: `图文${tag}：${images.issues.length} 件要你处理（系统放不了行或被拦下，到日子不会自动发）`, href: images.href })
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

/** 有片等审时上面「要你做」里已经写了，这里不重复。 */
function reviewLine(f: StewardClientFacts): string | null {
  if (f.review === 'unread') return `审片：今天读不到几条等审，不代表没有 → ${reviewHref(f.client_id)}`
  return f.review.pending > 0 ? null : '审片：没有片等你审'
}

function weekCardLine(card: StewardWeekCard | 'unread', today: string): string | null {
  if (card === 'unread') return '周卡：今天读不到下一张周卡点没点，不代表不用点'
  if (card.state === 'off') return null
  if (card.state === 'agreed') return `周卡：${weekSpan(card)}已点同意`
  if (card.state === 'declined') return `周卡：${weekSpan(card)}选了先不发`
  // 今天该点：上面「要你做」里已经写了，这里不重复。
  if (cardDue(card, today)) return null
  return `周卡：${weekSpan(card)}${weekday(card.approve_on)} ${mmdd(card.approve_on)} 点，今天不用点`
}

const FILM_GROUPS: Array<{ state: StewardFilmState; label: string; scheduledLabel?: string; withReason?: boolean }> = [
  { state: 'stopped', label: '被拦下', withReason: true },
  { state: 'needs_link', label: '已传私享、等本机定时窗口挂纪录片' },
  { state: 'ready', label: '已传私享、纪录片挂好，等点公开', scheduledLabel: '已传私享、纪录片挂好，到点跟着 Facebook 发' },
  { state: 'uploading', label: '正在传' },
  { state: 'not_uploaded', label: '还没传（每天早上自动补传，一次最多 4 条）' },
  { state: 'public', label: '已公开' },
]

// PM 2026-12-07 回「跟」：周卡点同意 = 这几条片的 YouTube 也点了头，到点 Facebook 真发出去后 YouTube 跟着发。
const CARD_MODE_NOTE: Record<string, string> = {
  scheduled: '周卡点同意后：勾上的片到点 Facebook 发出去，YouTube 跟着发；检查没过、纪录片没挂好的照样不发，撤掉的 Facebook 那条 YouTube 也不发',
  off: '⚠️ 周卡现在不管视频：点周卡不会公开视频',
}

/** 昨天到点自动公开的片，YouTube 跟没跟、为什么（没跟上的每条都写原因）。 */
function hourRunLines(runs: Extract<StewardYouTube, { state: 'on' }>['hour_runs']): string[] {
  if (runs === 'unread') return ['YouTube：今天读不到昨天到点的片 YouTube 跟没跟上，不代表没事']
  if (runs.length === 0) return []
  const name = (title: string | null) => (title ? quote(title) : '一条片')
  const lines = [`昨天到点自动公开的 ${runs.length} 条，YouTube：`]
  const followed = runs.filter((r) => r.followed)
  if (followed.length > 0) lines.push(`· 跟着公开了：${followed.length} 条——${followed.map((r) => name(r.title)).join('')}`)
  runs.filter((r) => !r.followed).forEach((r) => lines.push(`· 没跟上：${name(r.title)}——${r.text}`))
  return lines
}

function youtubeLines(y: StewardYouTube | 'unread'): string[] {
  if (y === 'unread') return ['YouTube：今天读不到周卡上的片在 YouTube 走到哪了，不代表没事']
  if (y.state === 'no_channel') return []
  const lines = [...hourRunLines(y.hour_runs), `YouTube（下周排了日子的 ${y.films.length} 条）：`]
  if (!y.connected) lines.push('· YouTube 授权不通（见最后一行自测），私享上传和公开都会停下')
  for (const g of FILM_GROUPS) {
    const films = y.films.filter((f) => f.state === g.state)
    if (films.length === 0) continue
    const label = y.card_mode === 'scheduled' && g.scheduledLabel ? g.scheduledLabel : g.label
    if (g.withReason) films.forEach((f) => lines.push(`· ${label}：${quote(f.title)}——${f.text}`))
    else lines.push(`· ${label}：${films.length} 条——${films.map((f) => quote(f.title)).join('')}`)
  }
  if (y.films.length > 0 && CARD_MODE_NOTE[y.card_mode]) lines.push(CARD_MODE_NOTE[y.card_mode])
  return lines
}

/** 图文常设授权：没开不说；开着就说这一轮有没有要人动手的，只演练也照实说。 */
function imagePostLines(images: StewardImagePosts | 'unread' | undefined): string[] {
  if (images === undefined || (images !== 'unread' && images.state === 'off')) return []
  if (images === 'unread') return ['图文：今天读不到自动发布最近一轮的检查结果，不代表没事']
  const lines: string[] = []
  if (images.practice) lines.push('图文：常设授权开着，但真发总开关没开，到点只演练、不会发')
  if (images.issues.length === 0) {
    if (!images.practice) lines.push('图文：自动发布没有放不了行或被拦下的')
    return lines
  }
  lines.push(`图文（要你处理的 ${images.issues.length} 件）：`)
  for (const issue of images.issues.slice(0, IMAGE_ISSUE_CAP)) {
    const scope = issue.plan_id === '*' ? '整个客户' : issue.dates.length > 0 ? issue.dates.map(mmdd).join('、') : '一份方案'
    lines.push(`· ${scope}：${issue.what}——${issue.how}`)
  }
  if (images.issues.length > IMAGE_ISSUE_CAP) lines.push(`· 还有 ${images.issues.length - IMAGE_ISSUE_CAP} 件，打开图文帖子页看`)
  return lines
}

function clientSection(f: StewardClientFacts, now: Date, many: boolean): string[] {
  const today = nzDateKey(now.toISOString())
  const lines = many ? [`【${f.client_name}】`] : []
  const review = reviewLine(f)
  if (review) lines.push(review)
  const card = weekCardLine(f.week_card, today)
  if (card) lines.push(card)
  lines.push(...youtubeLines(f.youtube))
  lines.push(...imagePostLines(f.image_posts))
  lines.push(`自测：${f.selftest_line}`)
  return lines
}

function headline(todoCount: number, now: Date): string {
  const today = nzCalendar(now)
  const date = `${String(today.month).padStart(2, '0')}-${String(today.day).padStart(2, '0')} ${WEEKDAY_ZH[today.weekday] ?? ''}`
  return todoCount > 0 ? `社媒总管｜${date}：今天要你做 ${todoCount} 件事` : `社媒总管｜${date}：今天不用你动手`
}

/** 没有客户开着每周社媒循环时，就推自测那一行。 */
export function buildStewardMessage(facts: readonly StewardClientFacts[], now: Date, emptyLine: string): string {
  if (facts.length === 0) return emptyLine
  const many = facts.length > 1
  const todos = facts.flatMap((f) => clientTodos(f, now, many ? `（${f.client_name}）` : ''))
  const lines = [headline(todos.length, now)]
  todos.forEach((t, i) => lines.push(`${i + 1}. ${t.text}${t.href ? ` → ${t.href}` : ''}`))
  for (const f of facts) lines.push('', ...clientSection(f, now, many))
  return capMessage(lines.join('\n'))
}

export function capMessage(text: string): string {
  if (text.length <= STEWARD_MESSAGE_MAX) return text
  const tail = '\n…（太长，后面省略；全文在运行记录里）'
  return text.slice(0, STEWARD_MESSAGE_MAX - tail.length) + tail
}
