/**
 * comment-autoreply-config and the auto-answer mode.
 *
 * The mode decides whether the machine sends messages to real customers, so:
 * a value that is not one of the three modes is refused, a missing value never
 * changes what is stored, a row from before the column existed reads as off,
 * and only the admin tier may turn it on (anyone who may save the form may
 * turn it off).
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/auth/client-access', () => ({ requireDashboardClientAccess: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { requireDashboardClientAccess } from '@/lib/auth/client-access'
import { GET, PATCH } from '../route'

const CLIENT = 'client-test'
const params = { params: Promise.resolve({ id: CLIENT }) }

type Row = Record<string, unknown>
let stored: Row | null
const upserts: Row[] = []
/** True = the database has no auto_answer_mode column yet: any upsert that names it fails. */
let missingColumn: boolean
/** What the published-catalog table answers: rows, or an error. */
let catalog: { rows: Row[]; error: { message: string } | null }

function configTable() {
  let pending: Row | null = null
  const q = {
    select: () => q,
    eq: () => q,
    upsert: (row: Row) => { pending = row; upserts.push(row); return q },
    maybeSingle: () => Promise.resolve({ data: stored, error: null }),
    single: () => {
      if (pending && missingColumn && 'auto_answer_mode' in pending) {
        return Promise.resolve({ data: null, error: { message: "Could not find the 'auto_answer_mode' column of 'social_comment_config' in the schema cache" } })
      }
      stored = { ...(stored ?? {}), ...(pending ?? {}) }
      return Promise.resolve({ data: stored, error: null })
    },
  }
  return q
}

function catalogTable() {
  const q = {
    select: () => q,
    eq: () => q,
    limit: () => Promise.resolve({ data: catalog.error ? null : catalog.rows, error: catalog.error }),
  }
  return q
}

function patch(body: Row) {
  return PATCH(
    new NextRequest(`http://localhost/api/clients/${CLIENT}/comment-autoreply-config`, {
      method: 'PATCH', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' },
    }),
    params,
  )
}

const get = () => GET(new NextRequest(`http://localhost/api/clients/${CLIENT}/comment-autoreply-config`), params)

const FORM = { enabled: true, fb_page_id: '123', lookback_days: 7, max_replies_per_run: 20 }

/** Who is calling. `admin` is our own staff; the other two are a client's own accounts. */
function callerIs(tier: 'admin' | 'paid_client' | 'self_serve'): void {
  vi.mocked(requireDashboardClientAccess).mockResolvedValue({
    ok: true,
    user: { email: 'someone@example.test' },
    role: tier === 'admin' ? 'admin' : 'client-viewer',
    tier,
    allowedClientId: tier === 'admin' ? null : CLIENT,
  } as never)
}

beforeEach(() => {
  vi.clearAllMocks()
  stored = null
  upserts.length = 0
  missingColumn = false
  catalog = { rows: [{ version: 3 }], error: null }
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    if (table === 'social_comment_config') return configTable() as never
    if (table === 'tour_catalog_published') return catalogTable() as never
    throw new Error(`unexpected table ${table}`)
  })
  callerIs('admin')
})

describe('GET', () => {
  it('a client with no configuration yet is off', async () => {
    expect((await (await get()).json()).config).toMatchObject({ client_id: CLIENT, enabled: false, auto_answer_mode: 'off' })
  })

  it('a row saved before the column existed is off', async () => {
    stored = { client_id: CLIENT, enabled: true, fb_page_id: '123' }
    expect((await (await get()).json()).config).toMatchObject({ enabled: true, auto_answer_mode: 'off' })
  })

  it('a stored mode is returned as it is; anything unknown reads as off', async () => {
    stored = { client_id: CLIENT, auto_answer_mode: 'live' }
    expect((await (await get()).json()).config.auto_answer_mode).toBe('live')
    stored = { client_id: CLIENT, auto_answer_mode: 'dry_run' }
    expect((await (await get()).json()).config.auto_answer_mode).toBe('dry_run')
    stored = { client_id: CLIENT, auto_answer_mode: 'yes please' }
    expect((await (await get()).json()).config.auto_answer_mode).toBe('off')
  })

  it('says whether the client has a published catalog to answer from', async () => {
    expect((await (await get()).json()).tour_catalog_published).toBe(true)
    catalog = { rows: [], error: null }
    expect((await (await get()).json()).tour_catalog_published).toBe(false)
  })

  it('says nothing (null) when the catalog could not be read, rather than "no catalog"', async () => {
    catalog = { rows: [], error: { message: 'read failed' } }
    const body = await (await get()).json()
    expect(body.tour_catalog_published).toBeNull()
    expect(body.config.auto_answer_mode).toBe('off')
  })
})

describe('PATCH', () => {
  it.each(['off', 'dry_run', 'live'])('saves %s', async (mode) => {
    const res = await patch({ ...FORM, auto_answer_mode: mode })
    expect(res.status).toBe(200)
    expect(upserts).toHaveLength(1)
    expect(upserts[0]).toMatchObject({ client_id: CLIENT, auto_answer_mode: mode })
    expect((await res.json()).config.auto_answer_mode).toBe(mode)
  })

  it.each(['on', 'LIVE', '', true, 1, null, ['live'], { mode: 'live' }])('refuses %j and saves nothing', async (mode) => {
    const res = await patch({ ...FORM, auto_answer_mode: mode })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/auto_answer_mode/)
    expect(upserts).toEqual([])
  })

  it('a save that does not mention the mode leaves the stored mode alone', async () => {
    stored = { client_id: CLIENT, auto_answer_mode: 'live' }
    const res = await patch(FORM)
    expect(res.status).toBe(200)
    expect(upserts).toHaveLength(1)
    expect('auto_answer_mode' in upserts[0]).toBe(false)
    expect(stored).toMatchObject({ auto_answer_mode: 'live' })
  })

  it('still refuses to enable with no Page id', async () => {
    const res = await patch({ enabled: true, fb_page_id: ' ', auto_answer_mode: 'off' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/fb_page_id/)
    expect(upserts).toEqual([])
  })

  it('before the column exists: saving "off" still saves the rest of the form', async () => {
    missingColumn = true
    const res = await patch({ ...FORM, auto_answer_mode: 'off' })
    expect(res.status).toBe(200)
    expect(upserts).toHaveLength(2)
    expect('auto_answer_mode' in upserts[1]).toBe(false)
    expect(stored).toMatchObject({ enabled: true, fb_page_id: '123' })
  })

  it('"off" that could not be written while the stored mode is still on is an error, never a quiet success', async () => {
    // The database rejects the column by name (a stale schema cache) but the row really is live.
    missingColumn = true
    stored = { client_id: CLIENT, auto_answer_mode: 'live' }
    const res = await patch({ ...FORM, auto_answer_mode: 'off' })
    expect(res.status).toBe(500)
    expect((await res.json()).error).toMatch(/Could not switch auto-answer off/)
    expect(stored).toMatchObject({ auto_answer_mode: 'live' })
  })

  it('before the column exists: turning it on fails loudly instead of pretending', async () => {
    missingColumn = true
    for (const mode of ['dry_run', 'live']) {
      upserts.length = 0
      const res = await patch({ ...FORM, auto_answer_mode: mode })
      expect(res.status).toBe(500)
      expect(upserts).toHaveLength(1)
      expect((await res.json()).error).toMatch(/auto_answer_mode/)
    }
    expect(stored).toBeNull()
  })
})

describe.each(['paid_client', 'self_serve'] as const)('PATCH by a client-tier account (%s)', (tier) => {
  beforeEach(() => callerIs(tier))

  it.each(['dry_run', 'live'])('may not turn auto-answer to %s: 403 and nothing is saved', async (mode) => {
    stored = { client_id: CLIENT, enabled: true, fb_page_id: '123', auto_answer_mode: 'off' }
    const res = await patch({ ...FORM, auto_answer_mode: mode })
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/Magic Engine 内部人员/)
    expect(upserts).toEqual([])
    expect(stored).toMatchObject({ auto_answer_mode: 'off' })
  })

  it('may not turn it on for a client that has no configuration yet either', async () => {
    const res = await patch({ ...FORM, auto_answer_mode: 'live' })
    expect(res.status).toBe(403)
    expect(upserts).toEqual([])
    expect(stored).toBeNull()
  })

  it('may not move it from dry run to live', async () => {
    stored = { client_id: CLIENT, auto_answer_mode: 'dry_run' }
    const res = await patch({ ...FORM, auto_answer_mode: 'live' })
    expect(res.status).toBe(403)
    expect(upserts).toEqual([])
    expect(stored).toMatchObject({ auto_answer_mode: 'dry_run' })
  })

  it.each(['dry_run', 'live'])('may turn it off when it is %s', async (was) => {
    stored = { client_id: CLIENT, auto_answer_mode: was }
    const res = await patch({ ...FORM, auto_answer_mode: 'off' })
    expect(res.status).toBe(200)
    expect(upserts[0]).toMatchObject({ auto_answer_mode: 'off' })
    expect(stored).toMatchObject({ auto_answer_mode: 'off' })
  })

  it('may save the rest of the form while it is on: the mode is left exactly as stored, not rewritten', async () => {
    stored = { client_id: CLIENT, enabled: true, fb_page_id: '123', auto_answer_mode: 'live', lookback_days: 7 }
    // The form always sends the mode it was loaded with.
    const res = await patch({ ...FORM, lookback_days: 14, auto_answer_mode: 'live' })
    expect(res.status).toBe(200)
    expect(upserts).toHaveLength(1)
    expect('auto_answer_mode' in upserts[0]).toBe(false)
    expect(stored).toMatchObject({ auto_answer_mode: 'live', lookback_days: 14 })
  })

  it('may save a form that does not mention the mode', async () => {
    stored = { client_id: CLIENT, auto_answer_mode: 'live' }
    const res = await patch(FORM)
    expect(res.status).toBe(200)
    expect(stored).toMatchObject({ auto_answer_mode: 'live' })
  })
})
