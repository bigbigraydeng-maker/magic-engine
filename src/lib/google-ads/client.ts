/**
 * Google Ads API client — thin wrapper over Google Ads REST API (v25).
 *
 * P18.B.1: Authentication via OAuth2 Service Account + developer token.
 *
 * Required env vars (all server-side only, never NEXT_PUBLIC_*):
 *   GOOGLE_ADS_DEVELOPER_TOKEN  — developer token from Google Ads Manager account
 *   GOOGLE_ADS_CLIENT_ID        — OAuth2 client ID
 *   GOOGLE_ADS_CLIENT_SECRET    — OAuth2 client secret
 *   GOOGLE_ADS_REFRESH_TOKEN    — long-lived refresh token (from OAuth consent flow)
 *   GOOGLE_ADS_MANAGER_ID       — (optional) MCC / manager account ID (no dashes)
 *
 * Note: All amounts are in micro-units (1 unit = 1,000,000 micro-units).
 *   $1.00 AUD = 1_000_000 micros
 *
 * Reference: https://developers.google.com/google-ads/api/docs/rest/overview
 */

const GOOGLE_ADS_API_BASE = 'https://googleads.googleapis.com/v25'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'

/**
 * Upper bound for one Google request. Without it a stalled connection waits on
 * the runtime default (minutes), and the daily cron runs the Google pull before
 * the Meta safety steps for the same client.
 */
const GOOGLE_ADS_REQUEST_TIMEOUT_MS = 20_000

function failureText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 200)
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface GoogleAdsCampaign {
  id: string
  name: string
  status: 'ENABLED' | 'PAUSED' | 'REMOVED' | 'UNKNOWN'
  biddingStrategyType?: string
  campaignBudget?: {
    amountMicros: string   // budget in micro-units
    deliveryMethod: string
    /** e.g. "customers/123/campaignBudgets/456" — the budget this campaign actually uses. */
    resourceName?: string
  }
}

export interface GoogleAdsKeyword {
  id: string
  adGroupId: string
  text: string
  matchType: 'BROAD' | 'PHRASE' | 'EXACT'
  cpcBidMicros?: string   // keyword-level CPC in micro-units (null if using ad group default)
  status: 'ENABLED' | 'PAUSED' | 'REMOVED'
}

export interface GoogleAdsCreds {
  developerToken: string
  clientId: string
  clientSecret: string
  refreshToken: string
  customerId: string       // 10-digit account ID, no dashes
  managerCustomerId?: string  // MCC account ID, no dashes
}

interface TokenResponse {
  access_token: string
  expires_in:   number
  token_type:   string
}

interface GoogleAdsError {
  error?: {
    code?:    number
    message?: string
    status?:  string
    details?: Array<{ '@type'?: string; errors?: Array<{ message?: string }> }>
  }
}

// ── Auth helpers ──────────────────────────────────────────────────────────────

/**
 * Exchange a refresh token for a short-lived access token.
 * Throws on failure.
 */
export async function getAccessToken(creds: Omit<GoogleAdsCreds, 'customerId' | 'managerCustomerId'>): Promise<string> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    signal: AbortSignal.timeout(GOOGLE_ADS_REQUEST_TIMEOUT_MS),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id:     creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: creds.refreshToken,
      grant_type:    'refresh_token',
    }).toString(),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Google OAuth token refresh failed (${res.status}): ${body.slice(0, 200)}`)
  }

  const json = await res.json() as TokenResponse
  return json.access_token
}

/**
 * Build standard request headers for Google Ads API calls.
 */
function buildHeaders(creds: GoogleAdsCreds, accessToken: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Authorization':         `Bearer ${accessToken}`,
    'developer-token':       creds.developerToken,
    'Content-Type':          'application/json',
  }
  if (creds.managerCustomerId) {
    headers['login-customer-id'] = creds.managerCustomerId
  }
  return headers
}

// ── Campaign operations ───────────────────────────────────────────────────────

/**
 * One-line summary of a Google Ads API error body. The body is pretty-printed
 * JSON and the reason that matters (e.g. `authorizationError:
 * USER_PERMISSION_DENIED`) sits after the generic "caller does not have
 * permission" message, so a plain prefix slice cuts it off. Falls back to the
 * first 300 characters when the body is not that shape.
 */
export function summarizeGoogleAdsError(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: {
        status?: string
        message?: string
        details?: Array<{ errors?: Array<{ errorCode?: Record<string, unknown>; message?: string }> }>
      }
    }
    const err = parsed.error
    if (!err) return body.slice(0, 300)
    const codes = (err.details ?? [])
      .flatMap(d => d.errors ?? [])
      .map(e => {
        const code = Object.entries(e.errorCode ?? {}).map(([k, v]) => `${k}=${String(v)}`).join(',')
        return [code, e.message].filter(Boolean).join(' — ')
      })
      .filter(Boolean)
    return [err.status, err.message, ...codes].filter(Boolean).join(' | ').slice(0, 600)
  } catch {
    return body.slice(0, 300)
  }
}

/**
 * List campaigns for a customer account using Google Ads Query Language (GAQL).
 * Returns up to `limit` campaigns, active/paused only (excludes REMOVED).
 */
export async function listCampaigns(
  creds: GoogleAdsCreds,
  limit: number = 20,
): Promise<GoogleAdsCampaign[]> {
  const accessToken = await getAccessToken(creds)
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/googleAds:search`

  const query = `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.bidding_strategy_type,
      campaign_budget.amount_micros,
      campaign_budget.delivery_method
    FROM campaign
    WHERE campaign.status != 'REMOVED'
    ORDER BY campaign.name ASC
    LIMIT ${limit}
  `.trim()

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({ query }),
    })
  } catch (err) {
    console.error('[google-ads/client] listCampaigns fetch error:', err)
    return []
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] listCampaigns HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return []
  }

  const json = await res.json() as {
    results?: Array<{
      campaign?: { id?: string; name?: string; status?: string; biddingStrategyType?: string }
      campaignBudget?: { amountMicros?: string; deliveryMethod?: string }
    }>
  }

  return (json.results ?? []).map(row => ({
    id:     row.campaign?.id ?? '',
    name:   row.campaign?.name ?? '',
    status: (row.campaign?.status ?? 'UNKNOWN') as GoogleAdsCampaign['status'],
    biddingStrategyType: row.campaign?.biddingStrategyType,
    campaignBudget: row.campaignBudget
      ? {
          amountMicros:   row.campaignBudget.amountMicros ?? '0',
          deliveryMethod: row.campaignBudget.deliveryMethod ?? 'STANDARD',
        }
      : undefined,
  })).filter(c => c.id !== '')
}

/**
 * Fetch a single campaign's details by campaign ID.
 */
export async function getCampaign(
  creds: GoogleAdsCreds,
  campaignId: string,
): Promise<GoogleAdsCampaign | null> {
  const accessToken = await getAccessToken(creds)
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/googleAds:search`

  const query = `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,
      campaign.bidding_strategy_type,
      campaign_budget.amount_micros,
      campaign_budget.delivery_method,
      campaign_budget.resource_name
    FROM campaign
    WHERE campaign.id = ${campaignId}
    LIMIT 1
  `.trim()

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({ query }),
    })
  } catch (err) {
    console.error('[google-ads/client] getCampaign fetch error:', err)
    return null
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] getCampaign HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return null
  }

  const json = await res.json() as {
    results?: Array<{
      campaign?: { id?: string; name?: string; status?: string; biddingStrategyType?: string }
      campaignBudget?: { amountMicros?: string; deliveryMethod?: string; resourceName?: string }
    }>
  }

  const row = json.results?.[0]
  if (!row?.campaign?.id) return null

  return {
    id:     row.campaign.id,
    name:   row.campaign.name ?? '',
    status: (row.campaign.status ?? 'UNKNOWN') as GoogleAdsCampaign['status'],
    biddingStrategyType: row.campaign.biddingStrategyType,
    campaignBudget: row.campaignBudget
      ? {
          amountMicros:   row.campaignBudget.amountMicros ?? '0',
          deliveryMethod: row.campaignBudget.deliveryMethod ?? 'STANDARD',
          resourceName:   row.campaignBudget.resourceName,
        }
      : undefined,
  }
}

/**
 * Enable or pause a campaign.
 * Returns true on success.
 */
export async function setCampaignStatus(
  creds: GoogleAdsCreds,
  campaignId: string,
  status: 'ENABLED' | 'PAUSED',
): Promise<boolean> {
  const accessToken = await getAccessToken(creds)
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/campaigns:mutate`

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({
        operations: [{
          update: {
            resourceName: `customers/${creds.customerId}/campaigns/${campaignId}`,
            status,
          },
          updateMask: 'status',
        }],
      }),
    })
  } catch (err) {
    console.error('[google-ads/client] setCampaignStatus fetch error:', err)
    return false
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] setCampaignStatus HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return false
  }

  return true
}

/**
 * Update a campaign's budget (via shared campaign budget resource).
 * amountMicros: new budget in micro-currency units (e.g. 5000000 = $5.00 AUD).
 * Returns true on success.
 */
export async function setCampaignBudget(
  creds: GoogleAdsCreds,
  budgetResourceName: string,
  amountMicros: number,
): Promise<boolean> {
  const accessToken = await getAccessToken(creds)
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/campaignBudgets:mutate`

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({
        operations: [{
          update: {
            resourceName: budgetResourceName,
            amountMicros: String(Math.round(amountMicros)),
          },
          updateMask: 'amount_micros',
        }],
      }),
    })
  } catch (err) {
    console.error('[google-ads/client] setCampaignBudget fetch error:', err)
    return false
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] setCampaignBudget HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return false
  }

  return true
}

// ── Keyword operations ────────────────────────────────────────────────────────

/**
 * Add a negative keyword to a campaign (broad match by default).
 * Returns the newly created negative keyword's resource name, or null on failure.
 */
export async function addCampaignNegativeKeyword(
  creds: GoogleAdsCreds,
  campaignId: string,
  keywordText: string,
  matchType: 'BROAD' | 'PHRASE' | 'EXACT' = 'BROAD',
): Promise<string | null> {
  const accessToken = await getAccessToken(creds)
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/campaignCriteria:mutate`

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({
        operations: [{
          create: {
            campaign:  `customers/${creds.customerId}/campaigns/${campaignId}`,
            negative:  true,
            keyword: {
              text:      keywordText,
              matchType,
            },
          },
        }],
      }),
    })
  } catch (err) {
    console.error('[google-ads/client] addCampaignNegativeKeyword fetch error:', err)
    return null
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] addCampaignNegativeKeyword HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return null
  }

  const json = await res.json() as {
    results?: Array<{ resourceName?: string }>
  }
  return json.results?.[0]?.resourceName ?? null
}

// ── Account-level insights (for daily cron pullback) ─────────────────────────

export interface GoogleAdsAccountInsights {
  /** Window covered, ISO date (YYYY-MM-DD). */
  period_start: string
  /** Window covered, ISO date (YYYY-MM-DD). */
  period_end: string
  /** Total spend in account currency (post-micro conversion). */
  spend: number
  /** Total impressions. */
  impressions: number
  /** Total clicks. */
  clicks: number
  /** Click-through rate (clicks / impressions). 0 when impressions = 0. */
  ctr: number
  /** Average cost per click in account currency. 0 when clicks = 0. */
  cpc: number
  /** Total conversions across all conversion actions on the account. */
  conversions: number
  /** Cost per conversion in account currency. 0 when conversions = 0. */
  cpa: number
}

/** Outcome of an account-insights pull, with the failure reason kept. */
export type GoogleAdsAccountInsightsResult =
  | { ok: true; insights: GoogleAdsAccountInsights }
  /** `status` is the HTTP status, or null when no response was received. */
  | { ok: false; status: number | null; reason: string }

/**
 * Same pull as fetchAccountInsightsResult, flattened to null on any failure.
 * Kept for callers that only need "did it work". The daily cron uses the
 * Result form so the provider's own error text reaches the run log.
 */
export async function fetchAccountInsights(
  creds: GoogleAdsCreds,
  lookbackDays = 30,
): Promise<GoogleAdsAccountInsights | null> {
  const result = await fetchAccountInsightsResult(creds, lookbackDays)
  return result.ok ? result.insights : null
}

/**
 * Fetch aggregate account-level metrics for the trailing `lookbackDays`-day
 * window from Google Ads. Never throws: a failure comes back as
 * `{ ok: false, status, reason }` so the cron can skip the client without
 * blowing up the whole run AND still record why.
 *
 * Aggregation is done client-side because Google Ads GAQL only emits one row
 * per `segments.date`; we sum the daily rows into a single window total.
 */
export async function fetchAccountInsightsResult(
  creds: GoogleAdsCreds,
  lookbackDays = 30,
): Promise<GoogleAdsAccountInsightsResult> {
  const today = new Date()
  const since = new Date(today)
  since.setUTCDate(today.getUTCDate() - lookbackDays)
  const period_start = since.toISOString().slice(0, 10)
  const period_end = today.toISOString().slice(0, 10)

  let accessToken: string
  try {
    accessToken = await getAccessToken(creds)
  } catch (err) {
    return { ok: false, status: null, reason: `token refresh failed: ${failureText(err)}` }
  }
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/googleAds:search`

  const query = `
    SELECT
      metrics.cost_micros,
      metrics.impressions,
      metrics.clicks,
      metrics.conversions,
      segments.date
    FROM customer
    WHERE segments.date BETWEEN '${period_start}' AND '${period_end}'
  `.trim()

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(GOOGLE_ADS_REQUEST_TIMEOUT_MS),
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({ query }),
    })
  } catch (err) {
    console.error('[google-ads/client] fetchAccountInsights fetch error:', err)
    return { ok: false, status: null, reason: `request failed: ${failureText(err)}` }
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] fetchAccountInsights HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return { ok: false, status: res.status, reason: summarizeGoogleAdsError(body).slice(0, 300) || 'empty error body' }
  }

  const json = (await res.json()) as {
    results?: Array<{
      metrics?: {
        costMicros?: string
        impressions?: string
        clicks?: string
        conversions?: number
      }
    }>
  }

  // Sum daily rows. Google Ads API returns numerics as strings for big ints
  // (cost_micros, impressions, clicks) and as JSON numbers for conversions.
  let spendMicros = 0
  let impressions = 0
  let clicks = 0
  let conversions = 0
  for (const row of json.results ?? []) {
    spendMicros += Number(row.metrics?.costMicros ?? 0)
    impressions += Number(row.metrics?.impressions ?? 0)
    clicks += Number(row.metrics?.clicks ?? 0)
    conversions += Number(row.metrics?.conversions ?? 0)
  }

  const spend = spendMicros / 1_000_000
  const ctr = impressions > 0 ? clicks / impressions : 0
  const cpc = clicks > 0 ? spend / clicks : 0
  const cpa = conversions > 0 ? spend / conversions : 0

  return {
    ok: true,
    insights: {
      period_start,
      period_end,
      spend,
      impressions,
      clicks,
      ctr,
      cpc,
      conversions,
      cpa,
    },
  }
}

// ── Channel spend (for reporting) ────────────────────────────────────────────

/** Spend per campaign channel type over an inclusive date range, in account currency. */
export interface GoogleAdsChannelSpend {
  /** YYYY-MM-DD, inclusive, in the account's own time zone (Google segments.date). */
  from: string
  to: string
  /** customer.currency_code, e.g. "NZD"; null when no row came back to carry it. */
  currency: string | null
  /** Keyed by campaign.advertising_channel_type as Google returns it ("SEARCH", "VIDEO", ...). Rounded to cents. */
  byChannel: Record<string, number>
}

export type GoogleAdsChannelSpendResult =
  | { ok: true; spend: GoogleAdsChannelSpend }
  | { ok: false; status: number | null; reason: string }

/**
 * Fetch spend grouped by campaign advertising channel type over an inclusive
 * date range. Never throws: a failure comes back as `{ ok: false, status,
 * reason }` so callers can skip the client without blowing up the run AND
 * still record why.
 *
 * Aggregation is done client-side because Google Ads GAQL only emits one row
 * per `segments.date`; we sum the daily rows into a single per-channel total.
 */
export async function fetchSpendByChannelResult(
  creds: GoogleAdsCreds,
  from: string,
  to: string,
): Promise<GoogleAdsChannelSpendResult> {
  const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
  if (!DATE_RE.test(from) || !DATE_RE.test(to) || from > to) {
    return { ok: false, status: null, reason: `bad date range ${from}..${to}` }
  }

  let accessToken: string
  try {
    accessToken = await getAccessToken(creds)
  } catch (err) {
    return { ok: false, status: null, reason: `token refresh failed: ${failureText(err)}` }
  }
  const url = `${GOOGLE_ADS_API_BASE}/customers/${creds.customerId}/googleAds:search`

  const query = `
    SELECT
      customer.currency_code,
      campaign.advertising_channel_type,
      metrics.cost_micros,
      segments.date
    FROM campaign
    WHERE segments.date BETWEEN '${from}' AND '${to}'
  `.trim()

  let res: Response
  try {
    res = await fetch(url, {
      method: 'POST',
      signal: AbortSignal.timeout(GOOGLE_ADS_REQUEST_TIMEOUT_MS),
      headers: buildHeaders(creds, accessToken),
      body: JSON.stringify({ query }),
    })
  } catch (err) {
    console.error('[google-ads/client] fetchSpendByChannel fetch error:', err)
    return { ok: false, status: null, reason: `request failed: ${failureText(err)}` }
  }

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    console.error(`[google-ads/client] fetchSpendByChannel HTTP ${res.status}:`, summarizeGoogleAdsError(body))
    return { ok: false, status: res.status, reason: summarizeGoogleAdsError(body).slice(0, 300) || 'empty error body' }
  }

  const json = (await res.json()) as {
    results?: Array<{
      customer?: { currencyCode?: string }
      campaign?: { advertisingChannelType?: string }
      metrics?: { costMicros?: string }
    }>
    nextPageToken?: string
  }

  if (typeof json.nextPageToken === 'string' && json.nextPageToken !== '') {
    return { ok: false, status: null, reason: 'more than one page of rows; not summed' }
  }

  // Sum daily rows per channel. Google Ads API returns cost_micros as a string
  // for big ints.
  const microsByChannel: Record<string, number> = {}
  let currency: string | null = null
  for (const row of json.results ?? []) {
    const channel = row.campaign?.advertisingChannelType || 'UNKNOWN'
    microsByChannel[channel] = (microsByChannel[channel] ?? 0) + Number(row.metrics?.costMicros ?? 0)
    if (currency === null) {
      const code = row.customer?.currencyCode
      if (typeof code === 'string' && code !== '') currency = code
    }
  }

  const byChannel: Record<string, number> = {}
  for (const [channel, micros] of Object.entries(microsByChannel)) {
    byChannel[channel] = Math.round((micros / 1_000_000) * 100) / 100
  }

  return {
    ok: true,
    spend: {
      from,
      to,
      currency,
      byChannel,
    },
  }
}

// ── Env-var credential loader ─────────────────────────────────────────────────

/**
 * Load Google Ads credentials from environment variables.
 * Returns null if any required var is missing (caller should return 424).
 *
 * customerId: the 10-digit Google Ads account ID stored per-client in
 *   the `clients` table column `google_ads_customer_id`.
 */
export function loadGoogleAdsCreds(customerId: string): GoogleAdsCreds | null {
  const developerToken  = process.env.GOOGLE_ADS_DEVELOPER_TOKEN
  const clientId        = process.env.GOOGLE_ADS_CLIENT_ID
  const clientSecret    = process.env.GOOGLE_ADS_CLIENT_SECRET
  const refreshToken    = process.env.GOOGLE_ADS_REFRESH_TOKEN
  const managerCustomerId = process.env.GOOGLE_ADS_MANAGER_ID

  if (!developerToken || !clientId || !clientSecret || !refreshToken) {
    return null
  }

  return {
    developerToken,
    clientId,
    clientSecret,
    refreshToken,
    customerId,
    managerCustomerId: managerCustomerId ?? undefined,
  }
}

// Re-export error type for route use
export type { GoogleAdsError }
