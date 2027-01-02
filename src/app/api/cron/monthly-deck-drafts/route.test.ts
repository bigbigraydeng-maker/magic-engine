import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const startCronRun = vi.fn()
vi.mock('@/lib/cron/run-logger', () => ({ startCronRun: (...a: unknown[]) => startCronRun(...a) }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/reports/monthly-aggregator', () => ({ buildMonthlyReport: vi.fn() }))
vi.mock('@/lib/reports/monthly-deck-store', () => ({ hasDraft: vi.fn(), insertDraftIfMissing: vi.fn() }))

import { GET } from './route'
import { supabaseAdmin } from '@/lib/supabase'

const finish = vi.fn()
const call = (auth?: string, qs = '') =>
  GET(new NextRequest(`http://localhost/api/cron/monthly-deck-drafts${qs}`, { headers: auth ? { authorization: auth } : {} }))

beforeEach(() => {
  finish.mockReset()
  startCronRun.mockReset().mockResolvedValue({ id: 'run1', finish })
  vi.mocked(supabaseAdmin.from).mockClear()
  process.env.CRON_SECRET = 's3cret'
  delete process.env.MONTHLY_DECK_DRAFTS
})

describe('monthly-deck-drafts cron route', () => {
  it('rejects missing or wrong secret', async () => {
    expect((await call()).status).toBe(401)
    expect((await call('Bearer nope')).status).toBe(401)
    expect(startCronRun).not.toHaveBeenCalled()
  })
  it('is off by default: logs a skipped run and reads no client', async () => {
    const res = await call('Bearer s3cret')
    expect(await res.json()).toMatchObject({ ok: true, status: 'skipped_disabled' })
    expect(supabaseAdmin.from).not.toHaveBeenCalled()
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ summary: { status: 'skipped_disabled' } }))
  })
  it('dry_run writes no run log even when disabled', async () => {
    await call('Bearer s3cret', '?dry_run=1')
    expect(startCronRun).not.toHaveBeenCalled()
  })
})
