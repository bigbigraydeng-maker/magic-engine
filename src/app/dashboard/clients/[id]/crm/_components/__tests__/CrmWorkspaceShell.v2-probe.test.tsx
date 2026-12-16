/**
 * The admin probe must resolve on pages that have no customer list (跟进进度, 销售进度,
 * 发信效果, 到期日历 ...), even if a list page left the "waiting for the list" flag behind,
 * and one failed answer must not leave an admin on the old nav.
 */

import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, waitFor } from '@testing-library/react'

const navState = vi.hoisted(() => ({ path: '', search: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => navState.path,
  useSearchParams: () => new URLSearchParams(navState.search),
}))

import { CrmWorkspaceShell } from '../CrmWorkspaceShell'
import { resetCrmNavProbeCache } from '../useCrmNavAccess'
import { expectCrmList } from '@/lib/crm/list-ready'

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const BASE = `/dashboard/clients/${ID}`
const PAGES = ['crm/followup-progress', 'sales-progress', 'crm/send-stats', 'crm/calendar']
const admin = { featureState: 'ready', canEditSettings: true }

const root = () => document.querySelector('[data-crm-sidebar]') as HTMLElement
const probeCalls = (m: ReturnType<typeof vi.fn>) =>
  m.mock.calls.filter((c) => String(c[0]).endsWith('/crm/email-templates')).length

function stub(responses: Array<() => Response>) {
  let i = 0
  const mock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.endsWith('/crm/email-templates')) return responses[Math.min(i++, responses.length - 1)]()
    if (url.includes('/crm/bookings/access')) return new Response('{}', { status: 200 })
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', mock)
  return mock
}
const ok = () => new Response(JSON.stringify(admin), { status: 200 })

let releaseList: (() => void) | null = null
beforeEach(() => resetCrmNavProbeCache())
afterEach(() => {
  releaseList?.()
  releaseList = null
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('v2 admin probe on pages without a customer list', () => {
  it.each(PAGES)('%s: resolves immediately and turns v2 on', async (page) => {
    navState.path = `${BASE}/${page}`
    navState.search = ''
    const mock = stub([ok])
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await waitFor(() => expect(root().getAttribute('data-crm-v2')).toBe('on'))
    expect(probeCalls(mock)).toBe(1)
  })

  it('a stuck "waiting for the list" flag cannot block it forever (4s fallback)', async () => {
    vi.useFakeTimers()
    navState.path = `${BASE}/crm/followup-progress`
    navState.search = ''
    releaseList = expectCrmList() // a list page claimed the flag and never finished
    const mock = stub([ok])
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    expect(probeCalls(mock)).toBe(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100)
    })
    expect(probeCalls(mock)).toBe(1)
    expect(root().getAttribute('data-crm-v2')).toBe('on')
  })

  it('retries after a server error and then turns v2 on', async () => {
    vi.useFakeTimers()
    navState.path = `${BASE}/crm/followup-progress`
    navState.search = ''
    const mock = stub([() => new Response('{}', { status: 503 }), ok])
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100)
    })
    expect(probeCalls(mock)).toBe(2)
    expect(root().getAttribute('data-crm-v2')).toBe('on')
  })

  it('a definitive 403 is not retried and never turns v2 on (non-admin unchanged)', async () => {
    vi.useFakeTimers()
    navState.path = `${BASE}/crm/followup-progress`
    navState.search = ''
    const mock = stub([() => new Response('{}', { status: 403 })])
    render(<CrmWorkspaceShell clientId={ID}>body</CrmWorkspaceShell>)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000)
    })
    expect(probeCalls(mock)).toBe(1)
    expect(root().hasAttribute('data-crm-v2')).toBe(false)
  })
})
