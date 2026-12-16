/**
 * `ads-frame-act.ts` —— 主脑在客户框里动手时交给 Kernel 的那一层：输入怎么拼、结果怎么照实说。
 *
 * mock `@/lib/kernel/runner`（不跑真 Kernel），只验这一层。放不放行由 Kernel 和信封事实解析器定，
 * 那部分在 kernel / envelope-facts 的测试里钉。
 */
import { describe, it, expect, vi } from 'vitest'
import type { KernelDeps } from '@/lib/kernel/deps'
import type { ActionRunOutcome } from '@/lib/kernel/runner'
import type { ActionRun, RunStatus } from '@/lib/kernel/types'

const { runAction } = vi.hoisted(() => ({ runAction: vi.fn() }))
vi.mock('@/lib/kernel/runner', () => ({ runAction }))

import { frameActSubmitInput, interpretFrameActOutcome, submitFrameAct, type FrameActInput } from '../ads-frame-act'

function fakeRun(overrides: Partial<ActionRun> = {}): ActionRun {
  return {
    id: 'run-1', client_id: 'client-1', purpose: 'growth', goal_id: 'goal-1',
    execution_item_id: null, triggered_by: 'agent', triggered_by_ref: 'ref', action_key: 'ads.pause_unit',
    action_version: 1, input: {}, rationale: null, evidence: {}, idempotency_key: 'k1', status: 'succeeded',
    authorization_decision_id: 'dec-1', correlation_id: 'c1', cost_cap_usd: null, cost_estimate_usd: null,
    needs_human: false, last_error: null, claimed_by: null, claimed_at: null, heartbeat_at: null,
    lease_expires_at: null, previous_claimed_by: null, reclaim_count: 0, last_reclaimed_at: null,
    claim_generation: 1, created_at: '2026-12-15T00:00:00Z', updated_at: '2026-12-15T00:00:00Z',
    started_at: null, finished_at: null,
    ...overrides,
  }
}

function outcome(kind: ActionRunOutcome['kind'], run: Partial<ActionRun> = {}, humanReason: string | null = null): ActionRunOutcome {
  return { kind, run: fakeRun(run), decision: null, execution: null, humanReason }
}

const pause: FrameActInput = {
  clientId: 'client-1', goalId: 'goal-1', kind: 'pause', cycleDate: '2026-12-15',
  adAccountId: 'act_1', adsetId: 'adset-1', triggeredByRef: 'ads-weiqing-head:r:D3:adset-1',
  rationale: '花钱没结果', evidence: { code: 'D3' },
}
const cut: FrameActInput = { ...pause, kind: 'cut_budget', beforeCents: 6000, afterCents: 4800 }

describe('交给 Kernel 的输入', () => {
  it('暂停：ads.pause_unit，growth + 目标卡，提交方是 agent（客户框信封只认这个）', () => {
    const s = frameActSubmitInput(pause)
    expect(s).toMatchObject({
      clientId: 'client-1', actionKey: 'ads.pause_unit', purpose: 'growth', goalId: 'goal-1',
      triggeredBy: 'agent', triggeredByRef: 'ads-weiqing-head:r:D3:adset-1', rationale: '花钱没结果',
    })
    expect(s.input).toEqual({ cycle_date: '2026-12-15', ad_account_id: 'act_1', adset_id: 'adset-1' })
  })

  it('减预算：ads.cut_unit_budget，带改前改后（分）', () => {
    const s = frameActSubmitInput(cut)
    expect(s.actionKey).toBe('ads.cut_unit_budget')
    expect(s.input).toEqual({ cycle_date: '2026-12-15', ad_account_id: 'act_1', adset_id: 'adset-1', before_cents: 6000, after_cents: 4800 })
  })

  it('🔴 减预算没带整数的改前改后 → 直接抛，不交', () => {
    expect(() => frameActSubmitInput({ ...cut, afterCents: undefined })).toThrow('整数分')
    expect(() => frameActSubmitInput({ ...cut, beforeCents: 60.5 })).toThrow('整数分')
  })
})

describe('Kernel 的结果照实说', () => {
  it('做成 → done；等批 → waiting_pm；被拒 → not_done；死信 → failed（都带 Kernel 的原因）', () => {
    expect(interpretFrameActOutcome(outcome('succeeded'))).toEqual({ status: 'done', runId: 'run-1' })
    expect(interpretFrameActOutcome(outcome('pending_approval', { status: 'pending_approval' }, '等你点头'))).toEqual({ status: 'waiting_pm', runId: 'run-1', reason: '等你点头' })
    expect(interpretFrameActOutcome(outcome('denied', { status: 'denied' }, '超出客户框信封'))).toEqual({ status: 'not_done', runId: 'run-1', reason: '超出客户框信封' })
    expect(interpretFrameActOutcome(outcome('dead_letter', { status: 'dead_letter' }, '平台报错'))).toEqual({ status: 'failed', runId: 'run-1', reason: '平台报错' })
  })

  it('🔴 命中旧那条：只有旧那条真做成才说「早做过」；被拒、失败、还在跑照实说', () => {
    const cases: Array<[RunStatus, string]> = [
      ['succeeded', 'already'], ['denied', 'not_done'], ['superseded', 'not_done'], ['failed', 'failed'],
      ['dead_letter', 'failed'], ['pending_approval', 'waiting_pm'], ['queued', 'in_progress'],
      ['authorizing', 'in_progress'], ['authorized', 'in_progress'], ['running', 'in_progress'],
    ]
    for (const [status, want] of cases) {
      expect(interpretFrameActOutcome(outcome('idempotent_hit', { status })).status).toBe(want)
      expect(interpretFrameActOutcome(outcome('in_progress', { status })).status).toBe(want)
    }
  })

  it('命中旧那条且没给人话原因 → 用旧那条记下的错误', () => {
    expect(interpretFrameActOutcome(outcome('idempotent_hit', { status: 'denied', last_error: '信封不放行' }))).toEqual({ status: 'not_done', runId: 'run-1', reason: '信封不放行' })
  })

  it('submitFrameAct 把拼好的输入交给 runAction，再照实翻译结果', async () => {
    runAction.mockResolvedValueOnce(outcome('succeeded'))
    const deps = {} as KernelDeps
    expect(await submitFrameAct(deps, cut)).toEqual({ status: 'done', runId: 'run-1' })
    expect(runAction).toHaveBeenCalledWith(deps, frameActSubmitInput(cut))
  })
})
