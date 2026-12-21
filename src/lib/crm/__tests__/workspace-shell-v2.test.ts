import { describe, expect, it } from 'vitest'
import {
  activeCrmSectionTab,
  activeCrmV2NavKey,
  buildCrmManageCards,
  buildCrmSectionTabs,
  buildCrmV2NavItems,
  crmV2PageMeta,
  isCrmV2Enabled,
} from '../workspace-shell-v2'

const CLIENT = 'client-123'
const BASE = `/dashboard/clients/${CLIENT}`

describe('isCrmV2Enabled', () => {
  it('is on for internal admins', () => {
    expect(isCrmV2Enabled({ internalAdmin: true })).toBe(true)
  })
  it('is off for everyone else', () => {
    expect(isCrmV2Enabled({ internalAdmin: false })).toBe(false)
    expect(isCrmV2Enabled({ internalAdmin: false, clientEnabled: false })).toBe(false)
  })
  it('stage 2: a per-client flag turns it on for non-admins', () => {
    expect(isCrmV2Enabled({ internalAdmin: false, clientEnabled: true })).toBe(true)
  })
})

describe('buildCrmV2NavItems', () => {
  it('has the six sections plus 管理 on the right, in order', () => {
    const items = buildCrmV2NavItems(CLIENT)
    expect(items.map((i) => i.label)).toEqual(['今天先联系', '全部客人', 'AI 写的信', '订单和付款', '统计', '消息', '管理'])
    expect(items.filter((i) => i.align === 'right').map((i) => i.label)).toEqual(['管理'])
  })
  it('keeps the existing gates: letters need templates, orders need bookings', () => {
    const gate = Object.fromEntries(buildCrmV2NavItems(CLIENT).map((i) => [i.key, i.gate]))
    expect(gate).toMatchObject({ letters: 'templates', orders: 'bookings', today: 'none', stats: 'none', manage: 'none' })
  })
  it('section items open the first tab of their section', () => {
    const href = Object.fromEntries(buildCrmV2NavItems(CLIENT).map((i) => [i.key, i.href]))
    expect(href.letters).toBe(`${BASE}/crm/ai-pickup`)
    expect(href.orders).toBe(`${BASE}/crm/payments`)
    expect(href.stats).toBe(`${BASE}/crm/followup-progress`)
    expect(href.messages).toBe(`${BASE}/messenger`)
    expect(href.manage).toBe(`${BASE}/crm/manage`)
  })
  it('hardcodes no client names in the shared nav', () => {
    const text = JSON.stringify([buildCrmV2NavItems(CLIENT), buildCrmManageCards(CLIENT)])
    expect(text).not.toMatch(/CTS|Oztop|Roman/)
  })
})

describe('buildCrmSectionTabs', () => {
  it.each([
    ['letters', ['发目录', '第 7 天跟进', '聊过没下文', '自动发的信', '电话后要发的信', '固定文案'], ['crm/ai-pickup', 'crm/day7-followup', 'crm/followup-letters', 'crm/auto-letters', 'crm/post-call-letters', 'crm/fixed-copy']],
    ['orders', ['付款要催 / 按团看', '到期日历'], ['crm/payments', 'crm/calendar']],
    ['stats', ['跟进进度', '销售进度', '发信效果'], ['crm/followup-progress', 'sales-progress', 'crm/send-stats']],
    ['messages', ['客户消息'], ['messenger']],
  ] as const)('%s links the existing routes', (section, labels, paths) => {
    const tabs = buildCrmSectionTabs(CLIENT, section)
    expect(tabs.map((t) => t.label)).toEqual(labels)
    expect(tabs.map((t) => t.href)).toEqual(paths.map((p) => `${BASE}/${p}`))
  })
})

describe('activeCrmV2NavKey', () => {
  const cases: Array<[string, string, string | null]> = [
    [`${BASE}/crm/all`, 'view=smart', 'today'],
    [`${BASE}/crm/all`, '', 'today'],
    [`${BASE}/crm/all`, 'view=all', 'all'],
    [`${BASE}/crm/all`, 'assignee=me', 'all'],
    [`${BASE}/crm/ai-pickup`, '', 'letters'],
    [`${BASE}/crm/day7-followup`, '', 'letters'],
    [`${BASE}/crm/followup-letters`, '', 'letters'],
    [`${BASE}/crm/auto-letters`, '', 'letters'],
    [`${BASE}/crm/post-call-letters`, '', 'letters'],
    [`${BASE}/crm/fixed-copy`, '', 'letters'],
    [`${BASE}/crm/payments`, '', 'orders'],
    [`${BASE}/crm/calendar`, '', 'orders'],
    [`${BASE}/crm/followup-progress`, 'group=x', 'stats'],
    [`${BASE}/sales-progress`, '', 'stats'],
    [`${BASE}/sales-progress/abc`, '', 'stats'],
    [`${BASE}/crm/send-stats`, '', 'stats'],
    [`${BASE}/messenger`, '', 'messages'],
    [`${BASE}/crm/manage`, '', 'manage'],
    [`${BASE}/crm/templates`, '', 'manage'],
    [`${BASE}/crm/welcome-letter`, '', 'manage'],
    [`${BASE}/crm/handover`, '', 'manage'],
    [`${BASE}/crm/unclaimed`, '', 'manage'],
    [`${BASE}/crm/phone-review`, '', 'manage'],
    [`${BASE}/business-inbox`, '', 'manage'],
    [`${BASE}/settings`, 'tab=crm', 'manage'],
    [`${BASE}/brief`, '', null],
    ['/dashboard/clients/other/crm/payments', '', null],
  ]
  it.each(cases)('%s ?%s -> %s', (path, search, expected) => {
    expect(activeCrmV2NavKey(path, search, CLIENT)).toBe(expected)
  })
})

describe('activeCrmSectionTab', () => {
  it('finds the tab for a section page and ignores other pages', () => {
    expect(activeCrmSectionTab(`${BASE}/crm/day7-followup`, CLIENT)).toEqual({ section: 'letters', tabKey: 'day7' })
    expect(activeCrmSectionTab(`${BASE}/sales-progress/x`, CLIENT)).toEqual({ section: 'stats', tabKey: 'sales' })
    expect(activeCrmSectionTab(`${BASE}/crm/all`, CLIENT)).toBeNull()
    expect(activeCrmSectionTab(`${BASE}/crm/manage`, CLIENT)).toBeNull()
  })
})

describe('buildCrmManageCards', () => {
  it('links every management page and marks only 同行渠道 as conditional', () => {
    const cards = buildCrmManageCards(CLIENT)
    expect(cards.map((c) => [c.title, c.href])).toEqual([
      ['邮件模板', `${BASE}/crm/templates`],
      ['固定文案批量放行', `${BASE}/crm/fixed-copy`],
      ['欢迎信自动发送', `${BASE}/crm/welcome-letter`],
      ['员工交接', `${BASE}/crm/handover`],
      ['认领 Facebook 消息', `${BASE}/crm/unclaimed`],
      ['待确认的电话', `${BASE}/crm/phone-review`],
      ['商务收件箱', `${BASE}/business-inbox`],
      ['同行渠道', `${BASE}/agents`],
      ['CRM 设置', `${BASE}/settings?tab=crm`],
    ])
    expect(cards.filter((c) => c.requires).map((c) => c.title)).toEqual(['同行渠道'])
  })
})

describe('crmV2PageMeta', () => {
  it('gives today and all different headers', () => {
    expect(crmV2PageMeta(`${BASE}/crm/all`, 'view=smart', CLIENT)?.title).toBe('今天先联系')
    expect(crmV2PageMeta(`${BASE}/crm/all`, 'view=all', CLIENT)?.title).toBe('全部客人')
  })
  it('covers section tabs, the hub and manage pages; unknown pages get none', () => {
    expect(crmV2PageMeta(`${BASE}/crm/auto-letters`, '', CLIENT)?.title).toBe('自动发的信')
    expect(crmV2PageMeta(`${BASE}/crm/manage`, '', CLIENT)?.title).toBe('管理')
    expect(crmV2PageMeta(`${BASE}/crm/handover`, '', CLIENT)?.title).toBe('员工交接')
    expect(crmV2PageMeta(`${BASE}/crm/field`, '', CLIENT)).toBeNull()
  })
  it('every description is a single line of plain text', () => {
    for (const path of ['crm/ai-pickup', 'crm/payments', 'sales-progress', 'crm/manage', 'crm/templates']) {
      const meta = crmV2PageMeta(`${BASE}/${path}`, '', CLIENT)
      expect(meta?.description).toBeTruthy()
      expect(meta?.description).not.toContain('\n')
    }
  })
})
