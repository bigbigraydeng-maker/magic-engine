/**
 * Pure helpers for the CRM v2 shell (stage 1: internal admins only; stage 2 flips it per client).
 *
 * Generic on purpose: labels are not industry-specific and no client id appears here.
 * The v2 chrome is shown only when `isCrmV2Enabled` says so; everyone else keeps
 * `buildCrmNavItems` (workspace-shell.ts) exactly as before.
 */

import { activeCrmNavKey, type CrmNavGate } from './workspace-shell'

/**
 * Who sees the v2 chrome.
 *  - `internalAdmin`: a Magic Engine global admin (computed on the server, read from the
 *    email-templates probe the shell already makes).
 *  - `clientEnabled`: stage 2 hook, a per-client configuration flag delivered the same way.
 *    Nothing sets it in stage 1, so today only internal admins pass.
 * This is UI visibility only; every API keeps its own access checks.
 */
export function isCrmV2Enabled(input: { internalAdmin: boolean; clientEnabled?: boolean }): boolean {
  return input.internalAdmin === true || input.clientEnabled === true
}

export type CrmV2NavKey = 'today' | 'all' | 'letters' | 'orders' | 'stats' | 'messages' | 'manage'

export type CrmV2NavItem = {
  key: CrmV2NavKey
  label: string
  href: string
  title: string
  /** Same gates as the legacy nav. */
  gate: CrmNavGate
  align: 'left' | 'right'
}

export type CrmSectionKey = 'letters' | 'orders' | 'stats' | 'messages'

export type CrmSectionTab = {
  key: string
  label: string
  href: string
  gate: CrmNavGate
  /** Header text for the page this tab opens. */
  title: string
  description: string
}

/** The tabs inside each top-nav section. Each links an existing route; no page is rebuilt. */
export function buildCrmSectionTabs(clientId: string, section: CrmSectionKey): CrmSectionTab[] {
  const base = `/dashboard/clients/${clientId}`
  switch (section) {
    case 'letters':
      return [
        { key: 'catalogue', label: '发目录', href: `${base}/crm/ai-pickup`, gate: 'templates', title: '发目录', description: '打了没接通、询价 7 天没人打的客人：看一眼，点一次整批发目录交给 AI 跟进。' },
        { key: 'day7', label: '第 7 天跟进', href: `${base}/crm/day7-followup`, gate: 'templates', title: '第 7 天跟进', description: '发了目录满 7 天还没回应、或从员工转回 AI 的客人：AI 起草跟进信，你看过再放行。' },
        { key: 'quiet', label: '聊过没下文', href: `${base}/crm/followup-letters`, gate: 'templates', title: '聊过没下文', description: '以前联系过、之后没动静的客人：AI 起草跟进信，你看过再放行。' },
        { key: 'auto', label: '自动发的信', href: `${base}/crm/auto-letters`, gate: 'templates', title: '自动发的信', description: '系统自动发给客人的信：看内容、收件人和发送情况（只读，不发信）。' },
        { key: 'postcall', label: '电话后要发的信', href: `${base}/crm/post-call-letters`, gate: 'templates', title: '电话后要发的信', description: '电话里答应了客人下一步：AI 已经按通话写好信，你对着通话要点看过再放行。' },
        { key: 'fixedcopy', label: '固定文案', href: `${base}/crm/fixed-copy`, gate: 'templates', title: '固定文案批量放行', description: '导入已审定的名单和纯文本信件，预览勾选后按批放行。' },
      ]
    case 'orders':
      return [
        { key: 'payments', label: '付款要催 / 按团看', href: `${base}/crm/payments`, gate: 'bookings', title: '付款要催 / 按团看', description: '按出发日期看每个团收了多少定金尾款、谁还没收齐。' },
        { key: 'calendar', label: '到期日历', href: `${base}/crm/calendar`, gate: 'bookings', title: '到期日历', description: '定金尾款哪天到期，按日历看。' },
      ]
    case 'stats':
      return [
        { key: 'progress', label: '跟进进度', href: `${base}/crm/followup-progress`, gate: 'none', title: '跟进进度', description: '还没成交的客人分成几组：每组多少人、谁来处理（只读，只有数字）。' },
        { key: 'sales', label: '销售进度', href: `${base}/sales-progress`, gate: 'bookings', title: '销售进度', description: '每个团卖了多少、还差多少人成行。' },
        { key: 'sendstats', label: '发信效果', href: `${base}/crm/send-stats`, gate: 'templates', title: '发信效果', description: '每封信发给了谁，客人点了没有、发信后有没有联系我们（只读）。' },
      ]
    case 'messages':
      return [
        { key: 'messenger', label: '客户消息', href: `${base}/messenger`, gate: 'none', title: '客户消息', description: 'Facebook / WhatsApp 的对话，可以在这里直接回客人。' },
      ]
  }
}

/** The v2 top nav: left group, then 管理 on the right. */
export function buildCrmV2NavItems(clientId: string): CrmV2NavItem[] {
  const base = `/dashboard/clients/${clientId}`
  const first = (section: CrmSectionKey) => buildCrmSectionTabs(clientId, section)[0].href
  return [
    { key: 'today', label: '今天先联系', href: `${base}/crm/all?view=smart`, title: '系统排好的：今天先联系谁', gate: 'none', align: 'left' },
    { key: 'all', label: '全部客人', href: `${base}/crm/all?view=all`, title: '翻看、搜索这个客户的所有客人', gate: 'none', align: 'left' },
    { key: 'letters', label: 'AI 写的信', href: first('letters'), title: 'AI 起草的跟进信：看过再放行', gate: 'templates', align: 'left' },
    { key: 'orders', label: '订单和付款', href: first('orders'), title: '付款进度和到期日历', gate: 'bookings', align: 'left' },
    { key: 'stats', label: '统计', href: first('stats'), title: '跟进进度、销售进度、发信效果', gate: 'none', align: 'left' },
    { key: 'messages', label: '消息', href: first('messages'), title: 'Facebook / WhatsApp 客户消息', gate: 'none', align: 'left' },
    { key: 'manage', label: '管理', href: `${base}/crm/manage`, title: '模板、交接、设置等平时用不到的入口', gate: 'none', align: 'right' },
  ]
}

const MANAGE_CRM_PATHS = ['templates', 'welcome-letter', 'handover', 'unclaimed', 'phone-review', 'manage']
const LETTER_PATHS = ['ai-pickup', 'day7-followup', 'followup-letters', 'auto-letters', 'post-call-letters', 'fixed-copy']

/** Which v2 top-nav item owns the current URL (null = not a CRM workspace page). */
export function activeCrmV2NavKey(pathname: string, search: string, clientId: string): CrmV2NavKey | null {
  const base = `/dashboard/clients/${clientId}`
  const crm = `${base}/crm/`
  if (pathname === `${crm}all`) {
    return activeCrmNavKey(pathname, search, clientId) === 'all' ? 'all' : 'today'
  }
  if (LETTER_PATHS.some((p) => pathname === `${crm}${p}`)) return 'letters'
  if (pathname === `${crm}payments` || pathname === `${crm}calendar`) return 'orders'
  if (pathname === `${crm}followup-progress` || pathname === `${crm}send-stats`) return 'stats'
  if (pathname === `${base}/sales-progress` || pathname.startsWith(`${base}/sales-progress/`)) return 'stats'
  if (pathname === `${base}/messenger`) return 'messages'
  if (MANAGE_CRM_PATHS.some((p) => pathname === `${crm}${p}`)) return 'manage'
  if (pathname === `${base}/business-inbox` || pathname === `${base}/agents` || pathname === `${base}/settings`) {
    return 'manage'
  }
  return null
}

/** The section (and tab) a URL belongs to, or null when the page has no tab bar. */
export function activeCrmSectionTab(
  pathname: string,
  clientId: string,
): { section: CrmSectionKey; tabKey: string } | null {
  for (const section of ['letters', 'orders', 'stats', 'messages'] as const) {
    for (const tab of buildCrmSectionTabs(clientId, section)) {
      const path = tab.href.split('?')[0]
      if (pathname === path || (tab.key === 'sales' && pathname.startsWith(`${path}/`))) {
        return { section, tabKey: tab.key }
      }
    }
  }
  return null
}

export type CrmManageCard = {
  key: string
  title: string
  description: string
  href: string
  /** Only offered when the client's industry allows it (see industry-features). */
  requires?: 'agents'
}

/** Cards on the 管理 page. Descriptions double as page-header text for each linked page. */
export function buildCrmManageCards(clientId: string): CrmManageCard[] {
  const base = `/dashboard/clients/${clientId}`
  return [
    { key: 'templates', title: '邮件模板', description: '改信的内容和价格，改完要过检查才能用。', href: `${base}/crm/templates` },
    { key: 'fixedcopy', title: '固定文案批量放行', description: '导入已审定的名单和纯文本信件，预览勾选后按批放行。', href: `${base}/crm/fixed-copy` },
    { key: 'welcome', title: '欢迎信自动发送', description: '新客人填表后自动发第一封信。打开前会写明从现在起谁会收到。', href: `${base}/crm/welcome-letter` },
    { key: 'handover', title: '员工交接', description: '员工离职或休假，把他的客人一次转给别人。', href: `${base}/crm/handover` },
    { key: 'unclaimed', title: '认领 Facebook 消息', description: '分不清是谁发来的消息，点一下归到客人名下。', href: `${base}/crm/unclaimed` },
    { key: 'phone', title: '待确认的电话', description: '电话系统对不上是哪位客人的通话。', href: `${base}/crm/phone-review` },
    { key: 'inbox', title: '商务收件箱', description: '公司邮箱里不是客人来信的那些（供应商、合作方），只能看。', href: `${base}/business-inbox` },
    { key: 'agents', title: '同行渠道', description: '同行旅行社名单，以及他们各自手上的客人进展。', href: `${base}/agents`, requires: 'agents' },
    { key: 'settings', title: 'CRM 设置', description: '客人跟进的几个步骤、谁能看、发信规则。', href: `${base}/settings?tab=crm` },
  ]
}

export type CrmV2PageMeta = { title: string; description: string }

/** Header text (title + one line) for the page at this URL in v2 mode; null = no shared header. */
export function crmV2PageMeta(pathname: string, search: string, clientId: string): CrmV2PageMeta | null {
  const base = `/dashboard/clients/${clientId}`
  if (pathname === `${base}/crm/all`) {
    return activeCrmNavKey(pathname, search, clientId) === 'all'
      ? { title: '全部客人', description: '翻看所有人、查某个客人的来往记录。' }
      : { title: '今天先联系', description: '先处理最上面一段：客人说了话、等你回的，在最前面。' }
  }
  const hit = activeCrmSectionTab(pathname, clientId)
  if (hit) {
    const tab = buildCrmSectionTabs(clientId, hit.section).find((t) => t.key === hit.tabKey)
    if (tab) return { title: tab.title, description: tab.description }
  }
  if (pathname === `${base}/crm/manage`) {
    return { title: '管理', description: '平时用不到的设置都在这里。员工每天不需要进来。' }
  }
  const card = buildCrmManageCards(clientId).find((c) => c.href.split('?')[0] === pathname)
  return card ? { title: card.title, description: card.description } : null
}
