import React from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import { act } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PlatformSidebar } from '../platform-sidebar'
import type { NavSection } from '../nav-active'

const STORAGE_KEY = 'me-platform-sidebar-open-sections'

const SECTIONS: NavSection[] = [
  { items: [{ key: 'home', label: 'Home', href: '/dashboard' }] },
  { title: 'Tools', collapsed: true, items: [{ key: 'tool-a', label: 'Tool A', href: '/dashboard/tool-a' }] },
]

afterEach(() => {
  window.sessionStorage.clear()
  document.body.innerHTML = ''
})

describe('sidebar open sections hydrate cleanly', () => {
  it('a remembered open section does not change the first client render (no hydration error), then opens', async () => {
    // Server HTML: no storage, "Tools" is collapsed and not active, so it renders closed.
    const html = renderToString(<PlatformSidebar pathname="/dashboard" sections={SECTIONS} />)
    expect(html).not.toContain('Tool A')

    // This tab remembers "Tools" as open.
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ Tools: true }))
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)

    const onRecoverableError = vi.fn()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    await act(async () => {
      hydrateRoot(container, <PlatformSidebar pathname="/dashboard" sections={SECTIONS} />, { onRecoverableError })
    })

    expect(onRecoverableError).not.toHaveBeenCalled()
    const hydrationNoise = consoleError.mock.calls.filter((c) => /hydrat|did not match/i.test(String(c[0])))
    expect(hydrationNoise).toEqual([])
    // The remembered choice is applied right after hydration.
    expect(container.textContent).toContain('Tool A')
    expect(JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}')).toMatchObject({ Tools: true })
    consoleError.mockRestore()
  })

  it('a remembered closed section stays closed after hydration', async () => {
    const html = renderToString(<PlatformSidebar pathname="/dashboard" sections={SECTIONS} />)
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ Tools: false }))
    const container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)
    const onRecoverableError = vi.fn()
    await act(async () => {
      hydrateRoot(container, <PlatformSidebar pathname="/dashboard" sections={SECTIONS} />, { onRecoverableError })
    })
    expect(onRecoverableError).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Tool A')
  })
})
