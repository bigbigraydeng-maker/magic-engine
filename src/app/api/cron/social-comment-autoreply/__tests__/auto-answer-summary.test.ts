/**
 * The hourly run's record carries the auto-answer numbers, so cron_run_logs
 * shows what the machine sent by itself (and what it only planned).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FinishArg {
  processed?: number
  failed?: number
  summary?: { auto_answer?: Record<string, number>; results?: Array<Record<string, unknown>> }
}

const finish = vi.fn(async (_o: FinishArg) => {})
const processClientComments = vi.fn()
const selected: string[] = []

const CLIENT_A = 'a0000000-0000-0000-0000-000000000001'
const CLIENT_B = 'b0000000-0000-0000-0000-000000000002'

vi.mock('@/lib/cron/run-logger', () => ({ startCronRun: async () => ({ finish }) }))
vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: {
    from: () => ({
      select: (columns: string) => {
        selected.push(columns)
        return {
          eq: async () => ({
            data: [
              { client_id: CLIENT_A, fb_page_id: 'p1', auto_answer_mode: 'live' },
              { client_id: CLIENT_B, fb_page_id: 'p2' },
            ],
            error: null,
          }),
        }
      },
    }),
  },
}))
vi.mock('@/lib/social/comment-autoreply-engine', () => ({
  processClientComments: (...a: unknown[]) => processClientComments(...a),
  isKilled: () => false,
}))

import { GET } from '../route'
import { NextRequest } from 'next/server'

const req = () => new NextRequest('http://x/api/cron/social-comment-autoreply', { headers: { authorization: 'Bearer s3cret' } })

beforeEach(() => {
  process.env.CRON_SECRET = 's3cret'
  // Every client in the roster may run (the default only lets one named client through).
  process.env.EXTERNAL_DATA_PULL_CLIENT_IDS = '*'
  finish.mockClear()
  processClientComments.mockReset()
  selected.length = 0
})

afterEach(() => {
  delete process.env.EXTERNAL_DATA_PULL_CLIENT_IDS
})

describe('social-comment-autoreply cron: auto-answer numbers', () => {
  it('totals them across clients and keeps each client own numbers', async () => {
    processClientComments
      .mockResolvedValueOnce({
        client_id: CLIENT_A, ok: true, public_replies: 4, private_replies: 5,
        auto_answer_public_replies: 3, auto_answer_dms: 5, auto_answer_dm_failures: 2, auto_answer_dry_run_plans: 0,
      })
      .mockResolvedValueOnce({ client_id: CLIENT_B, ok: true, auto_answer_dry_run_plans: 7 })

    const res = await GET(req())

    const arg = finish.mock.calls[0][0]
    expect(arg.summary?.auto_answer).toEqual({ public_replies: 3, dms_sent: 5, dm_failures: 2, dry_run_plans: 7 })
    expect(arg.summary?.results).toHaveLength(2)
    expect(arg.summary?.results?.[0]).toMatchObject({ client_id: CLIENT_A, auto_answer_dms: 5, auto_answer_dm_failures: 2 })
    expect(arg.summary?.results?.[1]).toMatchObject({ client_id: CLIENT_B, auto_answer_dry_run_plans: 7 })
    expect((await res.json()).auto_answer).toEqual({ public_replies: 3, dms_sent: 5, dm_failures: 2, dry_run_plans: 7 })
  })

  it('a run with auto-answer off everywhere reports zeros, not missing numbers', async () => {
    processClientComments.mockResolvedValue({ client_id: CLIENT_A, ok: true, public_replies: 1 })
    await GET(req())
    expect(finish.mock.calls[0][0].summary?.auto_answer).toEqual({ public_replies: 0, dms_sent: 0, dm_failures: 0, dry_run_plans: 0 })
  })

  it('hands each client its stored mode, and does not name the column in the read', async () => {
    processClientComments.mockResolvedValue({ client_id: CLIENT_A, ok: true })
    await GET(req())
    // A column list that named auto_answer_mode would fail for every client
    // until the migration is applied; '*' reads it when it is there.
    expect(selected).toEqual(['*'])
    expect(processClientComments.mock.calls[0][0]).toMatchObject({ client_id: CLIENT_A, auto_answer_mode: 'live' })
    expect(processClientComments.mock.calls[1][0]).not.toHaveProperty('auto_answer_mode')
  })
})
