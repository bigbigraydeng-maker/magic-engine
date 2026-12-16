/**
 * 每天早上给下一张周卡上还没私享版的片排私享上传：只排周卡上的片、只排没副本的、全客户一次最多 4 条、
 * 每条片每个新西兰日期最多排一次；只排事件（上传本身照旧过固定检查和纪录片匹配）、演练不排、关掉什么都不读。
 */
import { describe, expect, it, vi } from 'vitest'
import type { CronRunFinishOpts } from '@/lib/cron/run-logger'
import { AUTO_STAGE_PER_RUN_CAP, copyStateOf, planClient, stagingEvent, type ReceiptFact } from '../auto-stage'
import { runAutoStageRound, type AutoStageDeps, type AutoStageRequest } from '../auto-stage-run'
import { YOUTUBE_STAGING_REQUESTED_EVENT } from '../workflow'

/** 新西兰 12-07 周一 06:50 */
const NOW = new Date('2026-12-06T17:50:00Z')
const fact = (stage: string, status: string, createdAt: string, videoId: string | null = null): ReceiptFact =>
  ({ workOrderId: 'wo', stage, status, videoId, createdAt })

describe('copyStateOf（跟上传任务拒绝重复上传同一套规则）', () => {
  it('一条回执都没有 → 没副本', () => expect(copyStateOf([])).toBe('none'))
  it('传好了私享版 → 有副本', () => expect(copyStateOf([fact('staging', 'staged', '2026-12-06T10:00:00Z')])).toBe('has_copy'))
  it('上传失败但频道上留了视频 → 当有副本（不重复传）', () => {
    expect(copyStateOf([fact('staging', 'failed', '2026-12-06T10:00:00Z', 'abcdefghijk')])).toBe('has_copy')
  })
  it('已公开 → 有副本', () => expect(copyStateOf([fact('public_step', 'published', '2026-12-06T10:00:00Z')])).toBe('has_copy'))
  it('最新一次还在传 → 在传', () => {
    expect(copyStateOf([fact('staging', 'blocked', '2026-12-05T10:00:00Z'), fact('staging', 'pending', '2026-12-06T10:00:00Z')])).toBe('in_progress')
  })
  it('被检查拦下 / 失败没留视频 → 可以第二天再试', () => {
    expect(copyStateOf([fact('staging', 'blocked', '2026-12-06T10:00:00Z')])).toBe('retryable')
    expect(copyStateOf([fact('staging', 'failed', '2026-12-06T10:00:00Z')])).toBe('retryable')
  })
})

describe('planClient', () => {
  const films = [1, 2, 3].map((n) => ({ workOrderId: `wo-${n}`, title: `Film ${n}` }))
  it('按周卡顺序排没副本的；有副本、在传的跳过；超额的写「额度满了」', () => {
    const states = new Map([['wo-1', 'has_copy' as const], ['wo-2', 'none' as const], ['wo-3', 'retryable' as const]])
    const plan = planClient('client-a', films, states, 1)
    expect(plan.queue.map((f) => f.workOrderId)).toEqual(['wo-2'])
    expect(plan.skipped).toEqual([{ workOrderId: 'wo-1', why: 'has_copy' }, { workOrderId: 'wo-3', why: 'cap_reached' }])
  })
})

describe('stagingEvent', () => {
  it('🔴 事件编号带新西兰日期：同一天重跑不会把同一条排两次', () => {
    const e = stagingEvent(YOUTUBE_STAGING_REQUESTED_EVENT, 'client-a', 'wo-1', 'req-1', NOW)
    expect(e).toEqual({
      id: 'youtube-staging-auto:wo-1:2026-12-07',
      name: YOUTUBE_STAGING_REQUESTED_EVENT,
      data: { requestId: 'req-1', clientId: 'client-a', workOrderId: 'wo-1', trigger: 'auto_stage' },
    })
  })
})

function deps(over: Partial<AutoStageDeps> = {}) {
  const finished: CronRunFinishOpts[] = []
  const d: AutoStageDeps = {
    startRun: vi.fn(async () => undefined),
    finishRun: vi.fn(async (_id: string, _ms: number, opts: CronRunFinishOpts) => { finished.push(opts) }),
    listClients: vi.fn(async () => ['client-a']),
    outlet: vi.fn(async () => ({ connected: true, channelId: 'UCabcdefghijklmnopqrstuv' })),
    weekFilms: vi.fn(async () => [{ workOrderId: 'wo-1', title: 'Film 1' }, { workOrderId: 'wo-2', title: 'Film 2' }]),
    receipts: vi.fn(async () => [{ workOrderId: 'wo-1', stage: 'staging', status: 'staged', videoId: 'abcdefghijk', createdAt: '2026-12-06T10:00:00Z' }]),
    now: () => NOW,
    ...over,
  }
  return { d, finished }
}

function tools() {
  return { run: <T,>(_id: string, fn: () => Promise<T>) => fn(), sendEvent: vi.fn(async () => undefined) }
}

const REAL: AutoStageRequest = { trigger: 'cron', dryRun: false, enabled: true }

describe('runAutoStageRound', () => {
  it('周卡上没副本的那条排私享上传；有副本的不排；运行记录写清排了哪几条', async () => {
    const { d, finished } = deps()
    const t = tools()
    const r = await runAutoStageRound(t, d, 'run-1', REAL)
    expect(t.sendEvent).toHaveBeenCalledTimes(1)
    const events = (t.sendEvent.mock.calls[0] as unknown[])[1] as Array<{ name: string; data: { workOrderId: string } }>
    expect(events.map((e) => [e.name, e.data.workOrderId])).toEqual([[YOUTUBE_STAGING_REQUESTED_EVENT, 'wo-2']])
    expect(r.queued_total).toBe(1)
    expect(r.clients[0]).toMatchObject({ outcome: 'queued', films_on_card: 2, queued: [{ work_order_id: 'wo-2', title: 'Film 2' }], skipped: [{ work_order_id: 'wo-1', why: 'has_copy' }] })
    expect(r.by_design).toEqual({ private_upload_only: true, never_public: true, staging_job_checks_gates_and_documentary: true })
    expect(finished[0]).toMatchObject({ processed: 1, completed: 1, failed: 0 })
  })

  it('🔴 全部客户一次最多排 4 条（YouTube 每天上传额度）', async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ workOrderId: `wo-${i}`, title: `Film ${i}` }))
    const { d } = deps({ listClients: vi.fn(async () => ['client-a', 'client-b']), weekFilms: vi.fn(async () => many), receipts: vi.fn(async () => []) })
    const t = tools()
    const r = await runAutoStageRound(t, d, 'run-1', REAL)
    expect(r.queued_total).toBe(AUTO_STAGE_PER_RUN_CAP)
    expect(r.clients[1].queued).toEqual([])
    expect(r.clients[1].skipped.every((s) => s.why === 'cap_reached')).toBe(true)
  })

  it('没绑频道 / 授权断了 → 不排，照实记', async () => {
    const { d } = deps({
      listClients: vi.fn(async () => ['no-channel', 'broken']),
      outlet: vi.fn(async (id: string) => (id === 'no-channel' ? { connected: false, channelId: null } : { connected: false, channelId: 'UCabcdefghijklmnopqrstuv' })),
    })
    const t = tools()
    const r = await runAutoStageRound(t, d, 'run-1', REAL)
    expect(r.clients.map((c) => c.outcome)).toEqual(['no_channel', 'not_connected'])
    expect(t.sendEvent).not.toHaveBeenCalled()
  })

  it('🔴 读不到周卡上的片 → 这个客户记「读不到」、运行记录记失败；别的客户照排', async () => {
    const { d, finished } = deps({
      listClients: vi.fn(async () => ['bad', 'client-a']),
      weekFilms: vi.fn(async (id: string) => (id === 'bad' ? 'unread' as const : [{ workOrderId: 'wo-2', title: 'Film 2' }])),
      receipts: vi.fn(async () => []),
    })
    const r = await runAutoStageRound(tools(), d, 'run-1', REAL)
    expect(r.clients.map((c) => c.outcome)).toEqual(['unread', 'queued'])
    expect(finished[0]).toMatchObject({ processed: 2, completed: 1, failed: 1 })
    expect(finished[0].error).toContain('bad: week card films unreadable')
  })

  it('演练 → 照样算出要排哪几条写进回执，一条都不排', async () => {
    const { d } = deps()
    const t = tools()
    const r = await runAutoStageRound(t, d, 'run-1', { trigger: 'manual', dryRun: true, enabled: true })
    expect(t.sendEvent).not.toHaveBeenCalled()
    expect(r.queued_total).toBe(0)
    expect(r.clients[0].queued).toEqual([{ work_order_id: 'wo-2', title: 'Film 2' }])
  })

  it('关掉 → 什么都不读、不排，只写一行运行记录', async () => {
    const { d, finished } = deps()
    const t = tools()
    const r = await runAutoStageRound(t, d, 'run-1', { trigger: 'cron', dryRun: false, enabled: false })
    expect(d.listClients).not.toHaveBeenCalled()
    expect(t.sendEvent).not.toHaveBeenCalled()
    expect(r).toMatchObject({ enabled: false, clients: [], queued_total: 0 })
    expect(finished).toHaveLength(1)
  })

  it('步骤名固定（Inngest 重放靠它认缓存）', async () => {
    const ids: string[] = []
    const t = { run: <T,>(id: string, fn: () => Promise<T>) => { ids.push(id); return fn() }, sendEvent: vi.fn(async (id: string) => { ids.push(id) }) }
    await runAutoStageRound(t, deps().d, 'run-1', REAL)
    expect(ids).toEqual(['log-start', 'plan', 'queue-private-uploads', 'log-finish'])
  })
})
