/**
 * Google grant storage: written only to the encrypted platform_oauth_connections
 * table; google_oauth_tokens (plaintext) is never written, and is read only
 * while GOOGLE_OAUTH_LEGACY_READ is not 'off'.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Call { table: string; op: string; row?: unknown; filters: Array<[string, unknown]> }

const db = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; row?: unknown; filters: Array<[string, unknown]> }>,
  results: {} as Record<string, { data?: unknown; error?: { message: string } | null }>,
  getValidTokenForConnection: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const call: Call = { table, op: 'select', filters: [] }
      db.calls.push(call)
      const settle = () => Promise.resolve({ data: null, error: null, ...db.results[`${table}.${call.op}`] })
      const chain: Record<string, unknown> = {}
      for (const op of ['upsert', 'update', 'insert', 'delete']) {
        chain[op] = (row: unknown) => { call.op = op; call.row = row; return chain }
      }
      for (const filter of ['eq', 'neq']) {
        chain[filter] = (column: string, value: unknown) => { call.filters.push([`${filter}:${column}`, value]); return chain }
      }
      for (const pass of ['select', 'order', 'limit']) chain[pass] = () => chain
      chain.single = settle
      chain.maybeSingle = settle
      chain.then = (resolve: (v: unknown) => unknown) => settle().then(resolve)
      return chain
    },
  },
}))

vi.mock('@/lib/platform-oauth/token-manager', () => ({
  getValidTokenForConnection: db.getValidTokenForConnection,
}))

vi.mock('@/lib/platform-oauth/vocabulary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform-oauth/vocabulary')>()),
  encryptToken: (s: string) => `enc:${s}`,
}))

import { getConnectedGoogleEmail, getValidAccessToken, storeTokens } from '../client'

const CLIENT = '11111111-2222-3333-4444-555555555555'
const TOKENS = { access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600, scope: 'a b' }
const legacyRow = (expiry: number) => ({
  data: { access_token: 'legacy-access', refresh_token: 'legacy-refresh', token_expiry: new Date(expiry).toISOString() },
})
const writes = (table: string) => db.calls.filter((c) => c.table === table && c.op !== 'select')

beforeEach(() => {
  db.calls.length = 0
  db.results = {}
  db.getValidTokenForConnection.mockReset()
  delete process.env.GOOGLE_OAUTH_LEGACY_READ
  process.env.GOOGLE_CLIENT_SECRET = 'secret'
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env.GOOGLE_OAUTH_LEGACY_READ
})

describe('storeTokens', () => {
  it('writes only the encrypted table and never the legacy one', async () => {
    await storeTokens(CLIENT, TOKENS, 'owner@example.com')

    expect(db.calls.some((c) => c.table === 'google_oauth_tokens')).toBe(false)
    const upsert = writes('platform_oauth_connections').find((c) => c.op === 'upsert')
    expect(upsert?.row).toMatchObject({
      provider: 'google_gsc',
      account_id: 'owner@example.com',
      access_token_enc: 'enc:access-1',
      refresh_token_enc: 'enc:refresh-1',
      status: 'active',
      error_message: null,
    })
    expect(JSON.stringify(upsert?.row)).not.toContain('"access-1"')
  })

  it('retires only the other Google accounts of this client', async () => {
    await storeTokens(CLIENT, TOKENS, 'owner@example.com')

    const retire = writes('platform_oauth_connections').find((c) => c.op === 'update')
    expect(retire?.row).toMatchObject({ status: 'revoked' })
    expect(retire?.filters).toEqual([
      ['eq:client_id', CLIENT],
      ['eq:provider', 'google_gsc'],
      ['eq:purpose', 'legacy'],
      ['neq:account_id', 'owner@example.com'],
    ])
  })

  it('keeps the stored refresh token when Google omits one', async () => {
    db.results['platform_oauth_connections.select'] = { data: { refresh_token_enc: 'enc:previous' } }

    await storeTokens(CLIENT, { ...TOKENS, refresh_token: undefined }, 'owner@example.com')

    const upsert = writes('platform_oauth_connections').find((c) => c.op === 'upsert')
    expect(upsert?.row).toMatchObject({ refresh_token_enc: 'enc:previous' })
  })

  it('writes nothing when there is no refresh token anywhere', async () => {
    await expect(storeTokens(CLIENT, { ...TOKENS, refresh_token: undefined }, null)).rejects.toThrow('no refresh token')
    expect(writes('platform_oauth_connections')).toHaveLength(0)
  })

  it('does not retire other grants when the new one failed to save', async () => {
    db.results['platform_oauth_connections.upsert'] = { error: { message: 'down' } }

    await expect(storeTokens(CLIENT, TOKENS, 'owner@example.com')).rejects.toThrow('down')
    expect(writes('platform_oauth_connections').some((c) => c.op === 'update')).toBe(false)
  })
})

describe('getValidAccessToken', () => {
  const grant = { data: { id: 'conn-1', account_id: 'owner@example.com' } }

  it('uses the encrypted grant without touching the legacy table', async () => {
    db.results['platform_oauth_connections.select'] = grant
    db.getValidTokenForConnection.mockResolvedValue('encrypted-access')

    await expect(getValidAccessToken(CLIENT, { forceRefresh: true })).resolves.toBe('encrypted-access')
    expect(db.getValidTokenForConnection).toHaveBeenCalledWith('conn-1', { forceRefresh: true })
    expect(db.calls.some((c) => c.table === 'google_oauth_tokens')).toBe(false)
  })

  it('falls back to the legacy row while the switch is on, and writes nothing', async () => {
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() - 1000)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ access_token: 'refreshed', expires_in: 3600 }) }))

    await expect(getValidAccessToken(CLIENT)).resolves.toBe('refreshed')
    expect(writes('google_oauth_tokens')).toHaveLength(0)
    expect(writes('platform_oauth_connections')).toHaveLength(0)
  })

  it('falls back when the encrypted grant cannot be refreshed, so nobody is cut off mid-migration', async () => {
    db.results['platform_oauth_connections.select'] = grant
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() + 3_600_000)
    db.getValidTokenForConnection.mockRejectedValue(new Error('invalid_grant'))

    await expect(getValidAccessToken(CLIENT)).resolves.toBe('legacy-access')
  })

  it.each(['off', ' OFF '])('never reads the legacy table when the switch is %j', async (value) => {
    process.env.GOOGLE_OAUTH_LEGACY_READ = value
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() + 3_600_000)

    await expect(getValidAccessToken(CLIENT)).resolves.toBeNull()
    await expect(getConnectedGoogleEmail(CLIENT)).resolves.toBeNull()
    expect(db.calls.some((c) => c.table === 'google_oauth_tokens')).toBe(false)
  })
})

describe('getConnectedGoogleEmail', () => {
  it('returns the encrypted grant email, and nothing when the account id is only the client id', async () => {
    db.results['platform_oauth_connections.select'] = { data: { id: 'c', account_id: 'owner@example.com' } }
    await expect(getConnectedGoogleEmail(CLIENT)).resolves.toBe('owner@example.com')

    db.results['platform_oauth_connections.select'] = { data: { id: 'c', account_id: CLIENT } }
    await expect(getConnectedGoogleEmail(CLIENT)).resolves.toBeNull()
  })
})
