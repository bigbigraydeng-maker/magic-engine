/**
 * 广告线六站自测的 Inngest 外壳：叫醒方式怎么映射、失败收口、同一时间只跑一轮、登记表的定时跟代码一致。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ADS_LINE_SELFTEST_CRON,
  ADS_LINE_SELFTEST_JOB,
  adsLineSelftest,
  handleSelftestFailure,
  requestFromEvent,
  type FailureTools,
} from '../ads-line-selftest'
import { ADS_LINE_SELFTEST_REQUESTED } from '../../ads-events'

function tools(over: Partial<FailureTools> = {}) {
  return {
    clear: vi.fn(async () => ({ ad_daily_insights: 0, ad_entity_snapshots: 0, ad_snapshot_captures: 0 })),
    closeRun: vi.fn(async () => 'closed' as const),
    notify: vi.fn(async () => 'sent'),
    ...over,
  }
}

describe('ads-line-selftest 外壳', () => {
  it('只有 Inngest 定时器算「定时」= 真推；自己的叫醒事件和后台手动 Invoke 都算手动，写明 dry_run: true 才演练', () => {
    expect(requestFromEvent({ name: 'inngest/scheduled.timer' })).toEqual({ trigger: 'cron', dryRun: false })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: {} })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: { dry_run: 'yes' } })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: 'inngest/function.invoked', data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
  })

  it('🔴 同一时间只许跑一轮（两轮交错会互删假题）', () => {
    expect(adsLineSelftest.opts.singleton).toEqual({ mode: 'skip' })
    expect(adsLineSelftest.opts.retries).toBe(1)
    expect(typeof adsLineSelftest.opts.onFailure).toBe('function')
  })

  it('重跑也不行 → 先删假题，再给 PM 推「今天这轮没跑完」，最后只收自己这一轮的运行记录', async () => {
    const t = tools()
    const out = await handleSelftestFailure({ runId: 'r-1', message: '演示旅行社被改成了正式客户（active）', failedAt: new Date('2026-12-05T18:20:00Z') }, t)
    expect(out).toBe('closed')
    expect(t.clear).toHaveBeenCalledTimes(1)
    expect(t.notify).toHaveBeenCalledWith('自测：今天这轮没跑完（自测自己出了问题，不是广告线断了）——演示旅行社被改成了正式客户（active）')
    expect(t.closeRun).toHaveBeenCalledWith(ADS_LINE_SELFTEST_JOB, expect.any(String), expect.objectContaining({ failed: 1, error: 'retries exhausted: 演示旅行社被改成了正式客户（active）' }), expect.any(Date))
  })

  it('🔴 删假题也失败 → 推的那一行写明假数据还在，运行记录也写明', async () => {
    const t = tools({ clear: vi.fn(async () => { throw new Error('db down') }) })
    await handleSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, t)
    expect(t.notify).toHaveBeenCalledWith(expect.stringContaining('假数据也没删掉'))
    expect(t.closeRun).toHaveBeenCalledWith(ADS_LINE_SELFTEST_JOB, expect.any(String), expect.objectContaining({ error: 'retries exhausted: boom；假题也没删掉：db down' }), expect.any(Date))
  })

  it('推送本身也失败 → 不影响收口运行记录', async () => {
    const t = tools({ notify: vi.fn(async () => { throw new Error('telegram down') }) })
    await expect(handleSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, t)).resolves.toBe('closed')
    expect(t.closeRun).toHaveBeenCalledTimes(1)
  })

  it('登记表里的定时就是代码里那一条（去掉时区前缀），由 Inngest 自己调度', async () => {
    const { CRON_REGISTRY } = await import('@/lib/cron/registry')
    const entry = CRON_REGISTRY.find(e => e.jobName === ADS_LINE_SELFTEST_JOB)
    expect(entry?.schedule).toBe(ADS_LINE_SELFTEST_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(entry?.scheduler).toBe('inngest')
    expect(entry?.logsRuns).toBe(true)
  })
})
