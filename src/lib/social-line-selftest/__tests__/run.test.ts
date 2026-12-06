/**
 * 一轮怎么跑：读 → 判 → 推一行 → 写回执。推不出去（名单没填等）如实记失败，不记成功。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { clientLine } from '../line'
import { checkPlatforms } from '../platforms'
import { runSocialSelftestRound, type SocialSelftestDeps } from '../run'
import { station } from '../stations'
import type { DeliveryStatus } from '../types'
import { NOW, facts, iso, order } from './fixtures'

const passThrough = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }

function deps(over: Partial<SocialSelftestDeps> = {}) {
  const finished: CronRunFinishOpts[] = []
  const d: SocialSelftestDeps = {
    startRun: vi.fn(async () => undefined),
    finishRun: vi.fn(async (_id: string, _ms: number, opts: CronRunFinishOpts) => { finished.push(opts) }),
    listClients: vi.fn(async () => ['client-a']),
    loadFacts: vi.fn(async () => facts({
      orders: [order({ approved: true, published: { platform: 'facebook', video_state: 'DRAFT', ref: 'v1', published_at: iso(4), estimated: false } })],
    })),
    sendLine: vi.fn(async (): Promise<Exclude<DeliveryStatus, 'dry_run'>> => 'sent'),
    now: () => NOW,
    ...over,
  }
  return { d, finished }
}

const LINE = '社媒自测：6 站通了 3 站，断在第 4 站「发布」；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连'

describe('社媒自测一轮', () => {
  it('推成了 → 回执写那一行、四平台、六站；运行记录不带报错', async () => {
    const { d, finished } = deps()
    const r = await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(d.sendLine).toHaveBeenCalledWith(LINE)
    expect(r.line).toBe(LINE)
    expect(r.line_sent).toBe(LINE)
    expect(r.delivery).toBe('sent')
    expect(r.machine_errors).toEqual([])
    expect(r.clients[0]).toMatchObject({ passed_count: 3, broken_at: 4 })
    expect(r.clients[0].platforms.map(p => p.platform)).toEqual(['facebook', 'instagram', 'youtube', 'tiktok'])
    expect(r.by_design).toEqual({ read_only: true, no_platform_calls: true, no_publishing: true, no_customer_messages: true })
    expect(finished[0].error).toBeUndefined()
    expect(finished[0].summary).toMatchObject({ delivery: 'sent', client_source: 'weekly_loop_enabled' })
  })

  it('🔴 名单没填 → 回执写「没推出去」和怎么填，运行记录带报错（记失败），不记成功', async () => {
    const { d, finished } = deps({ sendLine: vi.fn(async () => 'no_chat_ids' as const) })
    const r = await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.delivery).toBe('no_chat_ids')
    expect(r.delivery_fix?.how).toContain('ADS_ALERT_OPS_CHAT_IDS')
    expect(r.machine_errors[0]).toMatch(/^没推出去（no_chat_ids）/)
    expect(finished[0].error).toMatch(/^没推出去（no_chat_ids）/)
  })

  it('发送本身抛错 → 记 send_failed', async () => {
    const { d } = deps({ sendLine: vi.fn(async () => { throw new Error('down') }) })
    expect((await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })).delivery).toBe('send_failed')
  })

  it('演练 → 不推，回执标明', async () => {
    const { d, finished } = deps()
    const r = await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'manual', dryRun: true })
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(r.delivery).toBe('dry_run')
    expect(r.line).toBe(`${LINE}（演练，没推送）`)
    expect(r.line_sent).toBeNull()
    expect(finished[0].error).toBeUndefined()
  })

  it('没有客户开着每周社媒循环 → 照样推一行说明', async () => {
    const { d } = deps({ listClients: vi.fn(async () => []) })
    const r = await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.line).toBe('社媒自测：没有客户开着每周社媒循环，今天没东西可考')
  })

  it('多个客户 → 一个客户一行，前面带库里读到的客户名', async () => {
    const { d } = deps({
      listClients: vi.fn(async () => ['a', 'b']),
      loadFacts: vi.fn(async (id: string) => facts({ client_id: id, client_name: `名${id}`, plans: [] })),
    })
    const r = await runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(r.line.split('\n')).toEqual([
      '社媒自测·名a：6 站通了 0 站，断在第 1 站「选题」；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连',
      '社媒自测·名b：6 站通了 0 站，断在第 1 站「选题」；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连',
    ])
  })

  it('读库失败 → 整步抛（让 Inngest 重跑），不写成「断在第 X 站」', async () => {
    const { d, finished } = deps({ loadFacts: vi.fn(async () => { throw new Error('orders_read_failed: boom') }) })
    await expect(runSocialSelftestRound(passThrough, d, 'run-1', { trigger: 'cron', dryRun: false })).rejects.toThrow('orders_read_failed')
    expect(d.sendLine).not.toHaveBeenCalled()
    expect(finished).toHaveLength(0)
  })

  it('步骤名固定（Inngest 重放靠它认缓存）', async () => {
    const ids: string[] = []
    const { d } = deps()
    await runSocialSelftestRound({ run: <T,>(id: string, fn: () => Promise<T>) => { ids.push(id); return fn() } }, d, 'run-1', { trigger: 'cron', dryRun: false })
    expect(ids).toEqual(['log-start', 'exam-round', 'deliver-line', 'log-finish'])
  })
})

describe('推给 PM 的那一行：停在某站的两种说法', () => {
  const platforms = checkPlatforms(facts(), NOW)
  const pass = (n: 1 | 2 | 3 | 4 | 5 | 6) => station(n, 'pass', '')

  it('还没到时候 → 「停在」+「（还没到时候）」，不说「断在」', () => {
    const line = clientLine([pass(1), pass(2), pass(3), pass(4), station(5, 'waiting', ''), station(6, 'not_reached', '')], platforms)
    expect(line).toBe('6 站通了 4 站，停在第 5 站「回头看」（还没到时候）；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连')
  })

  it('这周计划没排短视频 → 「停在第 2 站「出片」（这周计划没排短视频）」', () => {
    const line = clientLine([pass(1), station(2, 'not_planned', ''), station(3, 'not_reached', ''), station(4, 'not_reached', ''), station(5, 'not_reached', ''), station(6, 'not_reached', '')], platforms)
    expect(line).toBe('6 站通了 1 站，停在第 2 站「出片」（这周计划没排短视频）；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连')
  })

  it('回看样本还不够 → 「停在第 6 站「记下来交回选题」（回看样本还不够）」', () => {
    const line = clientLine([pass(1), pass(2), pass(3), pass(4), pass(5), station(6, 'too_few_samples', '')], platforms)
    expect(line).toBe('6 站通了 5 站，停在第 6 站「记下来交回选题」（回看样本还不够）；Facebook 通、Instagram 没连、YouTube 没连、TikTok 没连')
  })

  it('真断了 → 「断在」，不带括号', () => {
    const line = clientLine([pass(1), station(2, 'break', ''), station(3, 'not_reached', ''), station(4, 'not_reached', ''), station(5, 'not_reached', ''), station(6, 'not_reached', '')], platforms)
    expect(line).toMatch(/^6 站通了 1 站，断在第 2 站「出片」；/)
  })
})
