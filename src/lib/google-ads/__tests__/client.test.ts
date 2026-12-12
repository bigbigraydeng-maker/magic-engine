/**
 * google-ads/client — fetchAccountInsights unit tests
 *
 * Pins the day-row → window-aggregate math. Google Ads GAQL emits one row
 * per segments.date inside the requested window; the client function sums
 * cost_micros, impressions, clicks, conversions into account-level totals
 * and derives CTR / CPC / CPA from those sums (not from per-day averages,
 * which would skew under uneven spend).
 *
 * The route test (route.test.ts) covers the cron flow; this file targets
 * the math + the GAQL-shape assumptions in isolation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fetchAccountInsights, fetchAccountInsightsResult, fetchSpendByChannelResult, type GoogleAdsCreds } from '../client'

const CREDS: GoogleAdsCreds = {
  developerToken: 'dev-token',
  clientId:       'cid',
  clientSecret:   'cs',
  refreshToken:   'rt',
  customerId:     '1234567890',
}

function mockFetchSequence(...handlers: Array<() => Response>) {
  let i = 0
  return vi.fn().mockImplementation(async () => handlers[i++]())
}

function tokenOk(): Response {
  return new Response(JSON.stringify({ access_token: 'at', expires_in: 3600, token_type: 'Bearer' }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
}

function searchOk(rows: Array<{ costMicros: string; impressions: string; clicks: string; conversions: number }>): Response {
  return new Response(JSON.stringify({ results: rows.map(r => ({ metrics: r })) }), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
}

describe('fetchAccountInsights', () => {
  beforeEach(() => { vi.restoreAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  it('sums daily rows into window totals and derives ctr / cpc / cpa from those sums', async () => {
    // 3 days, spend totals to $5.00 (5,000,000 micros), 10000 impressions,
    // 250 clicks, 5 conversions. Derived:
    //   ctr = 250/10000 = 0.025
    //   cpc = 5/250     = 0.02
    //   cpa = 5/5       = 1.0
    global.fetch = mockFetchSequence(
      tokenOk,
      () => searchOk([
        { costMicros: '2000000', impressions: '4000', clicks: '100', conversions: 2 },
        { costMicros: '2000000', impressions: '3500', clicks:  '80', conversions: 1 },
        { costMicros: '1000000', impressions: '2500', clicks:  '70', conversions: 2 },
      ]),
    ) as unknown as typeof fetch

    const out = await fetchAccountInsights(CREDS, 30)
    expect(out).not.toBeNull()
    expect(out!.spend).toBeCloseTo(5.0, 4)
    expect(out!.impressions).toBe(10000)
    expect(out!.clicks).toBe(250)
    expect(out!.conversions).toBe(5)
    expect(out!.ctr).toBeCloseTo(0.025, 5)
    expect(out!.cpc).toBeCloseTo(0.02, 5)
    expect(out!.cpa).toBeCloseTo(1.0, 5)
  })

  it('returns zero (not NaN) for derived rates when their denominators are zero', async () => {
    // No impressions / clicks / conversions in the window — division-by-zero guard
    global.fetch = mockFetchSequence(tokenOk, () => searchOk([])) as unknown as typeof fetch

    const out = await fetchAccountInsights(CREDS, 30)
    expect(out).not.toBeNull()
    expect(out!.spend).toBe(0)
    expect(out!.impressions).toBe(0)
    expect(out!.clicks).toBe(0)
    expect(out!.conversions).toBe(0)
    expect(out!.ctr).toBe(0)
    expect(out!.cpc).toBe(0)
    expect(out!.cpa).toBe(0)
    expect(Number.isFinite(out!.ctr)).toBe(true)
    expect(Number.isFinite(out!.cpc)).toBe(true)
    expect(Number.isFinite(out!.cpa)).toBe(true)
  })

  it('emits an ISO-date window of length lookbackDays', async () => {
    global.fetch = mockFetchSequence(tokenOk, () => searchOk([])) as unknown as typeof fetch
    const out = await fetchAccountInsights(CREDS, 7)
    expect(out!.period_start).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(out!.period_end).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    const start = Date.parse(out!.period_start)
    const end   = Date.parse(out!.period_end)
    const days  = Math.round((end - start) / (1000 * 60 * 60 * 24))
    expect(days).toBe(7)
  })

  it('returns null (not throw) when the API returns an HTTP error', async () => {
    global.fetch = mockFetchSequence(
      tokenOk,
      () => new Response('{"error":{"code":403,"message":"developer token unapproved"}}', {
        status: 403, headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch

    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await fetchAccountInsights(CREDS, 30)
    expect(out).toBeNull()
    expect(consoleErr).toHaveBeenCalled()
  })

  it('returns null when fetch itself throws (network down)', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockRejectedValueOnce(new Error('ECONNREFUSED')) as unknown as typeof fetch

    const consoleErr = vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await fetchAccountInsights(CREDS, 30)
    expect(out).toBeNull()
    expect(consoleErr).toHaveBeenCalled()
  })
})

describe('fetchAccountInsightsResult — failures keep their reason', () => {
  beforeEach(() => { vi.restoreAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  it('returns the HTTP status and the provider error text', async () => {
    global.fetch = mockFetchSequence(
      tokenOk,
      () => new Response('{"error":{"code":403,"message":"developer token unapproved"}}', {
        status: 403, headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const out = await fetchAccountInsightsResult(CREDS, 30)
    expect(out.ok).toBe(false)
    if (out.ok) return
    expect(out.status).toBe(403)
    expect(out.reason).toContain('developer token unapproved')
  })

  it('reports a failed token refresh without throwing', async () => {
    global.fetch = mockFetchSequence(
      () => new Response('{"error":"invalid_grant"}', { status: 400 }),
    ) as unknown as typeof fetch

    const out = await fetchAccountInsightsResult(CREDS, 30)
    expect(out).toMatchObject({ ok: false, status: null })
    if (out.ok) return
    expect(out.reason).toContain('token refresh failed')
    expect(out.reason).toContain('invalid_grant')
  })

  it('reports a network failure or timeout as no response, with the cause', async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValueOnce(tokenOk())
      .mockRejectedValueOnce(new DOMException('The operation was aborted due to timeout', 'TimeoutError')) as unknown as typeof fetch
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const out = await fetchAccountInsightsResult(CREDS, 30)
    expect(out).toMatchObject({ ok: false, status: null })
    if (out.ok) return
    expect(out.reason).toContain('timeout')
  })

  it('gives both requests a time limit', async () => {
    const fetchMock = mockFetchSequence(tokenOk, () => searchOk([]))
    global.fetch = fetchMock as unknown as typeof fetch

    await fetchAccountInsightsResult(CREDS, 30)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const call of fetchMock.mock.calls) {
      expect((call[1] as RequestInit).signal).toBeInstanceOf(AbortSignal)
    }
  })
})

describe('summarizeGoogleAdsError — keeps the reason past the generic message', () => {
  it('pulls the error code out of a pretty-printed GoogleAdsFailure body', async () => {
    const { summarizeGoogleAdsError } = await import('../client')
    const body = JSON.stringify({
      error: {
        code: 403,
        message: 'The caller does not have permission',
        status: 'PERMISSION_DENIED',
        details: [{
          '@type': 'type.googleapis.com/google.ads.googleads.v25.errors.GoogleAdsFailure',
          errors: [{
            errorCode: { authorizationError: 'USER_PERMISSION_DENIED' },
            message: "User doesn't have permission to access customer.",
          }],
        }],
      },
    }, null, 2)
    const out = summarizeGoogleAdsError(body)
    expect(body.slice(0, 300)).not.toContain('USER_PERMISSION_DENIED')
    expect(out).toContain('authorizationError=USER_PERMISSION_DENIED')
    expect(out).toContain('PERMISSION_DENIED')
  })

  it('falls back to the first 300 characters for a non-JSON body', async () => {
    const { summarizeGoogleAdsError } = await import('../client')
    expect(summarizeGoogleAdsError('x'.repeat(500))).toHaveLength(300)
  })
})

describe('fetchSpendByChannelResult — spend per campaign type over a date range', () => {
  beforeEach(() => { vi.restoreAllMocks() })
  afterEach(() => { vi.restoreAllMocks() })

  const row = (type: string | undefined, costMicros: string) => ({
    customer: { currencyCode: 'NZD' }, campaign: type ? { advertisingChannelType: type } : {}, metrics: { costMicros },
  })

  it('sums daily rows per channel type, rounds to cents, keeps the account currency and the asked range', async () => {
    const f = mockFetchSequence(tokenOk, () => new Response(JSON.stringify({ results: [
      row('SEARCH', '1250000'), row('SEARCH', '2333333'), row('VIDEO', '100000000'), row(undefined, '5000'),
    ] }), { status: 200 }))
    global.fetch = f as unknown as typeof fetch
    const out = await fetchSpendByChannelResult(CREDS, '2026-12-01', '2026-12-11')
    expect(out).toEqual({ ok: true, spend: { from: '2026-12-01', to: '2026-12-11', currency: 'NZD', byChannel: { SEARCH: 3.58, VIDEO: 100, UNKNOWN: 0.01 } } })
    const body = JSON.parse(String((f.mock.calls[1] as [string, RequestInit])[1].body)) as { query: string }
    expect(body.query).toContain("segments.date BETWEEN '2026-12-01' AND '2026-12-11'")
    expect(body.query).toContain('campaign.advertising_channel_type')
  })

  it('no rows → ok with nothing spent and no currency (not a failure)', async () => {
    global.fetch = mockFetchSequence(tokenOk, () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    expect(await fetchSpendByChannelResult(CREDS, '2026-12-01', '2026-12-01')).toEqual({ ok: true, spend: { from: '2026-12-01', to: '2026-12-01', currency: null, byChannel: {} } })
  })

  it('a second page is refused instead of summing half the rows', async () => {
    global.fetch = mockFetchSequence(tokenOk, () => new Response(JSON.stringify({ results: [row('SEARCH', '1000000')], nextPageToken: 'p2' }), { status: 200 })) as unknown as typeof fetch
    const out = await fetchSpendByChannelResult(CREDS, '2026-12-01', '2026-12-11')
    expect(out.ok).toBe(false)
  })

  it('bad dates never reach the network; HTTP errors keep status and reason', async () => {
    const f = vi.fn()
    global.fetch = f as unknown as typeof fetch
    expect((await fetchSpendByChannelResult(CREDS, '2026-12-11', '2026-12-01')).ok).toBe(false)
    expect((await fetchSpendByChannelResult(CREDS, "2026-12-01' OR 1=1", '2026-12-11')).ok).toBe(false)
    expect(f).not.toHaveBeenCalled()
    global.fetch = mockFetchSequence(tokenOk, () => new Response('{"error":{"code":403,"message":"USER_PERMISSION_DENIED"}}', { status: 403 })) as unknown as typeof fetch
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const out = await fetchSpendByChannelResult(CREDS, '2026-12-01', '2026-12-11')
    expect(out.ok === false && [out.status, out.reason.includes('USER_PERMISSION_DENIED')]).toEqual([403, true])
  })
})
