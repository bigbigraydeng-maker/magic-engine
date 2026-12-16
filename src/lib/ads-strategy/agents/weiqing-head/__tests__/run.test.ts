/**
 * 卫青 · 主脑一轮的编排（依赖全是假的）：演练不推、模型失败兜底、读数抛错照样告诉 PM、推不出去记失败。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { runHeadRound, type HeadDeps } from '../run'
import type { ModelCaller } from '../rank'
import type { ActSubmitRequest, HeadActDeps } from '../act'
import type { LiveAdset, LiveView, RecentAct } from '../act-plan'
import { FOOTER } from '../message'
import { healthHref } from '../act-message'
import { CLIENT, diag, facts, frame, ok, patrol } from './fixtures'

const NOW = new Date('2026-12-14T18:40:00Z') // 新西兰 12-15 07:40
const passThrough = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }
const cfg = { clientId: CLIENT, label: '测试客户' }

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
    expect(ids).toEqual(['log-start', 'decide', 'plan-act', 'deliver', 'log-finish'])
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

describe('在客户框里动手（PM 2026-12-08「开工」）', () => {
  const FRESH = '2026-12-14T12:30:00.000Z'
  const adset = (id: string, over: Partial<LiveAdset> = {}): LiveAdset =>
    ({ id, adAccountId: 'act_test', status: 'ACTIVE', budgetLevel: 'abo', dailyBudgetMinor: 6000, capturedAt: FRESH, ...over })
  const liveOf = (adsets: LiveAdset[], recentActs: RecentAct[] = []): LiveView => ({ ok: true, adsets, recentActs })

  function actDeps(over: Partial<HeadActDeps> = {}): HeadActDeps & { submitted: ActSubmitRequest[] } {
    const submitted: ActSubmitRequest[] = []
    return {
      submitted,
      loadLive: vi.fn(async () => liveOf([adset('a'), adset('b')])),
      submit: vi.fn(async (req: ActSubmitRequest) => { submitted.push(req); return { status: 'done' as const, runId: 'run0000a-kernel', reason: null } }),
      ...over,
    }
  }

  const openFrame = (problems = [diag('D3', 'a')]) =>
    vi.fn(async () => facts({ frame: ok(frame({ aiActsInside: true })), patrol: patrol({ problems }) }))

  it('框开了 + 花钱没结果的组还在投 → 交给内核停掉；早报写清做了什么、怎么撤；回执照实写「碰了」', async () => {
    const ids: string[] = []
    const act = actDeps()
    const d = deps({ loadFacts: openFrame(), act })
    const r = await runHeadRound({ run: <T,>(id: string, fn: () => Promise<T>) => { ids.push(id); return fn() } }, d, 'run-1', cron)
    expect(ids).toEqual(['log-start', 'decide', 'plan-act', `act-${CLIENT}-1`, 'deliver', 'log-finish'])
    expect(act.submitted).toHaveLength(1)
    expect(act.submitted[0]).toMatchObject({ clientId: CLIENT, goalId: 'g1', kind: 'pause', cycleDate: '2026-12-15', adAccountId: 'act_test', adsetId: 'a', beforeCents: 6000, afterCents: 0 })
    expect(act.submitted[0].triggeredByRef).toMatch(/^ads-weiqing-head:[0-9a-f-]{36}:D3:a$/)
    expect(d.sent[0]).toContain('【AI 在框里自己做了】\n1. 停了「组 a」（原来每天 NZ$60）——D3 的结论（近 7 天花费 420）（记录 run0000a）')
    expect(d.sent[0]).toContain(`想改回：打开 ${healthHref(CLIENT)}，在「自动处理记录」里找到组名和时间对得上的那条，点「申请撤回」再点「批准撤回」`)
    expect(d.sent[0]).not.toContain('回复「撤')
    expect(d.sent[0]).not.toContain(FOOTER)
    const c = r.clients[0]
    expect(c.execution).toBe('acted_inside_frame')
    expect(c.act).toMatchObject({ mode: 'acted', blocked: null, outcomes: [{ status: 'done', runId: 'run0000a-kernel', adsetId: 'a' }] })
    expect(r.by_design).toEqual({ proposal_only: false, no_kernel_actions: false, no_ad_platform_calls: false, no_customer_messages: true })
  })

  it('演练 → 照样挑，一件都不交给内核，早报写「本来会自己做」，回执仍是「没碰」', async () => {
    const act = actDeps()
    const d = deps({ loadFacts: openFrame(), act })
    const r = await runHeadRound(passThrough, d, 'run-1', { trigger: 'manual', dryRun: true })
    expect(act.submit).not.toHaveBeenCalled()
    expect(d.send).not.toHaveBeenCalled()
    expect(r.clients[0].message).toContain('【演练：本来会自己做】\n1. 停「组 a」（原来每天 NZ$60）')
    expect(r.clients[0].message).toContain(FOOTER)
    expect(r.clients[0].act?.mode).toBe('dry_run')
    expect(r.clients[0].execution).toBe('proposal_only_not_executed')
    expect(r.by_design).toEqual({ proposal_only: true, no_kernel_actions: true, no_ad_platform_calls: true, no_customer_messages: true })
  })

  it('🔴 框没开「AI 自己做」→ 一件不交，早报写明只是提议', async () => {
    const act = actDeps()
    const d = deps({ loadFacts: vi.fn(async () => facts({ frame: ok(frame({ aiActsInside: false })), patrol: patrol({ problems: [diag('D3', 'a')] }) })), act })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(act.submit).not.toHaveBeenCalled()
    expect(d.sent[0]).toContain('（框还没开「框里的事 AI 自己做」，下面只是提议）')
    expect(d.sent[0]).toContain(FOOTER)
    expect(r.by_design.no_kernel_actions).toBe(true)
  })

  it('🔴 内核没放行 → 照实写内核给的原因，不说「已经做了」', async () => {
    const act = actDeps({ submit: vi.fn(async () => ({ status: 'not_done' as const, runId: 'r-denied', reason: '超出客户框信封' })) })
    const d = deps({ loadFacts: openFrame(), act })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(d.sent[0]).toContain('· 想停「组 a」，系统没让做：超出客户框信封')
    expect(d.sent[0]).not.toContain('【AI 在框里自己做了】')
    expect(d.sent[0]).toContain(FOOTER)
    expect(r.clients[0].execution).toBe('proposal_only_not_executed')
  })

  it('🔴 交的时候抛错 → 记成出错，早报照样发出去；不说「没动任何广告」，回执记「说不准」', async () => {
    const act = actDeps({ submit: vi.fn(async () => { throw new Error('kernel down') }) })
    const d = deps({ loadFacts: openFrame(), act })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(r.clients[0].delivery).toBe('sent')
    expect(r.clients[0].act?.outcomes[0]).toMatchObject({ status: 'error', reason: 'kernel down' })
    expect(d.sent[0]).toContain('想停「组 a」，交的时候出错，结果没核实：kernel down（以健康页记录为准）')
    expect(d.sent[0]).not.toContain('没动任何广告')
    expect(d.sent[0]).toContain(`以 ${healthHref(CLIENT)} 「自动处理记录」为准`)
    expect(r.clients[0].execution).toBe('submitted_result_unknown')
    expect(r.by_design).toMatchObject({ proposal_only: false, no_kernel_actions: false })
  })

  it('🔴 交了还在跑 → 写「以健康页为准」，不承诺明天早报再报，不说「没动任何广告」', async () => {
    const act = actDeps({ submit: vi.fn(async () => ({ status: 'in_progress' as const, runId: 'run0000b-kernel', reason: null })) })
    const d = deps({ loadFacts: openFrame(), act })
    const r = await runHeadRound(passThrough, d, 'run-1', cron)
    expect(d.sent[0]).toContain('想停「组 a」，已交给系统、还没出结果（记录 run0000b），以健康页「自动处理记录」为准')
    expect(d.sent[0]).not.toContain('明天早报')
    expect(d.sent[0]).not.toContain('没动任何广告')
    expect(r.clients[0].execution).toBe('submitted_result_unknown')
  })

  it('🔴 今天早些时候那一轮已经停过一个组 → 这一轮不再交', async () => {
    const recent: RecentAct[] = [{ adsetId: 'b', kind: 'pause', status: 'succeeded', cycleDate: '2026-12-15', createdAt: '2026-12-14T18:00:00.000Z' }]
    const act = actDeps({ loadLive: vi.fn(async () => liveOf([adset('a'), adset('b'), adset('c')], recent)) })
    const d = deps({ loadFacts: openFrame(), act })
    await runHeadRound(passThrough, d, 'run-1', cron)
    expect(act.submit).not.toHaveBeenCalled()
    expect(d.sent[0]).toContain('「组 a」：今天已经停了一个组，一天最多停一个')
  })

  it('🔴 读不到广告组现状 → 一件不交，早报写明原因', async () => {
    const act = actDeps({ loadLive: vi.fn(async () => { throw new Error('snapshot query failed') }) })
    const d = deps({ loadFacts: openFrame(), act })
    await runHeadRound(passThrough, d, 'run-1', cron)
    expect(act.submit).not.toHaveBeenCalled()
    expect(d.sent[0]).toContain('读不到广告组现在的设置（snapshot query failed），AI 不自己动手')
  })

  it('🔴 只剩这一个组在投 → 不停（框里不许把广告全关了）', async () => {
    const act = actDeps({ loadLive: vi.fn(async () => liveOf([adset('a')])) })
    const d = deps({ loadFacts: openFrame(), act })
    await runHeadRound(passThrough, d, 'run-1', cron)
    expect(act.submit).not.toHaveBeenCalled()
    expect(d.sent[0]).toContain('「组 a」：这是最后一个在投的组')
  })
})

describe('涨粉组接进早报', () => {
  it('读数带出涨粉组 → 推出去的早报里有「按涨了几个粉判」那一行', async () => {
    const days = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`2026-12-${String(i + 1).padStart(2, '0')}`, { spend: 30, likes: 5 }]))
    const pageLikes = ok({ from: '2026-12-01', to: '2026-12-14', byAdset: { pl: days } })
    const d = deps({ loadFacts: vi.fn(async () => facts({ pageLikes })) })
    await runHeadRound(passThrough, d, 'run-1', cron)
    expect(d.sent[0]).toContain('· 涨粉广告（12-08~12-14，按涨了几个粉判，不按留资判）：花了 NZ$210，主页新增粉丝 35 个，每个约 NZ$6.0')
  })
})
