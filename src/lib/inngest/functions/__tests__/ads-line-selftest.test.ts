/**
 * 广告线六站自测的 Inngest 外壳：叫醒方式怎么映射、失败收口、登记表的定时跟代码一致。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ADS_LINE_SELFTEST_CRON,
  ADS_LINE_SELFTEST_JOB,
  handleSelftestFailure,
  requestFromEvent,
} from '../ads-line-selftest'
import { ADS_LINE_SELFTEST_REQUESTED } from '../../ads-events'

describe('ads-line-selftest 外壳', () => {
  it('定时叫醒 = 真推；手动叫醒只有写明 dry_run: true 才演练', () => {
    expect(requestFromEvent({ name: 'inngest/scheduled.timer' })).toEqual({ trigger: 'cron', dryRun: false })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: {} })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_LINE_SELFTEST_REQUESTED, data: { dry_run: 'yes' } })).toEqual({ trigger: 'manual', dryRun: false })
  })

  it('重试耗尽 → 先删假题，再只收自己这一轮的运行记录', async () => {
    const clear = vi.fn(async () => ({ ad_daily_insights: 0, ad_entity_snapshots: 0, ad_snapshot_captures: 0 }))
    const closeRun = vi.fn(async () => 'closed' as const)
    const out = await handleSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date('2026-12-05T18:20:00Z') }, { clear, closeRun })
    expect(out).toBe('closed')
    expect(clear).toHaveBeenCalledTimes(1)
    expect(closeRun).toHaveBeenCalledWith(ADS_LINE_SELFTEST_JOB, expect.any(String), expect.objectContaining({ failed: 1, error: 'retries exhausted: boom' }), expect.any(Date))
  })

  it('删假题也失败 → 照样收口，并在运行记录里写明假题没删掉', async () => {
    const clear = vi.fn(async () => { throw new Error('db down') })
    const closeRun = vi.fn(async () => 'closed' as const)
    await handleSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, { clear, closeRun })
    expect(closeRun).toHaveBeenCalledWith(ADS_LINE_SELFTEST_JOB, expect.any(String), expect.objectContaining({ error: 'retries exhausted: boom；假题也没删掉：db down' }), expect.any(Date))
  })

  it('登记表里的定时就是代码里那一条（去掉时区前缀），由 Inngest 自己调度', async () => {
    const { CRON_REGISTRY } = await import('@/lib/cron/registry')
    const entry = CRON_REGISTRY.find(e => e.jobName === ADS_LINE_SELFTEST_JOB)
    expect(entry?.schedule).toBe(ADS_LINE_SELFTEST_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(entry?.scheduler).toBe('inngest')
    expect(entry?.logsRuns).toBe(true)
  })
})
