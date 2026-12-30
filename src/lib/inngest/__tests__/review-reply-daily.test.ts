import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const finish = vi.fn(async (_r: Record<string, unknown>) => undefined)
vi.mock('@/lib/cron/run-logger', () => ({
  startCronRunId: vi.fn(async () => 'run-1'),
  cronRunHandle: () => ({ finish }),
  startCronRun: vi.fn(),
  finishCronRunIfOpen: vi.fn(),
  failOpenCronRuns: vi.fn(),
}))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import { CRON_REGISTRY } from '@/lib/cron/registry'
import { cloudFunctions } from '../functions'
import { createReviewReplyDailyFunction, REVIEW_REPLY_CRON, REVIEW_REPLY_JOB, REVIEW_REPLY_TZ } from '../functions/review-reply-daily'
import type { ReviewReplyEngineDeps } from '@/lib/reputation/review-reply/run'
import { failedItem, pendingItem } from '@/lib/pm-todo/review-reply-items'

const A = '00000000-0000-4000-8000-000000000001'
const B = '00000000-0000-4000-8000-000000000002'

beforeEach(() => finish.mockClear())

function fakeDb(ids: string[], error: string | null = null): SupabaseClient {
  const from = (table: string) => {
    let id = ''
    const chain = {
      select: () => chain,
      in: () => Promise.resolve({ data: ids.map((client_id) => ({ client_id, mode: 'auto' })), error: error ? { message: error } : null }),
      eq: (_c: string, v: string) => { id = v; return chain },
      maybeSingle: async () => ({ data: table === 'clients' ? { id, name: `客户${id.slice(-1)}`, domain: null } : { mode: 'auto' }, error: null }),
    }
    return chain
  }
  return { from } as unknown as SupabaseClient
}

const engine = (over: Partial<ReviewReplyEngineDeps> = {}): ReviewReplyEngineDeps => ({
  resolveLocation: vi.fn(async () => ({ ok: true as const, locationName: 'accounts/1/locations/2', cached: true })),
  getToken: vi.fn(async () => ({
    ok: true as const, accessToken: 't', connection: { id: 'c', account_id: 'accounts/1', location_name: null, display_name: null },
  })),
  listReviews: vi.fn(async () => ({ ok: true as const, value: { reviews: [], truncated: false } })),
  loadRuns: vi.fn(async () => []),
  llm: vi.fn() as unknown as ReviewReplyEngineDeps['llm'],
  submit: vi.fn(),
  ...over,
})

async function run(db: SupabaseClient, deps: ReviewReplyEngineDeps, killed = false) {
  const fn = createReviewReplyDailyFunction({ supabase: db, engine: () => deps, killed: () => killed })
  const step = { run: async (_id: string, f: () => Promise<unknown>) => f() }
  return (fn as unknown as { fn: (a: { step: unknown }) => Promise<{ status: string; clients: Array<{ client_id: string; status: string }> }> }).fn({ step })
}

describe('谷歌评价每日任务', () => {
  it('注册了，而且定时任务登记表上的时间跟它自己一致', () => {
    const fn = cloudFunctions.find((f) => f.id().endsWith(REVIEW_REPLY_JOB))
    const opts = (fn as unknown as { opts: { triggers: Array<{ cron: string }>; retries: number } }).opts
    expect(opts.triggers[0].cron).toBe(`TZ=${REVIEW_REPLY_TZ} ${REVIEW_REPLY_CRON}`)
    expect(opts.retries).toBe(0)
    expect(CRON_REGISTRY.find((c) => c.jobName === REVIEW_REPLY_JOB)?.schedule).toBe(REVIEW_REPLY_CRON)
  })

  it('总刹车拉着：一个客户都不碰', async () => {
    const deps = engine()
    expect((await run(fakeDb([A]), deps, true)).status).toBe('killed')
    expect(deps.listReviews).not.toHaveBeenCalled()
  })

  it('一个客户没连接 Google，不影响另一个', async () => {
    const deps = engine({
      resolveLocation: async (c) => c.id === A ? { ok: false, reason: 'not_connected' } : { ok: true, locationName: 'accounts/1/locations/2', cached: true },
    })
    const out = await run(fakeDb([A, B]), deps)
    expect(out.clients.map((c) => c.status)).toEqual(['not_connected', 'done'])
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ processed: 2, completed: 1, failed: 1 }))
  })

  it('名单读不到：记成失败，不当成没有客户', async () => {
    expect((await run(fakeDb([], 'db down'), engine())).status).toBe('roster_failed')
    expect(finish).toHaveBeenCalledWith(expect.objectContaining({ failed: 1, error: expect.stringContaining('db down') }))
  })
})

describe('今日待办', () => {
  const pending = { runId: 'r', expectedDecisionId: 'd', author: '', reviewText: '', replyText: '', reasons: [], createdAt: '' }
  it('等人点的合成一条，说清有几条 3 星以下', () => {
    const item = pendingItem(A, '客户甲', [{ ...pending, rating: 1 }, { ...pending, rating: 5 }])
    expect(item.what).toContain('2 条')
    expect(item.what).toContain('1 条是 3 星以下')
    expect(item.href).toContain(`/dashboard/clients/${A}/settings?section=google-review-reply`)
  })
  it('跑成了不发待办；没连接的给链接', () => {
    const base = { client_id: A, client_name: '', dry_run: false, scanned: 0, waiting: 0, items: [], cost_usd: 0, error: null }
    expect(failedItem({ ...base, status: 'done' }, '客户甲')).toBeNull()
    expect(failedItem({ ...base, status: 'not_connected', error: 'Google 商家页还没连接' }, '客户甲')?.href).not.toBe('')
  })
})
