/**
 * 社媒线六站自测的 Inngest 外壳：叫醒方式怎么映射、失败收口、同一时间只跑一轮、登记表的定时跟代码一致、不跟广告自测和卫青撞点。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  SOCIAL_LINE_SELFTEST_CRON,
  SOCIAL_LINE_SELFTEST_FUNCTION_ID,
  SOCIAL_LINE_SELFTEST_JOB,
  failedRunWasDryRun,
  handleSocialSelftestFailure,
  requestFromEvent,
  socialLineSelftest,
  type FailureTools,
} from '../social-line-selftest'
import { SOCIAL_LINE_SELFTEST_REQUESTED } from '@/lib/social-line-selftest/events'

function tools(over: Partial<FailureTools> = {}) {
  return {
    closeRun: vi.fn(async () => 'closed' as const),
    notify: vi.fn(async () => 'sent'),
    ...over,
  }
}

describe('social-line-selftest 外壳', () => {
  it('只有 Inngest 定时器算「定时」= 真推；自己的叫醒事件和后台手动 Invoke 都算手动，写明 dry_run: true 才演练', () => {
    expect(requestFromEvent({ name: 'inngest/scheduled.timer' })).toEqual({ trigger: 'cron', dryRun: false })
    expect(requestFromEvent({ name: SOCIAL_LINE_SELFTEST_REQUESTED, data: {} })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: SOCIAL_LINE_SELFTEST_REQUESTED, data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
    expect(requestFromEvent({ name: SOCIAL_LINE_SELFTEST_REQUESTED, data: { dry_run: 'yes' } })).toEqual({ trigger: 'manual', dryRun: false })
    expect(requestFromEvent({ name: 'inngest/function.invoked', data: { dry_run: true } })).toEqual({ trigger: 'manual', dryRun: true })
  })

  it('同一时间只许跑一轮；重跑一次；有失败收口', () => {
    expect(SOCIAL_LINE_SELFTEST_FUNCTION_ID).toBe('cloud-social-line-selftest')
    expect(socialLineSelftest.opts.singleton).toEqual({ mode: 'skip' })
    expect(socialLineSelftest.opts.retries).toBe(1)
    expect(typeof socialLineSelftest.opts.onFailure).toBe('function')
  })

  it('重跑也不行 → 给 PM 推「今天这轮没跑完」（写明不是社媒线断了），再只收自己这一轮的运行记录', async () => {
    const t = tools()
    const out = await handleSocialSelftestFailure({ runId: 'r-1', message: 'orders_read_failed: timeout', failedAt: new Date('2026-12-05T18:30:00Z') }, t)
    expect(out).toBe('closed')
    expect(t.notify).toHaveBeenCalledWith('社媒自测：今天这轮没跑完（自测自己出了问题，不是社媒线断了）——orders_read_failed: timeout')
    expect(t.closeRun).toHaveBeenCalledWith(SOCIAL_LINE_SELFTEST_JOB, expect.any(String), expect.objectContaining({ failed: 1, error: 'retries exhausted: orders_read_failed: timeout' }), expect.any(Date))
  })

  it('先收口运行记录、再推送（推送卡住也不会让运行记录一直挂着「进行中」）', async () => {
    const order: string[] = []
    const t = tools({
      closeRun: vi.fn(async () => { order.push('close'); return 'closed' as const }),
      notify: vi.fn(async () => { order.push('notify'); return 'sent' }),
    })
    await handleSocialSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, t)
    expect(order).toEqual(['close', 'notify'])
  })

  it('收口本身抛错 → 照样把「今天这轮没跑完」推出去', async () => {
    const t = tools({ closeRun: vi.fn(async () => { throw new Error('db down') }) })
    await expect(handleSocialSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, t)).rejects.toThrow('db down')
    expect(t.notify).toHaveBeenCalledTimes(1)
  })

  it('🔴 演练那一轮失败 → 只记失败，不推送', async () => {
    const t = tools()
    await expect(handleSocialSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date(), dryRun: true }, t)).resolves.toBe('closed')
    expect(t.closeRun).toHaveBeenCalledTimes(1)
    expect(t.notify).not.toHaveBeenCalled()
  })

  it('失败的那一轮是不是演练：跟 requestFromEvent 同一口径（定时器叫醒永远不是演练）', () => {
    expect(failedRunWasDryRun({ name: SOCIAL_LINE_SELFTEST_REQUESTED, data: { dry_run: true } })).toBe(true)
    expect(failedRunWasDryRun({ name: 'inngest/function.invoked', data: { dry_run: true } })).toBe(true)
    expect(failedRunWasDryRun({ name: SOCIAL_LINE_SELFTEST_REQUESTED, data: { dry_run: 'yes' } })).toBe(false)
    expect(failedRunWasDryRun({ name: 'inngest/scheduled.timer', data: { dry_run: true } })).toBe(false)
    expect(failedRunWasDryRun({ name: SOCIAL_LINE_SELFTEST_REQUESTED })).toBe(false)
    expect(failedRunWasDryRun(undefined)).toBe(false)
    expect(failedRunWasDryRun('not-an-event')).toBe(false)
  })

  it('推送本身也失败 → 不影响收口运行记录；没有运行编号 → 不收口', async () => {
    const t = tools({ notify: vi.fn(async () => { throw new Error('telegram down') }) })
    await expect(handleSocialSelftestFailure({ runId: 'r-1', message: 'boom', failedAt: new Date() }, t)).resolves.toBe('closed')
    expect(t.closeRun).toHaveBeenCalledTimes(1)
    const t2 = tools()
    await expect(handleSocialSelftestFailure({ runId: null, message: 'boom', failedAt: new Date() }, t2)).resolves.toBe('no_run_id')
    expect(t2.closeRun).not.toHaveBeenCalled()
  })

  it('登记表里的定时就是代码里那一条（去掉时区前缀），由 Inngest 自己调度；不跟广告自测 07:15、卫青 07:40 撞点', async () => {
    const { CRON_REGISTRY } = await import('@/lib/cron/registry')
    const entry = CRON_REGISTRY.find(e => e.jobName === SOCIAL_LINE_SELFTEST_JOB)
    expect(entry?.schedule).toBe(SOCIAL_LINE_SELFTEST_CRON.replace(/^TZ=\S+\s+/, ''))
    expect(entry?.scheduler).toBe('inngest')
    expect(entry?.logsRuns).toBe(true)
    expect(entry?.service).toBe(`inngest:${SOCIAL_LINE_SELFTEST_FUNCTION_ID}`)
    expect(SOCIAL_LINE_SELFTEST_CRON).toBe('TZ=Pacific/Auckland 25 7 * * *')
    const ads = CRON_REGISTRY.find(e => e.jobName === 'ads-line-selftest')
    expect(ads?.schedule).not.toBe(entry?.schedule)
  })

  // 第一次载入整份函数清单要两秒多，机器忙时会撞默认 5 秒超时（12-06 本地实测撞过一次），这里放宽到 30 秒。
  it('已注册进云端函数清单', async () => {
    const { cloudFunctions } = await import('../index')
    expect(cloudFunctions.map(f => f.id())).toContain(SOCIAL_LINE_SELFTEST_FUNCTION_ID)
  }, 30_000)
})
