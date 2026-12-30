import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextResponse } from 'next/server'

const guard = vi.fn<() => Promise<NextResponse | null>>(async () => null)
vi.mock('@/lib/auth/require-admin', () => ({ guardGlobalAdmin: () => guard() }))
vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { id: ID, domain: 'a.co.nz' }, error: null }) }),
      }),
    }),
  },
}))
const repair = vi.fn()
vi.mock('@/lib/seo-intelligence/ai-overview-citations', () => ({
  repairAiOverviewCitations: (...args: unknown[]) => repair(...args),
}))

import { POST } from '../route'

const ID = '11111111-1111-4111-8111-111111111111'
const call = (body: unknown) =>
  POST(new Request('https://x.test', { method: 'POST', body: JSON.stringify(body) }) as Parameters<typeof POST>[0])

beforeEach(() => {
  guard.mockReset()
  guard.mockResolvedValue(null)
  repair.mockReset()
  repair.mockResolvedValue({ errors: [] })
})

describe('POST /api/admin/ai-overview-citations/repair', () => {
  it('rejects non-admins before doing anything', async () => {
    guard.mockResolvedValue(NextResponse.json({}, { status: 401 }))
    expect((await call({ client_id: ID, dry_run: false })).status).toBe(401)
    expect(repair).not.toHaveBeenCalled()
  })

  it('is a dry run unless dry_run is exactly false', async () => {
    await call({ client_id: ID })
    await call({ client_id: ID, dry_run: 'false' })
    await call({ client_id: ID, dry_run: false })
    expect(repair.mock.calls.map(c => c[1].dryRun)).toEqual([true, true, false])
  })

  it('validates client_id and days', async () => {
    expect((await call({ client_id: 'x' })).status).toBe(400)
    expect((await call({ client_id: ID, days: 0 })).status).toBe(400)
    expect((await call({ client_id: ID, days: 121 })).status).toBe(400)
    expect(repair).not.toHaveBeenCalled()
  })
})
