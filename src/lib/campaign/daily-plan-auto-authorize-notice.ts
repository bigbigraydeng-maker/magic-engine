/**
 * Image posts on a client's standing authorisation: what a person has to act on (pure).
 *
 * Read from the hourly run's log (`cron_run_logs.summary` of `daily-plan-auto-publish`). Nothing is pushed from the
 * hourly run: the social line sends one message a day (the 07:25 steward message, social-steward/), and this feeds
 * its image-post block. Only what needs a person is listed: plans the system could not grant, and dates to come that
 * were stopped. Routine states (granted, already sent, revoked by a person) and skips the next run clears by itself
 * are left out.
 */

/** The hourly run's job name in `cron_run_logs` (the Inngest function logs under it). */
export const AUTO_PUBLISH_RUN_JOB = 'daily-plan-auto-publish'

/** Skips that sort themselves out within the hour (someone changed the plan or the grant meanwhile). */
const TRANSIENT = [
  'GRANT_CHANGED_MEANWHILE', 'REVOKED_MEANWHILE', 'REVOKED_DURING_ARMING',
  'PLAN_REVISION_MISMATCH', 'REVIEW_REVISION_MISMATCH', 'PUBLISH_QUEUE_CONFLICT',
]

interface Words { what: string; how: string }

const GRANT_WORDS: Record<string, Words> = {
  QUEUE_RECEIPT_STALE: {
    what: '审核后来改过，原来那份「发布准备」是人点的，系统不会盖掉人的记录',
    how: '打开图文帖子页，重新点一次「发布准备」，下个整点系统会自己放行',
  },
  QUEUE_RECEIPT_INVALID: { what: '这份方案的「发布准备」记录读不出来', how: '打开图文帖子页重新点一次「发布准备」；还不行就找开发' },
  POSTS_NOT_READY_FOR_PUBLISH_QUEUE: { what: '还有帖子没审完，或者审了要改', how: '在图文帖子页把没过的帖子审完，下个整点系统会自己放行' },
  PLAN_NOT_REVIEWED: { what: '这份方案还没开始审', how: '在图文帖子页把帖子审完，下个整点系统会自己放行' },
  PLAN_UNREADABLE: { what: '这份方案的记录读不全（发布记录写坏了或缺推广编号）', how: '找开发看一下这份方案；在那之前它不会自动发' },
}

const STOP_WORDS: Record<string, Words> = {
  POST_TIME_TOO_CLOSE: {
    what: '离这个客户另一条图文太近（不到客户设置的间隔，默认 3 小时），这一天不发，也不会自动挪时间',
    how: '把这一条的发布时间改开，下个整点会再试',
  },
  PUBLISH_TIME_INVALID: { what: '发布时间写法不对，或是夏令时那天不存在的钟点', how: '改成正确的时间（24 小时制，新西兰时间），下个整点会再试' },
  ASSET_BLOCKED: { what: '用了客户黑名单里的图（或用它做的海报）', how: '换图后重新审' },
  BLOCKED_ASSET_LIST_UNREADABLE: { what: '客户设置里的素材黑名单写法不对，读懂之前图文一律不发', how: '找开发把黑名单改成完整素材编号的列表' },
  PUBLISHED_POSTS_UNREADABLE: { what: '有一份方案的发布记录读不懂，看不出别的图文排在几点', how: '找开发查那份发布记录' },
  MISSED_WINDOW: { what: '到点时没发出去，过了时间系统不补发', how: '要补就在图文帖子页手动发' },
  RECEIPT_FAILED_UNKNOWN: { what: '发没发出去不确定，系统不会重发', how: '去 Facebook 主页看这一天有没有这条；没有就在图文帖子页手动发' },
}

const FALLBACK_HOW = '系统每个整点会自己再试；明天早上还在，就找开发看一下'

/** One thing a person has to act on: a plan (or the whole client), its dates, what happened and what to do. */
export interface ImagePostIssue {
  /** '*' = the whole client */
  plan_id: string
  dates: string[]
  what: string
  how: string
}

export interface ImagePostIssues {
  /** The client's dates were only rehearsed this run (the global real-publish switch is off). */
  practice: boolean
  issues: ImagePostIssue[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)
const codeOf = (reason: string | undefined): string => (reason ?? '').split(':')[0].trim()
const errorWords = (reason: string | undefined): Words => ({ what: `系统出错了：${(reason ?? '未知').slice(0, 120)}`, how: FALLBACK_HOW })

function rowsFor(list: unknown, clientId: string): Record<string, unknown>[] {
  return Array.isArray(list) ? list.filter((row): row is Record<string, unknown> => isRecord(row) && row.client_id === clientId) : []
}

function grantIssue(row: Record<string, unknown>): ImagePostIssue | null {
  const result = str(row.result)
  const reason = str(row.reason)
  if (result !== 'error' && (result !== 'skipped' || reason === undefined || TRANSIENT.some(code => reason.startsWith(code)))) return null
  const words = (result === 'skipped' ? GRANT_WORDS[codeOf(reason)] : undefined) ?? errorWords(reason)
  const dates = Array.isArray(row.dates) ? row.dates.filter((date): date is string => typeof date === 'string') : []
  return { plan_id: str(row.plan_id) ?? '*', dates, ...words }
}

function stopWords(result: string, reason: string | undefined): Words {
  const code = result === 'missed_window' ? 'MISSED_WINDOW' : result === 'unknown_outcome' ? 'RECEIPT_FAILED_UNKNOWN' : codeOf(reason)
  const known = STOP_WORDS[code]
  if (known) return known
  if (result === 'error') return errorWords(reason)
  return { what: `被发布前的检查拦下（${code || '原因未写'}）`, how: '打开图文帖子页看这一天的原因' }
}

const STOPPED = ['blocked', 'error', 'missed_window', 'unknown_outcome']

/** Stopped dates from today on, one issue per plan and reason. */
function sweepIssues(rows: Record<string, unknown>[], today: string): ImagePostIssue[] {
  const groups = new Map<string, ImagePostIssue>()
  for (const row of rows) {
    const result = str(row.result) ?? ''
    const date = str(row.date)
    if (!STOPPED.includes(result) || date === undefined) continue
    if (date !== '*' && date < today) continue
    const reason = str(row.reason)
    const planId = str(row.plan_id) ?? '*'
    const key = `${planId}|${result}|${codeOf(reason)}`
    const group = groups.get(key) ?? { plan_id: planId, dates: [], ...stopWords(result, reason) }
    if (date !== '*' && !group.dates.includes(date)) group.dates.push(date)
    groups.set(key, group)
  }
  return [...groups.values()]
}

/**
 * What one client's image posts need from a person, from one hourly run's log summary (the `summary` column).
 * `today` is the NZ date (YYYY-MM-DD); stopped dates before it are history, not to-dos.
 */
export function imagePostIssues(runSummary: unknown, clientId: string, today: string): ImagePostIssues {
  const summary = isRecord(runSummary) ? runSummary : {}
  const authorize = isRecord(summary.auto_authorize) ? summary.auto_authorize : {}
  const sweep = rowsFor(summary.records, clientId)
  const grants = rowsFor(authorize.records, clientId)
    .map(grantIssue)
    .filter((issue): issue is ImagePostIssue => issue !== null)
  return {
    practice: sweep.some(row => row.mode === 'practice'),
    issues: [...grants, ...sweepIssues(sweep, today)],
  }
}
