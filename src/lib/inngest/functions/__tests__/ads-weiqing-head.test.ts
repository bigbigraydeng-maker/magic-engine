/**
 * 卫青 · 主脑早报的 Inngest 外壳：叫醒方式怎么映射、同一时间只跑一轮、失败收口、登记表的定时跟代码一致。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  ADS_WEIQING_HEAD_CRON,
  ADS_WEIQING_HEAD_JOB,
  adsWeiqingHead,
  handleHeadFailure,
  requestFromEvent,
} from '../ads-weiqing-head'
import { ADS_WEIQING_HEAD_REQUESTED } from '../../ads-events'

describe('ads-weiqing-head 外壳', () => {
  it('🔴 只有 Inngest 定时器算「定时」= 真推；手动叫醒默认演练，明写 dry_run: false 才真推', () => {
    expect(requestFromEvent({ name: 'inngest/scheduled.timer' })).toEqual({ trigger: 'cron', dryRun: false })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED, data: {} })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED, data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED, data: { dry_run: 'yes' } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED, data: { dry_run: 'false' } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: ADS_WEIQING_HEAD_REQUESTED, data: { dry_run: false } })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: 'inngest/function.invoked', data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
  })

  it('🔴 同一时间只许跑一轮（手动试跑撞上定时那轮不重复推、不重复花模型的钱）', () => {
    expect(adsWeiqingHead.opts.singleton).toEqual({ mode: 'skip' })
    expect(adsWeiqingHead.opts.retries).toBe(1)
    expect(typeof adsWeiqingHead.opts.onFailure).toBe('function')
  })

  it('重跑也不行 → 给 PM 推「今天没出来」，只收自己这一轮的运行记录', async () => {
    const t = { closeRun: vi.fn(async () => 'closed' as const), notify: vi.fn(async () => 'sent') }
    const out = await handleHeadFailure({ runId: 'r-1', message: 'db timeout', failedAt: new Date('2026-12-14T18:45:00Z') }, t)
    expect(out).toBe('closed')
    expect(t.notify).toHaveBeenCalledWith('卫青早报：今天没出来（早报自己出了问题）——db timeout。这一轮有没有改到广告上，以客户健康页「自动处理记录」为准。')
    expect(t.closeRun).toHaveBeenCalledWith(ADS_WEIQING_HEAD_JOB, expect.any(String), expect.objectContaining({ failed: 1, error: 'retries exhausted: db timeout' }), expect.any(Date))
  })

  it('🔴 演练那一轮失败 → 不推「今天没出来」，只收运行记录', async () => {
    const t = { closeRun: vi.fn(async () => 'closed' as const), notify: vi.fn(async () => 'sent') }
    await expect(handleHeadFailure({ runId: 'r-1', message: 'x', failedAt: new Date(), dryRun: true }, t)).resolves.toBe('closed')
    expect(t.notify).not.toHaveBeenCalled()
  })

  it('推送也失败 → 不影响收口；没有 run_id → 不收', async () => {
    const t = { closeRun: vi.fn(async () => 'closed' as const), notify: vi.fn(async () => { throw new Error('down') }) }
    await expect(handleHeadFailure({ runId: 'r-1', message: 'x', failedAt: new Date() }, t)).resolves.toBe('closed')
    await expect(handleHeadFailure({ runId: null, message: 'x', failedAt: new Date() }, t)).resolves.toBe('no_run_id')
  })

  it('登记表里的定时就是代码里那一条（去掉时区前缀），排在 07:15 自测之后、08:00 之前', async () => {
    const { CRON_REGISTRY, UNSCHEDULED_CRON_ROUTES } = await import('@/lib/cron/registry')
    const entry = CRON_REGISTRY.find(e => e.jobName === ADS_WEIQING_HEAD_JOB)
    expect(entry?.schedule).toBe(ADS_WEIQING_HEAD_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(entry?.scheduler).toBe('inngest')
    expect(entry?.logsRuns).toBe(true)
    expect(ADS_WEIQING_HEAD_CRON).toBe('TZ=Pacific/Auckland 40 7 * * *')
    expect(UNSCHEDULED_CRON_ROUTES['ads-weiqing-head-exam']).toContain('ads-line-selftest')
  })
})
