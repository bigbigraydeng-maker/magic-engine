/**
 * 社媒总管 · 周卡上一条片在 YouTube 走到哪一步（纯函数）。
 *
 * 只看 ME 自己的 YouTube 回执（youtube_publish_receipts），一句人话复用 receipt-text.ts，跟周卡页面同一套说法。
 *   - 任何一条回执是「已公开」→ 已公开
 *   - 有私享版：纪录片挂好了 → 等点公开；没挂 → 等定时窗口挂
 *     （挂好之后又点过公开却被拦下的，以那次被拦的原因为准）
 *   - 没有私享版：最新一条在传 → 正在传；被拦或失败 → 被拦下（带原因）；一条都没有 → 还没传
 */

import { longVideoLinkFrom } from '@/lib/youtube-publish/long-video-link'
import { studioEditUrl } from '@/lib/youtube-publish/documentary'
import { receiptText } from '@/lib/youtube-publish/receipt-text'
import type { StewardFilm } from './types'

export interface FilmReceipt {
  stage: string
  status: string
  reason: string | null
  video_id: string | null
  detail: Record<string, unknown> | null
  created_at: string
}

export interface CardFilm {
  work_order_id: string
  title: string
  scheduled_on: string | null
}

/** 库里的时间带微秒和 +00:00，记录里的是 toISOString：按毫秒比，不按字符串比。读不懂的当最早。 */
const ms = (iso: string) => {
  const t = Date.parse(iso)
  return Number.isFinite(t) ? t : 0
}
const newestFirst = (a: FilmReceipt, b: FilmReceipt) => ms(b.created_at) - ms(a.created_at)

function textOf(r: FilmReceipt): string {
  return receiptText({ stage: r.stage, status: r.status, reason: r.reason, detail: r.detail })
}

function at(film: CardFilm, rest: Omit<StewardFilm, 'work_order_id' | 'title' | 'scheduled_on'>): StewardFilm {
  return { work_order_id: film.work_order_id, title: film.title, scheduled_on: film.scheduled_on, ...rest }
}

/** 一次没成的尝试：还在跑 = 正在传；否则 = 被拦下。 */
function attempt(film: CardFilm, r: FilmReceipt): StewardFilm {
  if (r.status === 'pending') {
    const text = r.stage === 'staging' ? '正在私享上传' : '正在改公开'
    return at(film, { state: 'uploading', text, since: r.created_at, studio_href: null })
  }
  return at(film, { state: 'stopped', text: textOf(r), since: r.created_at, studio_href: null })
}

/**
 * 有私享版的片。没挂纪录片：一律算「等定时窗口挂」（挂好之前点公开也发不出去，挂是下一步）。
 * 挂好了：挂好之后又点过公开却被拦下的，以那次的原因为准；否则等点公开。
 */
function withCopy(film: CardFilm, staged: FilmReceipt, sorted: readonly FilmReceipt[]): StewardFilm {
  const link = longVideoLinkFrom(staged.detail?.['long_video_link'])
  const href = staged.video_id ? studioEditUrl(staged.video_id) : null
  if (!link) return at(film, { state: 'needs_link', text: textOf(staged), since: staged.created_at, studio_href: href })
  const lastTry = sorted.find((r) => r.stage === 'public_step' && r.status !== 'dry_run_ok' && ms(r.created_at) > ms(link.recordedAt))
  if (lastTry) return attempt(film, lastTry)
  return at(film, { state: 'ready', text: textOf(staged), since: link.recordedAt, studio_href: href })
}

export function filmFrom(film: CardFilm, receipts: readonly FilmReceipt[]): StewardFilm {
  const sorted = [...receipts].sort(newestFirst)
  const published = sorted.find((r) => r.status === 'published')
  if (published) return at(film, { state: 'public', text: textOf(published), since: published.created_at, studio_href: null })
  const staged = sorted.find((r) => r.stage === 'staging' && r.status === 'staged')
  if (staged) return withCopy(film, staged, sorted)
  const newest = sorted[0]
  if (!newest) return at(film, { state: 'not_uploaded', text: '', since: null, studio_href: null })
  return attempt(film, newest)
}
