// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useClientHomeSignals } from '../useClientHomeSignals'

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: async () => body,
  } as Response)
}

describe('useClientHomeSignals', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('clears loading before ad-health/live returns', async () => {
    let resolveLive!: (v: Response) => void
    const livePending = new Promise<Response>(r => {
      resolveLive = r
    })

    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/ad-health/live')) return livePending
      if (url.endsWith('/ad-health')) {
        return jsonResponse({ latest: { headline: '广告OK', overall_verdict: 'healthy', insight_date: '2026-12-01' } })
      }
      if (url.endsWith('/marketing-plan')) return jsonResponse({ plans: [] })
      if (url.endsWith('/workbench-summary')) return jsonResponse({ summary: {} })
      if (url.endsWith('/execution')) return jsonResponse({ items: [] })
      if (url.endsWith('/confirmation-cards')) return jsonResponse({ cards: [] })
      if (url.endsWith('/zhuge/daily-recommendation')) return jsonResponse({ recommendations: [] })
      return jsonResponse({})
    })
    vi.stubGlobal('fetch', fetchMock)

    const { result } = renderHook(() => useClientHomeSignals('c1', false))

    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })
    expect(result.current.cards.some(c => c.label === '广告')).toBe(true)
    expect(result.current.cards.find(c => c.label === '广告')?.sub).toBe('广告OK')

    resolveLive(
      await jsonResponse({
        view: {
          readAtIso: '2026-12-01T09:00:00.000Z',
          accounts: [{ active: [{ spendToday: 30, dailyBudget: 80 }] }],
        },
      }),
    )

    await waitFor(() => {
      expect(result.current.cards.find(c => c.label === '广告')?.sub).toContain('$30')
    })
  })
})