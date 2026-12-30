import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/auth/client-access', () => ({ requireDashboardClientAccess: vi.fn(), requirePlanApproverAccess: vi.fn() }))
vi.mock('@/lib/reputation/review-reply/policy', () => ({ syncReviewReplyPolicies: vi.fn() }))
vi.mock('@/lib/action-submission/review-reply', () => ({ approveReviewReply: vi.fn(), rejectReviewReply: vi.fn() }))
vi.mock('@/lib/kernel', () => ({ createKernel: vi.fn() }))

import { supabaseAdmin } from '@/lib/supabase'
import { requireDashboardClientAccess, requirePlanApproverAccess } from '@/lib/auth/client-access'
import { syncReviewReplyPolicies } from '@/lib/reputation/review-reply/policy'
import { approveReviewReply, rejectReviewReply } from '@/lib/action-submission/review-reply'
import { createKernel } from '@/lib/kernel'
import { PATCH } from '../config/route'
import { POST } from '../[runId]/decision/route'

const CLIENT = 'c11e0000-0000-4000-8000-00000000000a'
const DECISION = 'd11e0000-0000-4000-8000-00000000000a'
const STORED = { mode: 'auto', auto_min_rating: 5, notes: 'keep me', forbidden_phrases: ['install'] }
const upserts: Array<Record<string, unknown>> = []

const access = (tier: string) => ({ ok: true, tier, user: { email: 'pm@example.test' } }) as never
const denied = { ok: false, error: '没有权限', status: 403 } as never
const req = (body: unknown) => new NextRequest('http://localhost/x', { method: 'POST', body: JSON.stringify(body) })
const patch = (body: unknown) => PATCH(req(body), { params: { id: CLIENT } })
const decide = (body: unknown) => POST(req(body), { params: { id: CLIENT, runId: 'r' } })

beforeEach(() => {
  vi.clearAllMocks()
  upserts.length = 0
  const q = {
    select: () => q, eq: () => q,
    maybeSingle: async () => ({ data: STORED, error: null }),
    upsert: async (row: Record<string, unknown>) => { upserts.push(row); return { error: null } },
  }
  vi.mocked(supabaseAdmin.from).mockReturnValue(q as never)
})

describe('存设置', () => {
  it('管理员打开：设置和放行规则一起改', async () => {
    vi.mocked(requireDashboardClientAccess).mockResolvedValue(access('admin'))
    expect((await patch({ mode: 'auto', auto_min_rating: 4 })).status).toBe(200)
    expect(upserts[0]).toMatchObject({ client_id: CLIENT, mode: 'auto', updated_by: 'pm@example.test' })
    expect(vi.mocked(syncReviewReplyPolicies).mock.calls[0][2]).toBe('auto')
  })
  it('客户自己的人不能打开', async () => {
    vi.mocked(requireDashboardClientAccess).mockResolvedValue(access('paid_client'))
    expect((await patch({ mode: 'auto' })).status).toBe(403)
    expect(upserts).toEqual([])
  })
  it('客户自己的人可以关，但改不了禁用词', async () => {
    vi.mocked(requireDashboardClientAccess).mockResolvedValue(access('paid_client'))
    expect((await patch({ mode: 'off', forbidden_phrases: [], notes: '' })).status).toBe(200)
    expect(upserts[0]).toMatchObject({ mode: 'off', notes: 'keep me', forbidden_phrases: ['install'] })
  })
  it('放行规则没改成：报错，不说已保存', async () => {
    vi.mocked(requireDashboardClientAccess).mockResolvedValue(access('admin'))
    vi.mocked(syncReviewReplyPolicies).mockRejectedValueOnce(new Error('x'))
    expect((await patch({ mode: 'auto' })).status).toBe(500)
  })
})

describe('发出 / 不发', () => {
  const run = (over = {}) => ({ id: 'r', client_id: CLIENT, action_key: 'reputation.reply_review', action_version: 1, input: {}, ...over })
  const withRun = (r: unknown) => vi.mocked(createKernel).mockReturnValue({ requireRun: async () => r } as never)

  it('没有权限：不动', async () => {
    vi.mocked(requirePlanApproverAccess).mockResolvedValue(denied)
    expect((await decide({ resolution: 'approve', expectedDecisionId: DECISION })).status).toBe(403)
    expect(approveReviewReply).not.toHaveBeenCalled()
  })
  it('别的客户的回复：不动', async () => {
    vi.mocked(requirePlanApproverAccess).mockResolvedValue(access('admin'))
    withRun(run({ client_id: 'other' }))
    expect((await decide({ resolution: 'approve', expectedDecisionId: DECISION })).status).toBe(404)
    expect(approveReviewReply).not.toHaveBeenCalled()
  })
  it('没带看到的那一份：不动', async () => {
    vi.mocked(requirePlanApproverAccess).mockResolvedValue(access('admin'))
    withRun(run())
    expect((await decide({ resolution: 'approve' })).status).toBeGreaterThanOrEqual(400)
    expect(approveReviewReply).not.toHaveBeenCalled()
  })
  it('发出：操作人是登录的人；没发成要说没发成', async () => {
    vi.mocked(requirePlanApproverAccess).mockResolvedValue(access('admin'))
    withRun(run())
    vi.mocked(approveReviewReply).mockResolvedValueOnce({ runId: 'r', kind: 'succeeded', humanReason: null })
    const ok = await decide({ resolution: 'approve', expectedDecisionId: DECISION, replyText: 'Hi', email: 'x@evil.test' })
    expect(await ok.json()).toMatchObject({ ok: true, sent: true })
    expect(vi.mocked(approveReviewReply).mock.calls[0].slice(2)).toEqual(['pm@example.test', DECISION, 'Hi'])
    vi.mocked(approveReviewReply).mockResolvedValueOnce({ runId: 'r', kind: 'dead_letter', humanReason: '已经有别的回复' })
    const bad = await decide({ resolution: 'approve', expectedDecisionId: DECISION })
    expect(bad.status).toBe(409)
    expect((await bad.json()).error).toBe('已经有别的回复')
  })
  it('不发：不会调用发出', async () => {
    vi.mocked(requirePlanApproverAccess).mockResolvedValue(access('admin'))
    withRun(run())
    vi.mocked(rejectReviewReply).mockResolvedValueOnce({ runId: 'r', kind: 'denied', humanReason: null })
    expect((await decide({ resolution: 'reject', expectedDecisionId: DECISION })).status).toBe(200)
    expect(approveReviewReply).not.toHaveBeenCalled()
  })
})
