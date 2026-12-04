/**
 * CRM「到期日历」的纯函数：把台账验收日、客人约好的回电，整理成「某一天有什么」。
 * 取数（读台账文件、查触点）在 API 路由里做，这里只管归类与算日期，方便单测钉住。
 */
import type { LedgerEntry } from '@/lib/ledger/types'
import { callbackBeforeStatedHoliday } from './note-callback-grounding'

export const DUE_CALENDAR_TIMEZONE = 'Pacific/Auckland'

export type DueItemKind = 'callback' | 'verify'

export interface DueItem {
  /** YYYY-MM-DD（新西兰日期） */
  date: string
  kind: DueItemKind
  title: string
  /** 回电：HH:mm（新西兰时间）；验收：null */
  time: string | null
  /** 回电：客人 id；验收：台账卡 id */
  refId: string
  /** 回电：电话（没有则 null） */
  phone: string | null
  /** 验收：卡片当前状态 */
  status: string | null
  /** 回电：这位客人的跟进人邮箱（没人跟进为 null）；验收：null。日历页「只看我的」按它过滤 */
  assignee: string | null
  /**
   * 回电：客人说过不要电话（只关电话，邮件照常）—— 这一条显示成「邮件跟进」，不给号码。
   * 验收与普通回电：不带（undefined）。
   */
  emailOnly?: boolean
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

export function isValidMonth(value: string | null | undefined): value is string {
  return typeof value === 'string' && MONTH_PATTERN.test(value)
}

export function currentMonthNz(now: Date = new Date()): string {
  return nzDateOf(now.toISOString()).slice(0, 7)
}

/** ISO 时间 → 新西兰日期 YYYY-MM-DD；无法解析返回空字符串 */
export function nzDateOf(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: DUE_CALENDAR_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d)
}

function nzTimeOf(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: DUE_CALENDAR_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso))
}

/** 台账里还没验完的卡（decided / done）按验收日排进日历；verified / failed 已经有结论，不再提醒 */
export function ledgerDueItems(entries: readonly LedgerEntry[], month: string): DueItem[] {
  return entries
    .filter((e) => e.verifyBy && e.verifyBy.startsWith(month) && (e.status === 'decided' || e.status === 'done'))
    .map((e) => ({
      date: e.verifyBy as string,
      kind: 'verify' as const,
      title: e.title,
      time: null,
      refId: e.id,
      phone: null,
      status: e.status,
      assignee: null,
    }))
}

export interface CallbackTouchRow {
  contact_id: string
  occurred_at: string
  metadata: { callback_at?: unknown } | null
  raw?: string | null
}

export interface CallbackContactRow {
  id: string
  display_name: string | null
  primary_phone: string | null
  do_not_contact: boolean
  /** 客人说过不要电话（判据见 lib/crm/dnc `isDoNotCall`）；路由算好传进来。 */
  do_not_call?: boolean
  assigned_to?: string | null
}

/**
 * 每个客人只取「最近一次」约的回电（后约的盖掉先约的），落在本月才显示；
 * 标了不要再联系的客人不排；只说过不要电话的客人照排，但改成「邮件跟进」、不带号码。
 */
export function callbackItems(
  touches: readonly CallbackTouchRow[],
  contacts: readonly CallbackContactRow[],
  month: string,
): DueItem[] {
  const byContact = new Map(contacts.map((c) => [c.id, c]))
  const latest = new Map<string, CallbackTouchRow>()
  for (const t of touches) {
    if (typeof t.metadata?.callback_at !== 'string') continue
    // 早于原话说的「圣诞后」的时间不认（跟名单同一份判据）
    if (t.raw && callbackBeforeStatedHoliday(t.raw, t.metadata.callback_at, new Date(t.occurred_at), DUE_CALENDAR_TIMEZONE)) continue
    const prev = latest.get(t.contact_id)
    if (!prev || t.occurred_at > prev.occurred_at) latest.set(t.contact_id, t)
  }
  const items: DueItem[] = []
  for (const [contactId, t] of latest) {
    const contact = byContact.get(contactId)
    const iso = t.metadata?.callback_at as string
    const date = nzDateOf(iso)
    if (!contact || contact.do_not_contact || !date.startsWith(month)) continue
    const emailOnly = contact.do_not_call === true
    items.push({
      date,
      kind: 'callback',
      title: contact.display_name?.trim() || contact.primary_phone || '未命名客人',
      time: nzTimeOf(iso),
      refId: contactId,
      phone: emailOnly ? null : contact.primary_phone,
      status: null,
      assignee: contact.assigned_to?.trim().toLowerCase() || null,
      ...(emailOnly ? { emailOnly: true } : {}),
    })
  }
  return items
}

export function sortDueItems(items: readonly DueItem[]): DueItem[] {
  return [...items].sort((a, b) =>
    a.date === b.date ? (a.time ?? '99:99').localeCompare(b.time ?? '99:99') : a.date.localeCompare(b.date),
  )
}
