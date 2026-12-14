/**
 * GET /api/workbench/today and its reconciliation preview — global admins only.
 *
 * The today view lists every client's pending work (client names included).
 * Middleware already keeps client-scoped demo admins (DEMO_ADMINS) off the
 * /dashboard/today page, but it does not cover /api/*, so the endpoint itself
 * has to refuse them. Real guards run here; only the session and the to-do
 * loader are replaced, so the test proves the to-do data is never loaded for a
 * caller who is turned away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  email: null as string | null,
  loadTodoCounts: vi.fn(),
}))

vi.mock('@/lib/auth/require-session', () => ({
  requireSession: async () =>
    h.email ? { ok: true, user: { id: 'u', email: h.email } } : { ok: false, status: 401, error: 'Unauthorized' },
}))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/pm-todo/daily-todo', () => ({
  loadTodoCounts: h.loadTodoCounts,
  buildTodoView: () => ({ routedToDev: 0, cronFailures24h: 0 }),
  routedElsewhereNote: () => null,
  DEV_DEBT_URL: 'https://example.test/dev-debt',
  nzWeekday: () => 1,
  DAY_THEMES: {},
  ZH_DAYS: {},
}))

import { GET as todayGET } from '../route'
import { GET as previewGET } from '../reconciliation-preview/route'

const ENV = ['ADMIN_EMAILS', 'ADMIN_EMAIL_DOMAIN', 'DEMO_ADMINS', 'CLIENT_VIEWERS'] as const
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV) { saved[k] = process.env[k]; delete process.env[k] }
  process.env.ADMIN_EMAILS = 'fde@magiclab.test'
  process.env.DEMO_ADMINS = 'demo@x.test:aaaaaaaa-0000-0000-0000-000000000001'
  h.email = null
  h.loadTodoCounts.mockReset().mockResolvedValue({})
})
afterEach(() => {
  for (const k of ENV) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k] }
})

describe('GET /api/workbench/today', () => {
  it('no session → 401, to-do data never loaded', async () => {
    expect((await todayGET()).status).toBe(401)
    expect(h.loadTodoCounts).not.toHaveBeenCalled()
  })

  it('signed-in non-admin → 403, to-do data never loaded', async () => {
    h.email = 'stranger@customer.test'
    expect((await todayGET()).status).toBe(403)
    expect(h.loadTodoCounts).not.toHaveBeenCalled()
  })

  it('client-scoped demo admin → 403, every-client to-do data never loaded', async () => {
    h.email = 'demo@x.test'
    expect((await todayGET()).status).toBe(403)
    expect(h.loadTodoCounts).not.toHaveBeenCalled()
  })

  it('global admin → 200 and the to-do data is loaded', async () => {
    h.email = 'fde@magiclab.test'
    expect((await todayGET()).status).toBe(200)
    expect(h.loadTodoCounts).toHaveBeenCalledTimes(1)
  })
})

describe('GET /api/workbench/today/reconciliation-preview (same gate as today)', () => {
  it('client-scoped demo admin → 403', async () => {
    h.email = 'demo@x.test'
    expect((await previewGET()).status).toBe(403)
  })

  it('global admin → 200', async () => {
    h.email = 'fde@magiclab.test'
    expect((await previewGET()).status).toBe(200)
  })
})
