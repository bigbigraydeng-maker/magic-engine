/**
 * CRM v2 chrome is admin-only in stage 1: an internal admin gets the new nav, header and section
 * tabs; anyone else gets exactly the legacy nav (same labels, same links, no v2 marker).
 */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'

const navState = vi.hoisted(() => ({ path: '', search: '' }))

vi.mock('next/navigation', () => ({
  usePathname: () => navState.path,
  useSearchParams: () => new URLSearchParams(navState.search),
}))

vi.mock('@/lib/crm/list-ready', () => ({
  afterCrmListReady: (fn: () => void) => {
    fn()
    return () => {}
  },
}))

import { CrmWorkspaceShell } from '../CrmWorkspaceShell'
import { resetCrmNavProbeCache } from '../useCrmNavAccess'
import { ManageHub } from '../ManageHub'

const CLIENT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BASE = `/dashboard/clients/${CLIENT}`

let bookingsStatus = 200
let templatesBody: { featureState?: string; canEditSettings?: boolean } = {}

beforeEach(() => {
  resetCrmNavProbeCache()
  bookingsStatus = 200
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/crm/bookings/access')) return new Response('{}', { status: bookingsStatus })
      if (url.includes('/crm/email-templates')) return new Response(JSON.stringify(templatesBody), { status: 200 })
      return new Response('{}', { status: 404 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const root = () => document.querySelector('[data-crm-sidebar]') as HTMLElement
const navLabels = () =>
  within(screen.getByRole('navigation', { name: '客户跟进导航' }))
    .getAllByRole('link')
    .map((a) => a.textContent)

describe('CrmWorkspaceShell v2 switch', () => {
  it('internal admin: new nav, v2 marker, header and section tabs', async () => {
    templatesBody = { featureState: 'ready', canEditSettings: true }
    navState.path = `${BASE}/crm/day7-followup`
    navState.search = ''
    render(<CrmWorkspaceShell clientId={CLIENT}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(root().getAttribute('data-crm-v2')).toBe('on'))
    await waitFor(() => expect(navLabels()).toContain('管理'))
    expect(navLabels()).toEqual(['ME 主菜单', '今天先联系', '全部客人', 'AI 写的信', '订单和付款', '统计', '消息', '管理'])
    expect(screen.getByRole('link', { name: 'AI 写的信' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: '第 7 天跟进' })).toBeInTheDocument()
    const tabs = within(screen.getByRole('navigation', { name: '本栏目的页面' }))
    expect(tabs.getAllByRole('link').map((a) => a.textContent)).toEqual(['发目录', '第 7 天跟进', '聊过没下文', '自动发的信', '电话后要发的信', '固定文案'])
    expect(tabs.getByRole('link', { name: '第 7 天跟进' })).toHaveAttribute('aria-current', 'page')
    // the big sidebar stays closed and the v2 look is scoped by the marker
    expect(root().getAttribute('data-crm-sidebar')).toBe('closed')
    expect(Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('')).toContain('[data-crm-v2]')
  })

  it('internal admin: gated sections stay hidden when the probes say no', async () => {
    templatesBody = { featureState: 'unconfigured', canEditSettings: true }
    bookingsStatus = 404
    navState.path = `${BASE}/crm/all`
    navState.search = 'view=smart'
    render(<CrmWorkspaceShell clientId={CLIENT}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(root().getAttribute('data-crm-v2')).toBe('on'))
    expect(screen.queryByRole('link', { name: '订单和付款' })).toBeNull()
    expect(screen.getByRole('link', { name: 'AI 写的信' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: '今天先联系' })).toBeInTheDocument()
    // the customer list page has no section tab bar
    expect(screen.queryByRole('navigation', { name: '本栏目的页面' })).toBeNull()
  })

  it('non-admin: exactly the legacy nav, no v2 marker, no shared header', async () => {
    templatesBody = { featureState: 'ready', canEditSettings: false }
    navState.path = `${BASE}/crm/all`
    navState.search = 'view=smart'
    render(<CrmWorkspaceShell clientId={CLIENT}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(screen.getByRole('link', { name: '邮件模板' })).toBeInTheDocument())
    await waitFor(() => expect(screen.getByRole('link', { name: '付款总览' })).toBeInTheDocument())
    expect(root().hasAttribute('data-crm-v2')).toBe(false)
    expect(navLabels()).toEqual([
      '回 ME 主菜单', '今天先联系', '全部客人', '交给 AI', '跟进进度', '付款总览', '销售进度', '到期日历', '邮件模板', '发信统计', '自动发信', '设置',
    ])
    expect(screen.queryByRole('heading', { level: 1 })).toBeNull()
    expect(screen.queryByRole('link', { name: '管理' })).toBeNull()
  })

  it('a failed probe never turns v2 on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })))
    navState.path = `${BASE}/crm/all`
    navState.search = ''
    render(<CrmWorkspaceShell clientId={CLIENT}>body</CrmWorkspaceShell>)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(root().hasAttribute('data-crm-v2')).toBe(false)
  })
})

describe('ManageHub', () => {
  it('links every management page; 同行渠道 only when the industry allows it', () => {
    const { rerender } = render(<ManageHub clientId={CLIENT} showAgents={false} />)
    const hrefs = () => screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs()).toEqual([
      `${BASE}/crm/templates`,
      `${BASE}/crm/fixed-copy`,
      `${BASE}/crm/welcome-letter`,
      `${BASE}/crm/handover`,
      `${BASE}/crm/unclaimed`,
      `${BASE}/crm/phone-review`,
      `${BASE}/business-inbox`,
      `${BASE}/settings?tab=crm`,
    ])
    rerender(<ManageHub clientId={CLIENT} showAgents />)
    expect(hrefs()).toContain(`${BASE}/agents`)
    expect(hrefs()).toHaveLength(9)
  })
})
