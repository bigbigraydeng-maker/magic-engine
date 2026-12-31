/**
 * Google OAuth 2.0 utilities — token lifecycle for GSC / GA4 / Google Ads.
 *
 * Flow:
 *   1. buildState(clientId)  → sign a short-lived HMAC state token
 *   2. buildAuthUrl(state, redirectUri)  → redirect user to Google
 *   3. exchangeCode(code, redirectUri)  → get access_token + refresh_token
 *   4. storeTokens(clientId, tokens, email)  → upsert encrypted platform_oauth_connections row
 *   5. getValidAccessToken(clientId)  → auto-refresh if near expiry
 */

import { createHmac } from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { getValidTokenForConnection } from '@/lib/platform-oauth/token-manager'
import { CONNECTION_STATUS, PLATFORM_PROVIDERS, encryptToken } from '@/lib/platform-oauth/vocabulary'

// ─── Constants ────────────────────────────────────────────────────────────────

const GOOGLE_AUTH_URL  = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL     = 'https://openidconnect.googleapis.com/v1/userinfo'

const STATE_TTL_MS     = 10 * 60 * 1000  // 10 minutes
const TOKEN_BUFFER_MS  =  5 * 60 * 1000  // refresh 5 min before expiry

export const GSC_SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'email',
]

export const GA4_SCOPE = 'https://www.googleapis.com/auth/analytics.readonly'

/**
 * P14.B.7: Google Indexing API scope.
 * Requires Google Search Console property ownership.
 * Added to COMBINED_GOOGLE_SCOPES so new authorizations include it automatically.
 * Existing tokens without this scope will receive 403 → route returns NEEDS_REAUTH.
 */
export const INDEXING_SCOPE = 'https://www.googleapis.com/auth/indexing'

/**
 * Google Business Profile 管理权限（读写商家档案 / 发帖）。
 * 合到 COMBINED_GOOGLE_SCOPES：客户老板一次点完覆盖商家页 + GSC + GA4 + Indexing，
 * 不用再来第二次；`/api/auth/google/callback` 检查 token.scope 是否包含这个，
 * 是就顺手把 platform_oauth_connections.google_gbp + client_connectors.gbp
 * 一起写好（见 lib/gbp/oauth-persist.ts）。老的 `/api/auth/google/gbp/start`
 * 单独入口保留兼容，走的是同一个 helper。
 */
export const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage'

/**
 * 只读 Google 表格权限（2026-09-13，CTS CAPI 项目）。
 *
 * 这套客户没有配置任何 Google 服务账号（`GOOGLE_SERVICE_ACCOUNT_CREDENTIALS`
 * 在生产环境里根本不存在，PM 实测确认过）——所以读表格不能走服务账号那条路，
 * 只能走这里：客户本来就用自己的 Google 账号连过一次 GSC/GA4（见
 * `google_oauth_tokens`），这次只是给同一个连接多要一个权限，不需要另建
 * 任何新的授权身份。
 */
export const SHEETS_READONLY_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'

/**
 * 读写 Google 表格（2026-09-24，线索分流回写客户表格）。
 *
 * 比 `SHEETS_READONLY_SCOPE` 多的只有「能往表里追加行」。ME 往客户表格里
 * **只 append、不改也不删**（见 `lib/google-sheets/client.ts::appendSheetValues`），
 * 但 Google 没有「只允许追加」的更小权限，只能要完整的 spreadsheets。
 *
 * 🔴 已经连过的客户**不会自动拿到它** —— `google_oauth_tokens.scopes` 里存的是
 *    上次同意时 Google 实际批准的清单，拿旧 token 调写接口会被判 403。
 *    客户（或 PM）必须重新走一次 `/api/auth/google/connect` 才会在同意页上
 *    看到这个新权限。写表格失败时会下发人工待办点名这件事，不会静默。
 */
export const SHEETS_RW_SCOPE = 'https://www.googleapis.com/auth/spreadsheets'

/**
 * Combined scopes for the recommended "connect Google" flow —
 * grants GBP + GSC + GA4 + Indexing + Sheets in one consent (2026-09-07 铁律 3
 * "遇卡点必自动化"：从两次 OAuth 点击合并成一次，见 PR grant-permissions-fix).
 *
 * 🔴 加了新 scope 之后，**已经连过的客户不会自动拿到它**——`google_oauth_tokens`
 *    里存的是上次同意时 Google 实际批准的 scope 列表，服务端拿旧 token 去调
 *    新权限的 API 会被 Google 判 403。客户必须重新走一次 `/api/auth/google/connect`
 *    才会在 Google 的同意页面上看到新权限、批准后才写得进新 token。
 */
export const COMBINED_GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/webmasters.readonly',
  'https://www.googleapis.com/auth/analytics.readonly',
  INDEXING_SCOPE,
  GBP_SCOPE,
  // 读写版覆盖只读版（Google 认的是「读写」这一条，不需要两条都列）。
  SHEETS_RW_SCOPE,
  'email',
]

// ─── Types ────────────────────────────────────────────────────────────────────

interface RawTokenResponse {
  access_token: string
  refresh_token?: string
  expires_in: number
  scope: string
}

interface TokenRow {
  access_token: string
  refresh_token: string | null
  token_expiry: string
  google_email: string | null
}

// ─── State helpers (HMAC-signed, 10-min TTL) ──────────────────────────────────

function clientSecret(): string {
  const s = process.env.GOOGLE_CLIENT_SECRET
  if (!s) throw new Error('GOOGLE_CLIENT_SECRET not configured')
  return s
}

/**
 * 'admin'   → FDE 后台发起，回调落地 settings 页
 * 'connect' → 公网无登录客户自助页 /connect/[clientId]
 * 'wizard'  → $990 自助新手引导向导，回调必须落回向导本身，不能落到 settings 页
 *             (板桥 2026-08-11 复审：落错地方会把客户送进一个他看不懂的 FDE 内部页面)
 */
export type OAuthFlow = 'admin' | 'connect' | 'wizard'

export interface VerifiedState {
  clientId: string
  flow: OAuthFlow
}

export function buildState(clientId: string, flow: OAuthFlow = 'admin'): string {
  const payload = Buffer.from(
    JSON.stringify({ clientId, flow, exp: Date.now() + STATE_TTL_MS }),
  ).toString('base64url')
  const sig = createHmac('sha256', clientSecret()).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifyState(state: string): VerifiedState | null {
  const dot = state.lastIndexOf('.')
  if (dot === -1) return null
  const payload = state.slice(0, dot)
  const sig     = state.slice(dot + 1)
  const expected = createHmac('sha256', clientSecret()).update(payload).digest('base64url')
  if (sig !== expected) return null
  try {
    const data = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as { clientId: string; flow?: string; exp: number }
    if (Date.now() > data.exp) return null
    const flow: OAuthFlow =
      data.flow === 'connect' ? 'connect' : data.flow === 'wizard' ? 'wizard' : 'admin'
    return { clientId: data.clientId, flow }
  } catch {
    return null
  }
}

// ─── OAuth URL ────────────────────────────────────────────────────────────────

export function buildAuthUrl(
  state: string,
  redirectUri: string,
  scopes: string[] = GSC_SCOPES,
): string {
  const params = new URLSearchParams({
    client_id:     process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri:  redirectUri,
    response_type: 'code',
    scope:         scopes.join(' '),
    access_type:   'offline',
    prompt:        'consent',   // always return refresh_token
    state,
  })
  return `${GOOGLE_AUTH_URL}?${params.toString()}`
}

// ─── Token exchange ───────────────────────────────────────────────────────────

export async function exchangeCode(
  code: string,
  redirectUri: string,
): Promise<RawTokenResponse> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id:     process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: clientSecret(),
      redirect_uri:  redirectUri,
      grant_type:    'authorization_code',
    }),
  })
  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Token exchange failed (${res.status}): ${body}`)
  }
  return res.json() as Promise<RawTokenResponse>
}

// ─── User info ────────────────────────────────────────────────────────────────

export async function fetchGoogleEmail(accessToken: string): Promise<string | null> {
  try {
    const res = await fetch(USERINFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (!res.ok) return null
    const data = await res.json() as { email?: string }
    return data.email ?? null
  } catch {
    return null
  }
}

// ─── Token storage ────────────────────────────────────────────────────────────
//
// The only store for the combined Google grant is the encrypted
// platform_oauth_connections row (provider='google_gsc'). google_oauth_tokens
// holds plaintext tokens: it is never written again, and it is read only while
// the migration fallback below is on.

const GRANT_PROVIDER = PLATFORM_PROVIDERS.GOOGLE_GSC

/**
 * Migration fallback: read google_oauth_tokens when the encrypted grant cannot
 * produce a token. Set GOOGLE_OAUTH_LEGACY_READ=off once the backfill has been
 * confirmed; unset or any other value keeps the fallback on.
 */
export function isLegacyTokenReadEnabled(): boolean {
  return process.env.GOOGLE_OAUTH_LEGACY_READ?.trim().toLowerCase() !== 'off'
}

/** A consent without a new refresh_token keeps the one stored for the same Google account. */
async function storedRefreshTokenEnc(clientId: string, accountId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin
    .from('platform_oauth_connections')
    .select('refresh_token_enc')
    .eq('client_id', clientId)
    .eq('provider', GRANT_PROVIDER)
    .eq('account_id', accountId)
    .eq('status', CONNECTION_STATUS.ACTIVE)
    .maybeSingle<{ refresh_token_enc: string }>()
  if (error) {
    throw new Error(`Failed to read the stored refresh token for ${clientId}: ${error.message}`)
  }
  return data?.refresh_token_enc ?? null
}

export async function storeTokens(
  clientId: string,
  tokens: RawTokenResponse,
  googleEmail: string | null,
): Promise<void> {
  const accountId = googleEmail ?? clientId
  const refreshTokenEnc = tokens.refresh_token
    ? encryptToken(tokens.refresh_token)
    : await storedRefreshTokenEnc(clientId, accountId)
  if (!refreshTokenEnc) {
    throw new Error(`Failed to store OAuth tokens for ${clientId}: no refresh token`)
  }

  const now = new Date().toISOString()
  const { error } = await supabaseAdmin
    .from('platform_oauth_connections')
    .upsert(
      {
        client_id:         clientId,
        provider:          GRANT_PROVIDER,
        access_token_enc:  encryptToken(tokens.access_token),
        refresh_token_enc: refreshTokenEnc,
        token_expiry:      new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
        account_id:        accountId,
        display_name:      googleEmail ?? 'Google Search Console',
        scopes:            tokens.scope.split(' '),
        status:            CONNECTION_STATUS.ACTIVE,
        // A fresh code exchange proves the grant works, so connection-health
        // must stop reporting the previous failure.
        last_synced_at:    now,
        error_message:     null,
        updated_at:        now,
        // Stamped on every consent: every reader of this provider takes the
        // newest created_at, so the latest consent wins while earlier grants
        // stay active as they were (a consent never revokes another grant).
        created_at:        now,
      },
      { onConflict: 'client_id,provider,account_id' },
    )
  if (error) {
    throw new Error(`Failed to store OAuth tokens for ${clientId}: ${error.message}`)
  }
}

// ─── Token retrieval + auto-refresh ──────────────────────────────────────────

interface Grant { id: string; account_id: string; status: string }

/**
 * The client's newest grant, in the same order getValidToken() uses. With
 * `activeOnly` false it also sees error / revoked rows.
 * `undefined` = the lookup failed, so nothing may be assumed.
 */
async function newestGrant(clientId: string, activeOnly: boolean): Promise<Grant | null | undefined> {
  let query = supabaseAdmin
    .from('platform_oauth_connections')
    .select('id, account_id, status')
    .eq('client_id', clientId)
    .eq('provider', GRANT_PROVIDER)
    .eq('purpose', 'legacy')
  if (activeOnly) query = query.eq('status', CONNECTION_STATUS.ACTIVE)
  const { data, error } = await query
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle<Grant>()
  if (error) {
    console.warn('[google-oauth] grant lookup failed:', error.message)
    return undefined
  }
  return data ?? null
}

/**
 * The legacy row is frozen, so it may only stand in for the same Google
 * account: never after the client moved to another account or disconnected.
 */
async function legacyMayStandIn(clientId: string, legacyEmail: string | null): Promise<boolean> {
  const latest = (await newestGrant(clientId, true)) || (await newestGrant(clientId, false))
  if (latest === undefined) return false
  if (latest === null) return true
  return latest.status !== CONNECTION_STATUS.REVOKED && latest.account_id === (legacyEmail ?? clientId)
}

async function encryptedAccessToken(
  clientId: string,
  opts?: { forceRefresh?: boolean },
): Promise<string | null> {
  const grant = await newestGrant(clientId, true)
  if (!grant) return null
  try {
    return await getValidTokenForConnection(grant.id, opts)
  } catch (err) {
    console.warn('[google-oauth] refresh failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/** Read-only: a token refreshed from the legacy row is returned but never persisted. */
async function legacyAccessToken(
  clientId: string,
  opts?: { forceRefresh?: boolean },
): Promise<string | null> {
  const { data } = await supabaseAdmin
    .from('google_oauth_tokens')
    .select('access_token, refresh_token, token_expiry, google_email')
    .eq('client_id', clientId)
    .single<TokenRow>()

  if (!data) return null
  if (!(await legacyMayStandIn(clientId, data.google_email))) return null

  const expiresAt = new Date(data.token_expiry).getTime()
  if (!opts?.forceRefresh && Date.now() < expiresAt - TOKEN_BUFFER_MS) {
    return data.access_token
  }

  if (!data.refresh_token) return null

  try {
    return (await doRefresh(data.refresh_token)).access_token
  } catch (err) {
    console.warn('[google-oauth] legacy refresh failed:', err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Return a valid access_token for the client, refreshing if the cached one
 * is near expiry.
 *
 * `opts.forceRefresh` skips the cached-token check and hits the Google
 * refresh endpoint unconditionally. Used by GSC / GA4 clients when they
 * catch a 401 with a cached access_token — Google can invalidate tokens
 * before their nominal expiry, and we saw intermittent 06-27/06-28/06-30
 * cron failures with exactly that shape.
 */
export async function getValidAccessToken(
  clientId: string,
  opts?: { forceRefresh?: boolean },
): Promise<string | null> {
  const token = await encryptedAccessToken(clientId, opts)
  if (token) return token
  if (!isLegacyTokenReadEnabled()) return null
  return legacyAccessToken(clientId, opts)
}

/** Google account shown on the connect page. account_id is the client id when Google gave no email. */
export async function getConnectedGoogleEmail(clientId: string): Promise<string | null> {
  const grant = await newestGrant(clientId, true)
  if (grant) return grant.account_id.includes('@') ? grant.account_id : null
  if (!isLegacyTokenReadEnabled()) return null
  const { data } = await supabaseAdmin
    .from('google_oauth_tokens')
    .select('google_email')
    .eq('client_id', clientId)
    .maybeSingle<{ google_email: string | null }>()
  const email = data?.google_email ?? null
  if (!email || !(await legacyMayStandIn(clientId, email))) return null
  return email
}

async function doRefresh(
  refreshToken: string,
): Promise<{ access_token: string; expires_in: number }> {
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:    'refresh_token',
      refresh_token: refreshToken,
      client_id:     process.env.GOOGLE_CLIENT_ID ?? '',
      client_secret: clientSecret(),
    }),
  })
  if (!res.ok) throw new Error(`Refresh failed: ${res.status}`)
  return res.json() as Promise<{ access_token: string; expires_in: number }>
}
