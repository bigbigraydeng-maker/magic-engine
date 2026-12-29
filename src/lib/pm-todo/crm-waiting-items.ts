/**
 * 客人在等我们、满 48 小时还没人回 → 今日待办「要转给客户那边的」。
 *
 * ## 为什么要有这条
 * PM 2026-12-24 定的换手规则：客人在等回复的归员工，满 48 小时没回要上报。规则上线后只差「怎么报」。
 * 已有的 `email_reply_due` 只看邮件、按「有没有回过」算；这条读的是每天换手判断的结果，私信、电话、网站表单都在内，
 * 而且 AI 看过整份记录，客人只说「谢谢」的不算在等。两条并存：旅行社同行的来信在这里会被判成「不是客人」，靠那一条兜住。
 *
 * ## 纪律
 * 一行写操作都没有，不发信、不调 AI；只读 `crm-ai-handback` 最近一次的回执。
 * 回执出来以后员工又联系过的，当天就去掉，不等第二天重判。
 * 客户自己打开才有：`leads_config.ai_handback.report_waiting = true`，没写 = 没有这条。
 * 读不到 ≠ 没人在等：回执太旧、那一轮没跑成，都留一条 `crm_guest_waiting_check_failed`（开发的活）。
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { readHandbackSettings, reportsWaiting } from '@/lib/crm/ai-takeover/handback-config'
import { HANDBACK_JOB, type HandbackReceipt, type JudgedGuest } from '@/lib/crm/ai-takeover/handback-run'
import { isAutomatedTouch } from '@/lib/crm/automated-touch'
import { contactCardTitle } from '@/lib/crm/display-name'
import { fetchAll } from '@/lib/supabase-paginate'
import { APP_BASE } from './binding-request-items'
import type { ManualItem } from './manual-item-types'

export type CrmWaitingItemKind =
  /** 有客人等了超过 48 小时 —— 一个客户合成一条 */
  | 'crm_guest_waiting'
  /** 这一栏今天没算出来 —— 我们这边要查（开发的活） */
  | 'crm_guest_waiting_check_failed'

/** 点名几位：一眼看得完；总数照报。 */
export const NAMED = 5
/** 原因只留一句的开头。 */
const REASON_CHARS = 60
/** 换手判断每天跑一次；超过这么久的回执不能当成今天的。 */
export const RECEIPT_MAX_AGE_HOURS = 30
const HOUR_MS = 3_600_000
const CHUNK = 100

export interface WaitingGuest { name: string; hours: number; reason: string }

export interface CrmWaiting {
  waitingHours: number
  /** 客人自己写过或打过来的，最近的排前面 */
  spoke: WaitingGuest[]
  /** 没留下客人自己的话：电话里问的，或只填了广告表单 */
  phoneOrForm: number
  /** 我们答应过、还没做的 */
  weOwe: number
  /** 当天还没判断到的客人 */
  notJudged: number
}

type Picked = Pick<CrmWaiting, 'phoneOrForm' | 'weOwe'> & { spoke: Array<{ contactId: string; hours: number; reason: string }> }

/** 从一轮判断里挑出满时限的；`answered` = 回执之后员工联系过的。 */
export function pickWaiting(judged: readonly JudgedGuest[], answered: ReadonlySet<string>, now: Date, waitingHours: number): Picked {
  const hoursSince = (iso: string) => Math.floor((now.getTime() - Date.parse(iso)) / HOUR_MS)
  const due = judged.filter((j) => (j.outcome === 'waiting' || j.outcome === 'we_owe') && !answered.has(j.contact_id)
    && hoursSince(j.guest_last_at ?? j.last_activity_at) >= waitingHours)
  const waiting = due.filter((j) => j.outcome === 'waiting')
  return {
    spoke: waiting
      .flatMap((j) => (j.guest_last_at === null ? [] : [{ contactId: j.contact_id, hours: hoursSince(j.guest_last_at), reason: j.reason }]))
      .sort((a, b) => a.hours - b.hours),
    phoneOrForm: waiting.filter((j) => j.guest_last_at === null).length,
    weOwe: due.length - waiting.length,
  }
}

function allContactsHref(clientId: string): string {
  return `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/crm/all`
}

function shortReason(reason: string): string {
  const one = reason.trim().replace(/[。.]+$/, '')
  return one.length > REASON_CHARS ? `${one.slice(0, REASON_CHARS)}…` : one
}

export function buildCrmWaitingItems(clientId: string, clientName: string, w: CrmWaiting): ManualItem[] {
  if (w.spoke.length + w.phoneOrForm + w.weOwe === 0) return []
  const named = w.spoke.slice(0, NAMED).map((g) => `${g.name}（${Math.floor(g.hours / 24)} 天：${shortReason(g.reason)}）`)
  const parts = [
    ...(w.spoke.length > 0 ? [`${w.spoke.length} 位客人自己来问过，满 ${w.waitingHours} 小时还没人回。最近的 ${named.length} 位：${named.join('；')}`] : []),
    ...(w.phoneOrForm > 0 ? [`${w.phoneOrForm} 位是电话里问的或只填了表单，也在等`] : []),
    ...(w.weOwe > 0 ? [`${w.weOwe} 位是我们答应过、还没做的`] : []),
    ...(w.notJudged > 0 ? [`还有 ${w.notJudged} 位今天没来得及判断，不在这些数里`] : []),
  ]
  return [{
    kind: 'crm_guest_waiting',
    client_id: clientId,
    client_name: clientName,
    what: `${clientName}：${parts.join('。')}`,
    how:
      '请转给客户的销售：点链接打开全部客人，搜名字，先回最近的几位（刚来问的最容易接上）。' +
      '回了信或打通了电话，第二天就不再出现；用私人邮箱或短信回的，在客人记录里写一句「已回复」。',
    href: allContactsHref(clientId),
  }]
}

/** 取数依赖，测试里注入假的，生产走默认实现。 */
export interface CrmWaitingDeps {
  /** null = 这个客户没打开这条。读不到就抛。 */
  load: (supabase: SupabaseClient, clientId: string, now: Date) => Promise<CrmWaiting | null>
}

/** 回执之后才进系统的员工联系：回信、电话、手记都算；机器发的不算。 */
async function answeredSince(supabase: SupabaseClient, clientId: string, ids: readonly string[], sinceIso: string): Promise<Set<string>> {
  const out = new Set<string>()
  for (let i = 0; i < ids.length; i += CHUNK) {
    const rows = await fetchAll<{ contact_id: string; source: string | null; metadata: Record<string, unknown> | null }>((from, to) =>
      supabase.from('contact_touchpoints').select('contact_id, source, metadata').eq('client_id', clientId)
        .in('contact_id', ids.slice(i, i + CHUNK)).neq('direction', 'inbound').gt('created_at', sinceIso)
        .order('id', { ascending: true }).range(from, to))
    for (const r of rows) if (!isAutomatedTouch(r.source, r.metadata)) out.add(r.contact_id)
  }
  return out
}

async function namesOf(supabase: SupabaseClient, clientId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const { data, error } = await supabase.from('contacts').select('id, display_name').eq('client_id', clientId).in('id', [...ids])
  if (error) throw new Error(error.message)
  return new Map((data ?? []).map((c: { id: string; display_name: string | null }) => [c.id, contactCardTitle(c.display_name)]))
}

export const defaultCrmWaitingDeps: CrmWaitingDeps = {
  async load(supabase, clientId, now) {
    const client = await supabase.from('clients').select('leads_config').eq('id', clientId).maybeSingle()
    if (client.error) throw new Error(client.error.message)
    const config = (client.data as { leads_config?: unknown } | null)?.leads_config
    const settings = readHandbackSettings(config)
    if (settings === null || !reportsWaiting(config)) return null

    const run = await supabase.from('cron_run_logs').select('summary').eq('job_name', HANDBACK_JOB)
      .gte('started_at', new Date(now.getTime() - RECEIPT_MAX_AGE_HOURS * HOUR_MS).toISOString())
      .order('started_at', { ascending: false }).limit(1)
    if (run.error) throw new Error(run.error.message)
    const receipt = ((run.data ?? [])[0] as { summary?: Partial<HandbackReceipt> | null } | undefined)?.summary
    const mine = receipt?.clients?.find((c) => c.client_id === clientId)
    if (receipt?.checked_at === undefined || mine === undefined) throw new Error('今天的换手判断没有跑完')
    if (mine.error !== null) throw new Error(mine.error)

    const ids = mine.judged.filter((j) => j.outcome === 'waiting' || j.outcome === 'we_owe').map((j) => j.contact_id)
    const picked = pickWaiting(mine.judged, await answeredSince(supabase, clientId, ids, receipt.checked_at), now, settings.waitingHours)
    const names = await namesOf(supabase, clientId, picked.spoke.slice(0, NAMED).map((g) => g.contactId))
    return {
      ...picked,
      waitingHours: settings.waitingHours,
      notJudged: mine.ai.not_judged,
      spoke: picked.spoke.map((g) => ({ name: names.get(g.contactId) ?? contactCardTitle(null), hours: g.hours, reason: g.reason })),
    }
  },
}

function errorSnippet(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  return msg.length > 120 ? `${msg.slice(0, 120)}…` : msg
}

/** 调用方在 `loadManualItems` 里必须挂 `.catch`。逐个客户串行：一个客户取数失败不影响别的客户。 */
export async function pushCrmWaitingItems(
  supabase: SupabaseClient,
  items: ManualItem[],
  ids: string[],
  now: Date,
  nameOf: (id: string) => string,
  deps: CrmWaitingDeps = defaultCrmWaitingDeps,
): Promise<void> {
  for (const id of ids) {
    const name = nameOf(id)
    try {
      const w = await deps.load(supabase, id, now)
      if (w !== null) items.push(...buildCrmWaitingItems(id, name, w))
    } catch (err) {
      items.push({
        kind: 'crm_guest_waiting_check_failed',
        client_id: id,
        client_name: name,
        what: `${name}「客人等了超过 48 小时」这一栏今天没算出来（${errorSnippet(err)}）。这时候没有这条提醒，不等于没有人在等`,
        how: '开发窗口查 cron_run_logs 里 crm-ai-handback 最近一次的回执（没跑、没跑完，还是邮箱没同步）；修好前请员工自己翻一遍收件箱。',
        href: allContactsHref(id),
      })
    }
  }
}
