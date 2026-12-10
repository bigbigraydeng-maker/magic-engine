/**
 * What a person hears about the clients' standing authorisation for image posts (pure: the hourly function sends it).
 *
 * Two messages. Neither needs a store to avoid repeats:
 * - granted: sent in the run that grants. A grant is written once per plan and review, so it is news exactly once.
 * - stuck digest: sent once a day, in the run of the NZ morning hour. It lists every plan with dates to come that the
 *   system could not grant. A plan stuck for a week shows up once a day, never once an hour.
 * Routine states (already granted, revoked by a person, nothing left to send) never reach these messages: the
 * orchestrator only counts them. Skips the next hourly run resolves by itself are left out as well.
 */
import type { AutoAuthorizePlanRecord, AutoAuthorizeSummary } from './daily-plan-auto-authorize'

/** The NZ hour whose run sends the daily stuck digest (the function runs at minute 20 of every hour). */
export const STUCK_DIGEST_HOUR_NZ = 9

export interface NoticeWords {
  clientName(clientId: string): string
  /** The page with the client's image posts, the publish panel and its stop button. */
  postsHref(clientId: string): string
  /** The global real-publish switch. Off means a granted date is only rehearsed. */
  live: boolean
}

/** Skips that sort themselves out within the hour (someone changed the plan or the grant meanwhile). */
const TRANSIENT = [
  'GRANT_CHANGED_MEANWHILE', 'REVOKED_MEANWHILE', 'REVOKED_DURING_ARMING',
  'PLAN_REVISION_MISMATCH', 'REVIEW_REVISION_MISMATCH', 'PUBLISH_QUEUE_CONFLICT',
]

const STUCK_WORDS: Record<string, { what: string; how: string }> = {
  QUEUE_RECEIPT_STALE: {
    what: '审核后来改过，原来那份「发布准备」是人点的，系统不会盖掉人的记录',
    how: '打开图文帖子页，重新点一次「发布准备」，下个整点系统会自己放行',
  },
  QUEUE_RECEIPT_INVALID: {
    what: '这份方案的「发布准备」记录读不出来',
    how: '打开图文帖子页重新点一次「发布准备」；还不行就找开发',
  },
  POSTS_NOT_READY_FOR_PUBLISH_QUEUE: {
    what: '还有帖子没审完，或者审了要改',
    how: '在图文帖子页把没过的帖子审完，下个整点系统会自己放行',
  },
  PLAN_NOT_REVIEWED: {
    what: '这份方案还没开始审',
    how: '在图文帖子页把帖子审完，下个整点系统会自己放行',
  },
  PLAN_UNREADABLE: {
    what: '这份方案的记录读不全（发布记录写坏了或缺推广编号）',
    how: '找开发看一下这份方案；在那之前它不会自动发',
  },
}

const FALLBACK = { how: '系统每个整点会自己再试；明天早上还在这张单上，就找开发看一下' }

/** NZ wall-clock hour of `now`. */
function nzHour(now: Date): number {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', hour: '2-digit', hourCycle: 'h23' }).format(now))
}

/** "12-14、12-15" from ISO dates. */
function shortDates(dates: readonly string[] | undefined): string {
  if (!dates || dates.length === 0) return '日期未知'
  return dates.map(date => date.slice(5)).join('、')
}

function byClient(records: readonly AutoAuthorizePlanRecord[]): Map<string, AutoAuthorizePlanRecord[]> {
  const groups = new Map<string, AutoAuthorizePlanRecord[]>()
  for (const rec of records) groups.set(rec.client_id, [...(groups.get(rec.client_id) ?? []), rec])
  return groups
}

/** "12-14 3 条、12-15 1 条": how many granted Posts fall on each date, earliest first. */
function postsPerDate(recs: readonly AutoAuthorizePlanRecord[]): string {
  const counts = new Map<string, number>()
  for (const rec of recs) for (const date of rec.dates ?? []) counts.set(date, (counts.get(date) ?? 0) + 1)
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, n]) => `${date.slice(5)} ${n} 条`).join('、')
}

/** The message for plans the system granted in this run, or null when it granted none. */
export function grantedNotice(summary: AutoAuthorizeSummary, words: NoticeWords): string | null {
  const granted = summary.records.filter(rec => rec.result === 'authorized')
  if (granted.length === 0) return null
  const lines = [`图文自动发布：系统按客户的常设授权放行了 ${granted.length} 份方案，到点自动发（每条按它自己写的时间，没写就是新西兰早上 8 点）。`]
  for (const [clientId, recs] of byClient(granted)) {
    lines.push('', `${words.clientName(clientId)}（${recs.length} 份）：${postsPerDate(recs)}`)
    lines.push(`不想发哪一份：打开 ${words.postsHref(clientId)} 点「停止自动发布」。`)
  }
  if (!words.live) lines.push('', '注意：正式发布总开关现在是关的，到点只演练，不会真发。')
  return lines.join('\n')
}

/** True for a record a person has to act on (or at least know about) before its dates come. */
function isStuck(rec: AutoAuthorizePlanRecord): boolean {
  if (rec.result === 'error') return true
  if (rec.result !== 'skipped' || rec.reason === undefined) return false
  const reason = rec.reason
  return !TRANSIENT.some(code => reason.startsWith(code))
}

function stuckLine(rec: AutoAuthorizePlanRecord): string[] {
  const code = (rec.reason ?? '').split(':')[0].trim()
  const known = STUCK_WORDS[code]
  const scope = rec.plan_id === '*' ? '整个客户' : `方案（${shortDates(rec.dates)}）`
  const what = known?.what ?? `系统出错了：${(rec.reason ?? '未知').slice(0, 120)}`
  return [`· ${scope}：${what}`, `  怎么办：${(known ?? FALLBACK).how}`]
}

/** The daily list of plans the system could not grant; null outside the digest hour or when none are stuck. */
export function stuckDigest(summary: AutoAuthorizeSummary, words: NoticeWords, now: Date): string | null {
  if (nzHour(now) !== STUCK_DIGEST_HOUR_NZ) return null
  const stuck = summary.records.filter(isStuck)
  if (stuck.length === 0) return null
  const lines = [`图文自动发布 · 每日检查：有 ${stuck.length} 份方案系统放不了行，到日子不会自动发。`]
  for (const [clientId, recs] of byClient(stuck)) {
    lines.push('', `${words.clientName(clientId)}（${recs.length} 份）`)
    for (const rec of recs) lines.push(...stuckLine(rec))
    lines.push(`打开：${words.postsHref(clientId)}`)
  }
  return lines.join('\n')
}

const PROBE: NoticeWords = { clientName: () => '', postsHref: () => '', live: true }

/** True when this run has something to say (lets the sender skip reading client names on a quiet hour). */
export function hasNotice(summary: AutoAuthorizeSummary, now: Date): boolean {
  return grantedNotice(summary, PROBE) !== null || stuckDigest(summary, PROBE, now) !== null
}
