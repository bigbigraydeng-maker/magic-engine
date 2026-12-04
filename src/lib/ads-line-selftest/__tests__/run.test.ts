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

function deps(over: Partial<SelftestDeps> = {}): SelftestDeps & { finished: CronRunFinishOpts[] } {
  const finished: CronRunFinishOpts[] = []
  return {
    finished,
    startRun: vi.fn(async () => {}),
    finishRun: vi.fn(async (_id, _ms, opts) => { finished.push(opts) }),
    seed: vi.fn(async () => ({ evalDate: '2026-12-05', seeded: { ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 } })),
    clear: vi.fn(async () => ({ ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 })),
    checkDiscovery: vi.fn(async () => station(1, 'pass', '认出了')),
    checkLater: vi.fn(async () => later('break')),
    sendLine: vi.fn(async () => 'sent' as const),
    now: () => NOW,
    ...over,
  }
}

describe('一轮自测的编排', () => {
  it('第 1 站通、第 3 站没接线 → 推「通了 2 站，断在第 3 站」，运行记录不算失败', async () => {
    const d = deps()
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(d.sendLine).toHaveBeenCalledWith('自测：6 站通了 2 站，断在第 3 站「决定」')
    expect(r.line).toBe('自测：6 站通了 2 站，断在第 3 站「决定」')
    expect([r.passed_count, r.broken_at, r.delivery]).toEqual([2, 3, 'sent'])
    expect(d.finished[0].error).toBeUndefined()
    expect(d.finished[0].summary?.line).toBe(r.line)
  })

  it('全通 → 「6 站全通」', async () => {
    const d = deps({ checkLater: vi.fn(async () => later('pass')) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.line).toBe('自测：6 站全通')
  })

  it('第 1 站没认出来 → 照样推一行「断在第 1 站」，后面全是「没轮到」', async () => {
    const d = deps({ checkDiscovery: vi.fn(async () => station(1, 'break', '没认出')), checkLater: vi.fn(async () => later('pass')) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(d.sendLine).toHaveBeenCalledWith('自测：6 站通了 0 站，断在第 1 站「发现」')
    expect(r.stations.slice(1).every(s => s.status === 'not_reached')).toBe(true)
  })

  it('题没喂上 → 第 1 站断、写明原因；照样收题、照样推；运行记录记失败', async () => {
    const d = deps({ seed: vi.fn(async () => { throw new Error('insert denied') }) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(d.checkDiscovery).not.toHaveBeenCalled()
    expect(r.stations[0].basis).toBe('题没喂上：insert denied')
    expect(d.clear).toHaveBeenCalled()
    expect(d.sendLine).toHaveBeenCalled()
    expect(d.finished[0].error).toContain('喂题失败：insert denied')
  })

  it('推不出去 → 第 2 站断，回执带「缺什么 / 去哪填」，运行记录记失败', async () => {
    const d = deps({ sendLine: vi.fn(async () => 'telegram_unconfigured' as const) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.broken_at).toBe(2)
    expect(r.delivery_fix?.what).toContain('密钥')
    expect(d.finished[0].error).toContain('推送失败：telegram_unconfigured')
  })

  it('发送代码直接抛错 → 记成发送失败，不让整轮挂掉', async () => {
    const d = deps({ sendLine: vi.fn(async () => { throw new Error('boom') }) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.delivery).toBe('send_failed')
    expect(d.clear).toHaveBeenCalled()
  })

  it('演练 → 不推，那一行带「演练，没推送」，不算失败', async () => {
    const d = deps()
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'manual', dryRun: true })
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(r.line).toBe('自测：6 站通了 1 站，断在第 2 站「告诉 PM」（演练，没推送）')
    expect(r.machine_errors).toEqual([])
  })

  it('收题失败 → 运行记录记失败，写明假数据可能还在', async () => {
    const d = deps({ clear: vi.fn(async () => { throw new Error('delete timeout') }) })
    const r = await runSelftestRound(step, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.cleanup).toEqual({ ok: false, removed: {}, error: 'delete timeout' })
    expect(finishOptsFor(r).error).toContain('收题失败：delete timeout')
  })
})

describe('串站', () => {
  it('第一个不通的站之后一律「没轮到」，原结果留在证据里', () => {
    const out = chainStations([station(1, 'pass', 'a'), station(2, 'break', 'b'), station(3, 'pass', 'c')])
    expect(out.map(s => s.status)).toEqual(['pass', 'break', 'not_reached'])
    expect(out[2].evidence).toMatchObject({ raw_status: 'pass', raw_basis: 'c' })
  })
})
