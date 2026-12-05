/**
 * 卫青 · 主脑一轮的编排（依赖全是假的）：演练不推、模型失败兜底、读数抛错照样告诉 PM、推不出去记失败。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { runHeadRound, type HeadDeps } from '../run'
import type { ModelCaller } from '../rank'
import { CLIENT, diag, facts, patrol } from './fixtures'

const NOW = new Date('2026-12-14T18:40:00Z') // 新西兰 12-15 07:40
const passThrough = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }
const cfg = { clientId: CLIENT, label: '测试客户', targetCostPerQualified: null, history: null }

function deps(over: Partial<HeadDeps> = {}, caller?: ModelCaller | null): HeadDeps & { finished: CronRunFinishOpts[]; sent: string[] } {
  const finished: CronRunFinishOpts[] = []
  const sent: string[] = []
  const defaultCaller: ModelCaller = vi.fn(async () => ({ text: '{"picks":[{"id":"D3:a","why":"在白花钱"}]}', input_tokens: 1500, output_tokens: 80 }))
  return {
    finished,
    sent,
    startRun: vi.fn(async () => {}),
    finishRun: vi.fn(async (_id, _ms, opts) => { finished.push(opts) }),
    loadFacts: vi.fn(async () => facts({ patrol: patrol({ problems: [diag('D3', 'a')] }) })),
    modelCaller: () => ({ caller: caller === undefined ? defaultCaller : caller, reason: caller === null ? '服务器上没配模型密钥' : '' }),
    send: vi.fn(async (text: string) => { sent.push(text); return 'sent' as const }),
    now: () => NOW,
    clients: [cfg],
    ...over,
  }
}

const cron = { trigger: 'cron', dryRun: false } as const

describe('主脑一轮', () => {
  it('读数 → 排先后 → 推一条 → 写回执；决定和推送分两步（推送重试不再调模型）', async () => {
    const ids: string[] = []
    const d = deps()
    const r = await runHeadRound({ run: <T,>(id: string, fn: () => Promise<T>) => { ids.push(id); return fn() } }, d, 'run-1', cron)
    expect(ids).toEqual(['log-start', 'decide', 'deliver', 'log-finish'])
    expect(d.sent).toHaveLength(1)
    expect(d.sent[0]).toContain('【今天建议做的 1 件事】（AI 排的先后）')
    const c = r.clients[0]
    expect([c.delivery, c.execution, c.rank.method]).toEqual(['sent', 'proposal_only_not_executed', 'model'])
    expect(r.by_design).toEqual({ proposal_only: true, no_kernel_actions: true, no_ad_platform_calls: true, no_customer_messages: true })
    expect([r.trigger, r.dry_run, r.exam_round_started_at, r.client_ids]).toEqual(['cron', false, null, [CLIENT]])
    expect(d.finished[0]).toMatchObject({ processed: 1, completed: 1, failed: 0 })
    expect(d.finished[0].error).toBeUndefined()
    expect((d.finished[0].summary as { clients: unknown[] }).clients).toHaveLength(1)
  })

  it('演练 → 照样读数、调模型、拼消息，只是不推', async () => {
    const d = deps()
    const r = await runHeadRound(passThrough, d, 'run-1', { trigger: 'manual', dryRun: true })
    expect(d.send).not.toHaveBeenCalled()
    expect(r.clients[0].delivery).toBe('dry_run')
    expect(r.clients[0].rank.method).toBe('model')
    expect(d.finished[0].error).toBeUndefined()
  })

  it('🔴 模型调失败 → 固定规则兜底，消息里写明', async () => {
    const d = deps({}, vi.fn(async () => { throw new Error('timeout') }))
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(r.clients[0].rank.method).toBe('fallback')
    expect(d.sent[0]).toContain('（AI 今天没排成，按固定规则列：调模型失败：timeout）')
  })

  it('没配模型密钥 → 不调，固定规则，消息里写明', async () => {
    const d = deps({}, null)
    await runHeadRound(passThrough, d, 'run-1', cron)
    expect(d.sent[0]).toContain('按固定规则列：服务器上没配模型密钥')
  })

  it('巡察太旧 → 不调模型、不排建议，照样推进度', async () => {
    const caller: ModelCaller = vi.fn()
    const d = deps({ loadFacts: vi.fn(async () => facts({ patrol: patrol({ usable: false, note: '巡察最新一行是 12-10 的，太旧了', problems: [diag('D3', 'a')] }) })) }, caller)
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(caller).not.toHaveBeenCalled()
    expect(r.clients[0].candidates).toEqual([])
    expect(d.sent[0]).toContain('巡察最新一行是 12-10 的，太旧了，今天不排建议。')
  })

  it('🔴 某家客户读数抛错 → 不拖累别家；那家照样给 PM 推「今天没跑成」，运行记录记失败', async () => {
    const d = deps({
      clients: [{ ...cfg, clientId: 'bad', label: '坏客户' }, cfg],
      loadFacts: vi.fn(async (id: string) => { if (id === 'bad') throw new Error('db timeout'); return facts() }),
    })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(r.clients.map(c => c.client_id)).toEqual([CLIENT])
    expect(r.client_errors).toEqual([{ client_id: 'bad', label: '坏客户', error: 'db timeout', delivery: 'sent' }])
    expect(d.sent).toContain('卫青早报 · 坏客户 · 12-15：今天没跑成——db timeout。只是早报缺一期，广告没动。')
    expect(r.client_ids).toEqual([CLIENT, 'bad'])
    expect(d.finished[0]).toMatchObject({ processed: 2, completed: 1, failed: 1 })
    expect(d.finished[0].error).toContain('坏客户 没跑成：db timeout')
  })

  it('🔴 推不出去 → 记下缺什么、去哪填（说的是卫青早报），运行记录记失败', async () => {
    const d = deps({ send: vi.fn(async () => 'no_chat_ids' as const) })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(r.clients[0].delivery).toBe('no_chat_ids')
    expect(r.clients[0].delivery_fix?.what).toBe('服务器上没填你的 Telegram 对话编号，卫青早报不知道推给谁')
    expect(d.finished[0]).toMatchObject({ completed: 0, failed: 1 })
    expect(d.finished[0].error).toContain('ADS_ALERT_OPS_CHAT_IDS')
  })

  it('发送代码直接抛错 → 记成发送失败，不让整轮挂掉', async () => {
    const d = deps({ send: vi.fn(async () => { throw new Error('boom') }) })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(r.clients[0].delivery).toBe('send_failed')
  })
})
