/**
 * Google grant storage: written only to the encrypted platform_oauth_connections
 * table; google_oauth_tokens (plaintext) is never written, and is read only
 * while GOOGLE_OAUTH_LEGACY_READ is not 'off'.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Call { table: string; op: string; row?: unknown; opts?: unknown; filters: Array<[string, unknown]> }

const db = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; op: string; row?: unknown; opts?: unknown; filters: Array<[string, unknown]> }>,
  results: {} as Record<string, { data?: unknown; error?: { message: string } | null }>,
  queues: {} as Record<string, Array<{ data?: unknown; error?: { message: string } | null }>>,
  getValidTokenForConnection: vi.fn(),
}))

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const call: Call = { table, op: 'select', filters: [] }
      db.calls.push(call)
      const settle = () => {
        const key = `${table}.${call.op}`
        return Promise.resolve({ data: null, error: null, ...(db.queues[key]?.shift() ?? db.results[key]) })
      }
      const chain: Record<string, unknown> = {}
      for (const op of ['upsert', 'update', 'insert', 'delete']) {
        chain[op] = (row: unknown, opts?: unknown) => { call.op = op; call.row = row; call.opts = opts; return chain }
      }
      for (const filter of ['eq', 'neq']) {
        chain[filter] = (column: string, value: unknown) => { call.filters.push([`${filter}:${column}`, value]); return chain }
      }
      for (const pass of ['select', 'limit']) chain[pass] = () => chain
      chain.order = (column: string, opts: { ascending: boolean }) => {
        call.filters.push([`order:${column}`, opts.ascending]); return chain
      }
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
  data: {
    access_token: 'legacy-access', refresh_token: 'legacy-refresh',
    token_expiry: new Date(expiry).toISOString(), google_email: 'owner@example.com',
  },
})
const grant = { data: { id: 'conn-1', account_id: 'owner@example.com', status: 'active' } }
const filtersOf = (table: string) => db.calls.filter((c) => c.table === table).map((c) => c.filters)
const writes = (table: string) => db.calls.filter((c) => c.table === table && c.op !== 'select')

beforeEach(() => {
  db.calls.length = 0
  db.results = {}
  db.queues = {}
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

  it('never revokes another grant, and stamps the consent time so the latest one wins', async () => {
    await storeTokens(CLIENT, TOKENS, 'owner@example.com')

    const calls = writes('platform_oauth_connections')
    expect(calls.map((c) => c.op)).toEqual(['upsert'])
    expect(calls[0].opts).toEqual({ onConflict: 'client_id,provider,account_id' })
    expect(calls[0].row).toMatchObject({ client_id: CLIENT, created_at: expect.any(String) })
  })

  it('keeps the stored refresh token when Google omits one', async () => {
    db.results['platform_oauth_connections.select'] = { data: { refresh_token_enc: 'enc:previous' } }

    await storeTokens(CLIENT, { ...TOKENS, refresh_token: undefined }, 'owner@example.com')

    const upsert = writes('platform_oauth_connections').find((c) => c.op === 'upsert')
    expect(upsert?.row).toMatchObject({ refresh_token_enc: 'enc:previous' })
    expect(filtersOf('platform_oauth_connections')[0]).toEqual([
      ['eq:client_id', CLIENT],
      ['eq:provider', 'google_gsc'],
      ['eq:account_id', 'owner@example.com'],
      ['eq:status', 'active'],
    ])
  })

  it('writes nothing when there is no refresh token anywhere', async () => {
    await expect(storeTokens(CLIENT, { ...TOKENS, refresh_token: undefined }, null)).rejects.toThrow('no refresh token')
    expect(writes('platform_oauth_connections')).toHaveLength(0)
  })

  it('surfaces a failed write', async () => {
    db.results['platform_oauth_connections.upsert'] = { error: { message: 'down' } }

    await expect(storeTokens(CLIENT, TOKENS, 'owner@example.com')).rejects.toThrow('down')
  })
})

describe('getValidAccessToken', () => {

  it('uses the encrypted grant without touching the legacy table', async () => {
    db.results['platform_oauth_connections.select'] = grant
    db.getValidTokenForConnection.mockResolvedValue('encrypted-access')

    await expect(getValidAccessToken(CLIENT, { forceRefresh: true })).resolves.toBe('encrypted-access')
    expect(db.getValidTokenForConnection).toHaveBeenCalledWith('conn-1', { forceRefresh: true })
    expect(db.calls.some((c) => c.table === 'google_oauth_tokens')).toBe(false)
    expect(filtersOf('platform_oauth_connections')).toEqual([[
      ['eq:client_id', CLIENT],
      ['eq:provider', 'google_gsc'],
      ['eq:purpose', 'legacy'],
      ['eq:status', 'active'],
      ['order:created_at', false],
    ]])
  })

  it('reads the legacy row of this client only', async () => {
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() + 3_600_000)

    await expect(getValidAccessToken(CLIENT)).resolves.toBe('legacy-access')
    expect(filtersOf('google_oauth_tokens')).toEqual([[['eq:client_id', CLIENT]]])
  })

  it.each([
    ['moved to another Google account', { account_id: 'other@example.com', status: 'error' }],
    ['disconnected', { account_id: 'owner@example.com', status: 'revoked' }],
  ])('does not bring the frozen legacy grant back after the client %s', async (_label, row) => {
    db.queues['platform_oauth_connections.select'] = [{}, {}, { data: { id: 'c', ...row } }]
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() + 3_600_000)

    await expect(getValidAccessToken(CLIENT)).resolves.toBeNull()
  })

  it('does not fall back when the grant lookup itself failed', async () => {
    db.results['platform_oauth_connections.select'] = { error: { message: 'down' } }
    db.results['google_oauth_tokens.select'] = legacyRow(Date.now() + 3_600_000)

    await expect(getValidAccessToken(CLIENT)).resolves.toBeNull()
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
    db.results['platform_oauth_connections.select'] = grant
    await expect(getConnectedGoogleEmail(CLIENT)).resolves.toBe('owner@example.com')

    db.results['platform_oauth_connections.select'] = { data: { id: 'c', account_id: CLIENT } }
    await expect(getConnectedGoogleEmail(CLIENT)).resolves.toBeNull()
  })
})
