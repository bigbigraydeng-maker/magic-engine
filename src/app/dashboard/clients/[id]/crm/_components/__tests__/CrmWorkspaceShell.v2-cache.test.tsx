/**
 * No legacy paint, no duplicate probes:
 *  - concurrent callers share one email-templates request;
 *  - a second page load (memory empty, session storage warm) paints the right chrome with no network;
 *  - before the first answer a neutral bar is shown, never the old nav, and the big sidebar stays closed;
 *  - non-admin staff end up on exactly today's nav;
 *  - pages outside the CRM shell (v2Only) stay bare for non-admins.
 */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

const navState = vi.hoisted(() => ({ path: '', search: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => navState.path,
  useSearchParams: () => new URLSearchParams(navState.search),
}))

import { CrmWorkspaceShell } from '../CrmWorkspaceShell'
import { crmTemplatesProbeSessionKey, resetCrmNavProbeCache, useTemplatesProbe } from '../useCrmNavAccess'

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BASE = `/dashboard/clients/${ID}`
const LEGACY_MARK = '回 ME 主菜单'

const root = () => document.querySelector('[data-crm-sidebar]') as HTMLElement
const templateCalls = (m: ReturnType<typeof vi.fn>) =>
  m.mock.calls.filter((c) => String(c[0]).endsWith('/crm/email-templates')).length

function stub(reply: () => Promise<Response>) {
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/crm/email-templates')) return reply()
    if (url.includes('/crm/bookings/access')) return new Response('{}', { status: 200 })
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}
const answer = (admin: boolean) => async () =>
  new Response(JSON.stringify({ featureState: 'ready', canEditSettings: admin }), { status: 200 })
const never = () => new Promise<Response>(() => {})

function seedSession(admin: boolean) {
  window.sessionStorage.setItem(
    crmTemplatesProbeSessionKey(ID),
    JSON.stringify({ show: true, admin, at: Date.now() }),
  )
}

/** Records every moment the old nav's marker text exists in the document. */
function watchLegacyPaint() {
  const seen = { legacy: false }
  const look = () => {
    if (document.body.textContent?.includes(LEGACY_MARK)) seen.legacy = true
  }
  const observer = new MutationObserver(look)
  observer.observe(document.body, { childList: true, subtree: true, characterData: true })
  return { seen, look, stop: () => observer.disconnect() }
}

beforeEach(() => {
  resetCrmNavProbeCache()
  window.localStorage?.removeItem?.('me.crm.sidebarCollapsed')
  navState.path = `${BASE}/crm/all`
  navState.search = 'view=all'
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Consumer() {
  useTemplatesProbe(ID)
  return null
}

describe('probe dedupe', () => {
  it('many components asking at once make one request', async () => {
    const mock = stub(answer(true))
    render(
      <CrmWorkspaceShell clientId={ID}>
        <Consumer />
        <Consumer />
        <Consumer />
        <Consumer />
      </CrmWorkspaceShell>,
    )
    await waitFor(() => expect(root().getAttribute('data-crm-v2')).toBe('on'))
    expect(templateCalls(mock)).toBe(1)
  })
})

describe('second page load', () => {
  it('admin: v2 chrome right after the first commit, no request, the old nav never appears', async () => {
    seedSession(true)
    const mock = stub(never)
    const watch = watchLegacyPaint()
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    watch.look()
    expect(root().getAttribute('data-crm-v2')).toBe('on')
    expect(screen.getByRole('link', { name: '管理' })).toBeInTheDocument()
    expect(screen.queryByText(LEGACY_MARK)).toBeNull()
    expect(templateCalls(mock)).toBe(0)
    expect(root().getAttribute('data-crm-sidebar')).toBe('closed')
    await new Promise((r) => setTimeout(r, 20))
    watch.stop()
    expect(watch.seen.legacy).toBe(false)
  })

  it('non-admin: today nav straight away from the cache, no v2 marker', async () => {
    seedSession(false)
    const mock = stub(never)
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    expect(screen.getByText(LEGACY_MARK)).toBeInTheDocument()
    expect(root().hasAttribute('data-crm-v2')).toBe(false)
    expect(templateCalls(mock)).toBe(0)
  })

  it('a real answer is written to session storage for the next page load', async () => {
    stub(answer(true))
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(root().getAttribute('data-crm-v2')).toBe('on'))
    const stored = JSON.parse(window.sessionStorage.getItem(crmTemplatesProbeSessionKey(ID)) ?? 'null')
    expect(stored).toMatchObject({ admin: true, show: true })
  })

  it('an expired cached answer is ignored and asked again', async () => {
    window.sessionStorage.setItem(
      crmTemplatesProbeSessionKey(ID),
      JSON.stringify({ show: true, admin: true, at: Date.now() - 10 * 60 * 1000 }),
    )
    const mock = stub(answer(false))
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(screen.getByText(LEGACY_MARK)).toBeInTheDocument())
    expect(templateCalls(mock)).toBe(1)
  })
})

describe('first load, nothing cached', () => {
  it('shows a neutral bar only (no old nav, no expanded sidebar) until the answer arrives', async () => {
    window.localStorage?.setItem?.('me.crm.sidebarCollapsed', '0')
    stub(never)
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(LEGACY_MARK)).toBeNull()
    expect(screen.getByRole('link', { name: 'ME 主菜单' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '今天先联系' })).toBeNull()
    expect(root().getAttribute('data-crm-sidebar')).toBe('closed')
  })

  it('non-admin staff end up on exactly today nav once the answer is in', async () => {
    stub(answer(false))
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(screen.getByText(LEGACY_MARK)).toBeInTheDocument())
    expect(root().hasAttribute('data-crm-v2')).toBe(false)
    expect(screen.getByRole('button', { name: '菜单' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '设置' })).toBeInTheDocument()
  })

  it('a definite failure (403) also lands on today nav instead of staying neutral', async () => {
    stub(async () => new Response('{}', { status: 403 }))
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(screen.getByText(LEGACY_MARK)).toBeInTheDocument())
  })
})

describe('v2Only (pages that never had the CRM chrome)', () => {
  it('non-admin: the page is rendered bare, exactly as before', async () => {
    seedSession(false)
    stub(never)
    const { container } = render(
      <CrmWorkspaceShell clientId={ID} v2Only>
        <p>page</p>
      </CrmWorkspaceShell>,
    )
    expect(container.innerHTML).toBe('<p>page</p>')
  })

  it('admin: gets the v2 chrome around the page', async () => {
    navState.path = `${BASE}/messenger`
    navState.search = ''
    seedSession(true)
    stub(never)
    render(
      <CrmWorkspaceShell clientId={ID} v2Only>
        <p>page</p>
      </CrmWorkspaceShell>,
    )
    expect(root().getAttribute('data-crm-v2')).toBe('on')
    expect(screen.getByRole('link', { name: '消息' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { level: 1, name: '客户消息' })).toBeInTheDocument()
    expect(screen.getByText('page')).toBeInTheDocument()
  })
})

describe('v2 look', () => {
  it('hides the repeating AI-pickup strip only under the v2 marker', () => {
    seedSession(true)
    stub(never)
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    const css = Array.from(document.querySelectorAll('style')).map((s) => s.textContent).join('')
    expect(css).toContain('[data-crm-v2] [data-crm-waiting-banner]{display:none')
  })
})
