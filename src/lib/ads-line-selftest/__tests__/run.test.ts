/**
 * 广告线六站自测 · 一轮的编排（依赖全是假的）：哪一步出错，PM 那一行和回执分别长什么样。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { finishOptsFor, runSelftestRound, type SelftestDeps } from '../run'
import { chainStations, station } from '../stations'
import type { StationResult } from '../types'

const step = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }
const NOW = new Date('2026-12-05T18:15:00Z')

function later(status: 'pass' | 'break'): StationResult[] {
  return ([3, 4, 5, 6] as const).map(no => station(no, status, status === 'pass' ? '有' : '没有'))
}

function deps(over: Partial<SelftestDeps> = {}): SelftestDeps & { finished: CronRunFinishOpts[]; calls: string[] } {
  const finished: CronRunFinishOpts[] = []
  const calls: string[] = []
  return {
    finished,
    calls,
    startRun: vi.fn(async () => {}),
    finishRun: vi.fn(async (_id, _ms, opts) => { finished.push(opts) }),
    checkExamClient: vi.fn(async () => { calls.push('checkExamClient') }),
    seed: vi.fn(async () => { calls.push('seed'); return { evalDate: '2026-12-05', seeded: { ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 } } }),
    clear: vi.fn(async () => { calls.push('clear'); return { ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 } }),
    checkDiscovery: vi.fn(async () => ({ station: station(1, 'pass', '认出了'), diagnoses: [] })),
    decide: vi.fn(async () => { calls.push('decide') }),
    checkLater: vi.fn(async () => later('break')),
    sendLine: vi.fn(async () => { calls.push('sendLine'); return 'sent' as const }),
    now: () => NOW,
    ...over,
  }
}

const cron = { trigger: 'cron', dryRun: false } as const

describe('一轮自测的编排', () => {
  it('第 1 站通、第 3 站没接线 → 推「通了 2 站，断在第 3 站」，运行记录不算失败', async () => {
    const d = deps()
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect(d.sendLine).toHaveBeenCalledWith('自测：6 站通了 2 站，断在第 3 站「决定」')
    expect(r.line).toBe('自测：6 站通了 2 站，断在第 3 站「决定」')
    expect(r.line_sent).toBe(r.line)
    expect([r.passed_count, r.broken_at, r.delivery]).toEqual([2, 3, 'sent'])
    expect(r.cleanup).toEqual({ ok: true, removed: { ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 } })
    expect(d.finished[0].error).toBeUndefined()
    expect(d.finished[0].summary?.line).toBe(r.line)
  })

  it('🔴 先体检、喂题，主脑考完一题，查完先删假题，删完才推送', async () => {
    const d = deps()
    const ids: string[] = []
    await runSelftestRound({ run: <T,>(id: string, fn: () => Promise<T>) => { ids.push(id); return fn() } }, d, 'run-1', cron)
    expect(d.calls).toEqual(['checkExamClient', 'seed', 'decide', 'clear', 'sendLine'])
    expect(ids).toEqual(['log-start', 'exam-round', 'deliver-line', 'log-finish'])
  })

  it('全通 → 「6 站全通」', async () => {
    const d = deps({ checkLater: vi.fn(async () => later('pass')) })
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect(r.line).toBe('自测：6 站全通')
  })

  it('第 1 站没认出来 → 照样推一行「断在第 1 站」，后面全是「没轮到」', async () => {
    const d = deps({ checkDiscovery: vi.fn(async () => ({ station: station(1, 'break', '没认出'), diagnoses: [] })), checkLater: vi.fn(async () => later('pass')) })
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect(d.sendLine).toHaveBeenCalledWith('自测：6 站通了 0 站，断在第 1 站「发现」')
    expect(r.stations.slice(1).every(s => s.status === 'not_reached')).toBe(true)
  })

  it('主脑拿到的是第 1 站原样的诊断结果、这一轮的评估日和开始时刻；第 3 站没收到错因', async () => {
    const diagnoses = [{ code: 'D3' }] as unknown as Awaited<ReturnType<SelftestDeps['checkDiscovery']>>['diagnoses']
    const d = deps({ checkDiscovery: vi.fn(async () => ({ station: station(1, 'pass', '认出了'), diagnoses })) })
    await runSelftestRound(step, d, 'run-1', cron)
    expect(d.decide).toHaveBeenCalledWith({ diagnoses, evalDate: '2026-12-05', roundStartedAt: NOW.toISOString() })
    expect(d.checkLater).toHaveBeenCalledWith(NOW.toISOString(), null)
  })

  it('🔴 主脑考试入口报错 → 不让整轮挂掉，错因交给第 3 站写进依据；假题照删、照推', async () => {
    const d = deps({ decide: vi.fn(async () => { throw new Error('summary 写不进') }) })
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect(d.checkLater).toHaveBeenCalledWith(NOW.toISOString(), 'summary 写不进')
    expect(d.clear).toHaveBeenCalledTimes(1)
    expect(r.delivery).toBe('sent')
  })

  it('🔴 演示客户不干净 → 这一轮直接报错（交给重跑 / 失败收尾），不喂题、不推「断在第 1 站」', async () => {
    const d = deps({ checkExamClient: vi.fn(async () => { throw new Error('演示旅行社被改成了正式客户（active）') }) })
    await expect(runSelftestRound(step, d, 'run-1', cron)).rejects.toThrow('演示旅行社被改成了正式客户')
    expect(d.seed).not.toHaveBeenCalled()
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(d.finished).toEqual([])
  })

  it('🔴 题没喂上 → 照样先删，然后报错（不当成第 1 站断），不推', async () => {
    const d = deps({ seed: vi.fn(async () => { throw new Error('insert denied') }) })
    await expect(runSelftestRound(step, d, 'run-1', cron)).rejects.toThrow('insert denied')
    expect(d.checkDiscovery).not.toHaveBeenCalled()
    expect(d.clear).toHaveBeenCalledTimes(1)
    expect(d.sendLine).not.toHaveBeenCalled()
  })

  it('🔴 查站时意外出错 → 也先删假题再报错', async () => {
    const d = deps({ checkLater: vi.fn(async () => { throw new Error('boom') }) })
    await expect(runSelftestRound(step, d, 'run-1', cron)).rejects.toThrow('boom')
    expect(d.clear).toHaveBeenCalledTimes(1)
    expect(d.sendLine).not.toHaveBeenCalled()
  })

  it('🔴 假题删不掉 → 这一轮报错重跑，不推一行看起来正常的结果', async () => {
    const d = deps({ clear: vi.fn(async () => { throw new Error('delete timeout') }) })
    await expect(runSelftestRound(step, d, 'run-1', cron)).rejects.toThrow('delete timeout')
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(d.finished).toEqual([])
  })

  it('推不出去 → 回执的 line 按真实结果写「断在第 2 站」，推送原文另记；带「缺什么 / 去哪填」，运行记录记失败', async () => {
    const d = deps({ sendLine: vi.fn(async () => 'telegram_unconfigured' as const) })
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect([r.passed_count, r.broken_at]).toEqual([1, 2])
    expect(r.line).toBe('自测：6 站通了 1 站，断在第 2 站「告诉 PM」')
    expect(r.line_sent).toBe('自测：6 站通了 2 站，断在第 3 站「决定」')
    expect(r.delivery_fix?.what).toContain('密钥')
    expect(d.finished[0].error).toContain('推送失败（telegram_unconfigured）')
    expect(d.finished[0].error).toContain('TELEGRAM_BOT_TOKEN_ME')
  })

  it('发送代码直接抛错 → 记成发送失败，不让整轮挂掉（假题早已删掉）', async () => {
    const d = deps({ sendLine: vi.fn(async () => { throw new Error('boom') }) })
    const r = await runSelftestRound(step, d, 'run-1', cron)
    expect(r.delivery).toBe('send_failed')
    expect(d.clear).toHaveBeenCalledTimes(1)
  })

  it('演练 → 不推，那一行带「演练，没推送」，不算失败', async () => {
    const d = deps()
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'manual', dryRun: true })
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(r.line).toBe('自测：6 站通了 1 站，断在第 2 站「告诉 PM」（演练，没推送）')
    expect(r.line_sent).toBeNull()
    expect(r.machine_errors).toEqual([])
    expect(finishOptsFor(r).error).toBeUndefined()
  })
})

describe('串站', () => {
  it('第一个不通的站之后一律「没轮到」，原结果留在证据里', () => {
    const out = chainStations([station(1, 'pass', 'a'), station(2, 'break', 'b'), station(3, 'pass', 'c')])
    expect(out.map(s => s.status)).toEqual(['pass', 'break', 'not_reached'])
    expect(out[2].evidence).toMatchObject({ raw_status: 'pass', raw_basis: 'c' })
  })
})
