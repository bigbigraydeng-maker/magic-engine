import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AdsEarlyWarningPanel } from '../AdsEarlyWarningPanel'

const SETTINGS = { enabled: false, minSpendMajor: 20, overPct: 120, baselineDays: 7 }
let host: HTMLDivElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.appendChild(host)
})
afterEach(() => { host.remove(); vi.unstubAllGlobals() })

async function mount(fetchMock: ReturnType<typeof vi.fn>): Promise<void> {
  vi.stubGlobal('fetch', fetchMock)
  await act(async () => { createRoot(host).render(<AdsEarlyWarningPanel clientId="c1" />) })
}
const ok = (body: unknown) => ({ ok: true, json: async () => body })

describe('AdsEarlyWarningPanel', () => {
  it('saves only on click, and sends numbers', async () => {
    const fetchMock = vi.fn(async () => ok({ config: { adsEarlyWarning: SETTINGS } }))
    await mount(fetchMock)
    const box = host.querySelector<HTMLInputElement>('input[type=checkbox]')
    await act(async () => { box?.click() })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => { host.querySelector('button')?.click() })
    const [url, init] = fetchMock.mock.calls[1] as unknown as [string, { method: string; body: string }]
    expect([url, init.method]).toEqual(['/api/clients/c1/leads-config', 'PATCH'])
    expect(JSON.parse(init.body)).toEqual({ adsEarlyWarning: { ...SETTINGS, enabled: true } })
  })

  it('shows the error and no form when settings cannot be read', async () => {
    await mount(vi.fn(async () => ({ ok: false, json: async () => ({ error: '没有权限' }) })))
    expect(host.textContent).toContain('没有权限')
    expect(host.querySelector('input')).toBeNull()
  })
})
