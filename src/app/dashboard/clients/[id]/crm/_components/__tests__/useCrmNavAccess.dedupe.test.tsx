import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { CrmWorkspaceShell } from '../CrmWorkspaceShell'
import { GroupLink } from '../followup-progress/GroupLink'
import { resetCrmNavProbeCache } from '../useCrmNavAccess'

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/clients/x/crm/followup-progress',
  useSearchParams: () => new URLSearchParams(''),
}))

const ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

beforeEach(() => resetCrmNavProbeCache())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

/** The follow-up progress page: the shell plus one GroupLink per group, all mounting at once. */
function Page({ links = 9 }: { links?: number }) {
  return (
    <CrmWorkspaceShell clientId={ID}>
      {Array.from({ length: links }, (_, i) => (
        <GroupLink key={i} clientId={ID} page={`p${i}`} needsEmailFeature />
      ))}
    </CrmWorkspaceShell>
  )
}

function calls(mock: ReturnType<typeof vi.fn>, part: string) {
  return mock.mock.calls.filter((c) => String(c[0]).includes(part)).length
}

describe('CRM nav probes: concurrent callers share one request', () => {
  it('nine GroupLinks + the shell send one email-templates and one bookings request', async () => {
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      await new Promise((r) => setTimeout(r, 10))
      if (url.includes('/crm/email-templates')) return json({ featureState: 'ready', canEditSettings: false })
      if (url.includes('/crm/bookings/access')) return json({ ok: true })
      return json({})
    })
    vi.stubGlobal('fetch', mock)

    render(<Page />)
    await waitFor(() => expect(screen.getAllByRole('link', { name: '去处理' })).toHaveLength(9))
    expect(calls(mock, '/crm/email-templates')).toBe(1)
    expect(calls(mock, '/crm/bookings/access')).toBe(1)
  })

  it('a failed shared request is not cached: the next mount asks again', async () => {
    let fail = true
    const mock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/crm/email-templates')) {
        if (fail) throw new TypeError('network error')
        return json({ featureState: 'ready' })
      }
      return json({}, 403)
    })
    vi.stubGlobal('fetch', mock)

    const first = render(<Page links={3} />)
    await waitFor(() => expect(calls(mock, '/crm/email-templates')).toBe(1))
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryAllByRole('link', { name: '去处理' })).toHaveLength(0)
    first.unmount()

    fail = false
    render(<Page links={3} />)
    await waitFor(() => expect(screen.getAllByRole('link', { name: '去处理' })).toHaveLength(3))
    expect(calls(mock, '/crm/email-templates')).toBe(2)
  })
})
