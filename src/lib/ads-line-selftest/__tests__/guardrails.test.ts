/**
 * 广告线六站自测 · 两道护栏 + 整轮真跑（真诊断、真编排、真 Telegram 发送代码；只有数据库和网络是假的）。
 *
 * 护栏 1：自测读写的每一行都落在演示旅行社上——每条读都按演示旅行社过滤，每条写只写演示旅行社的假账户，
 *         删除同时按「演示旅行社 + 假账户」两个条件；别家客户的行原样留着。
 * 护栏 2：不调任何广告平台（Meta 令牌、Meta 接口一次都不碰），网络只许去 Telegram，
 *         而且只发给 ME 自己人的对话编号——不给任何客户或客人发东西。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingSupabase, type FakeDb, type RecordingSupabase } from './recording-supabase'

const state = vi.hoisted(() => ({ fake: null as RecordingSupabase | null }))
const meta = vi.hoisted(() => ({ token: vi.fn(), hourly: vi.fn(), forceHourly: false }))

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: { from: (table: string) => state.fake!.client.from(table) },
}))
vi.mock('@/lib/meta/token-manager', () => ({ getMetaTokenForClient: meta.token }))
vi.mock('@/lib/meta/entity-settings', () => ({ fetchHourlyAdsetSpend: meta.hourly }))
// 假题每天花费恒定，正常走不到「要拉 Meta 小时数据」那条路；这里留个开关把它强制打开（魏征 12-05 复审 P2-1）
vi.mock('@/lib/ads-strategy/portfolio/diagnostics/d1-delivery-stall', async (orig) => {
  const real = await orig<typeof import('@/lib/ads-strategy/portfolio/diagnostics/d1-delivery-stall')>()
  return { ...real, d1NeedsHourly: (ctx: Parameters<typeof real.d1NeedsHourly>[0]) => meta.forceHourly || real.d1NeedsHourly(ctx) }
})

import { EXAM_IDS, SELFTEST_AD_ACCOUNT_ID, SELFTEST_CLIENT_ID } from '../exam'
import { runSelftestRound } from '../run'
import { SEED_TABLES } from '../seed'
import { ADS_LINE_SELFTEST_JOB, createSelftestDeps } from '@/lib/inngest/functions/ads-line-selftest'
import { ADS_WEIQING_HEAD_EXAM_JOB } from '@/lib/ads-strategy/agents/weiqing-head/exam'
import type { HeadReceipt } from '@/lib/ads-strategy/agents/weiqing-head/types'

const CTS = 'c0000000-0000-0000-0000-000000000000'
const LONG_AGO = '2020-01-01T00:00:00.000Z'
const FUTURE = '2999-01-01T00:00:00.000Z'
const passThrough = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }

function baseDb(): FakeDb {
  return {
    clients: [
      { id: SELFTEST_CLIENT_ID, name: 'Kiwi Silk Road Travel (DEMO)', client_status: 'prospect', meta_ad_account_id: null, facebook_page_id: null },
      { id: CTS, name: 'CTS Tours NZ', client_status: 'active', meta_ad_account_id: 'act_111', facebook_page_id: 'cts-page' },
    ],
    // 别家客户的登记和设置：体检少了按客户过滤，就会把它们当成演示旅行社的，整轮报错
    client_meta_ad_accounts: [{ client_id: CTS, ad_account_id: 'act_111', hidden_from_ad_health: false }],
    ad_strategy_configs: [{ client_id: CTS }],
    ad_daily_insights: [{ id: 'cts-daily', client_id: CTS, ad_account_id: 'act_111', level: 'adset', entity_id: 'x', insight_date: '2026-12-01', spend: 10 }],
    ad_entity_snapshots: [{ id: 'cts-snap', client_id: CTS, ad_account_id: 'act_111', level: 'adset', entity_id: 'x', captured_at: LONG_AGO }],
    ad_snapshot_captures: [{ id: 'cts-cap', client_id: CTS, ad_account_id: 'act_111', level: 'adset', captured_at: LONG_AGO }],
    // 别家客户这一轮之后的、针对同名广告组的决定：少了按客户过滤，第 3 站就会被它冒充成「通」
    action_runs: [
      { id: 'cts-run', client_id: CTS, action_key: 'ads.pause_unit', status: 'succeeded', input: { adset_id: EXAM_IDS.badAdset }, finished_at: FUTURE, created_at: FUTURE },
      // 演示旅行社上一轮之前的旧决定：少了按时间过滤，也会冒充
      { id: 'old-run', client_id: SELFTEST_CLIENT_ID, action_key: 'ads.pause_unit', status: 'succeeded', input: { adset_id: EXAM_IDS.badAdset }, finished_at: LONG_AGO, created_at: LONG_AGO },
    ],
    flywheel_actions: [],
    flywheel_outcomes: [],
    client_learned_preferences: [],
    cron_run_logs: [],
  }
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.clearAllMocks()
  meta.forceHourly = false
  meta.token.mockImplementation(async () => { throw new Error('自测不许取 Meta 令牌') })
  meta.hourly.mockImplementation(async () => { throw new Error('自测不许调 Meta 接口') })
  vi.stubEnv('TELEGRAM_BOT_TOKEN_ME', 'test-bot-token')
  vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '42')
  fetchMock = vi.fn(async (url: unknown) => {
    if (!String(url).startsWith('https://api.telegram.org/')) throw new Error(`自测不许访问 ${String(url)}`)
    return new Response('{"ok":true}', { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

async function runRound(db: FakeDb) {
  state.fake = makeRecordingSupabase(db)
  const receipt = await runSelftestRound(passThrough, createSelftestDeps(), 'inngest-run-1', { trigger: 'cron', dryRun: false })
  return { receipt, fake: state.fake }
}

/** 演示旅行社这一轮留下了：针对 A 组的决定 → 执行成功 → 一条动作账（fa-a）。 */
function withDecisionAndAction(db: FakeDb): FakeDb {
  db.action_runs.push({ id: 'run-a', client_id: SELFTEST_CLIENT_ID, action_key: 'ads.pause_unit', status: 'succeeded', input: { adset_id: EXAM_IDS.badAdset }, finished_at: FUTURE, created_at: FUTURE })
  db.flywheel_actions.push({ id: 'fa-a', client_id: SELFTEST_CLIENT_ID, action_type: 'ads.pause_unit', payload: { adset_id: EXAM_IDS.badAdset }, action_run_id: 'run-a', created_at: FUTURE })
  return db
}

describe('护栏 1：只读写演示旅行社', () => {
  it('🔴 每一条读写都落在演示旅行社上；写只写三张广告数据表和运行记录；删除同时按客户和假账户过滤', async () => {
    const { fake } = await runRound(baseDb())
    expect(fake.ops.length).toBeGreaterThan(10)
    for (const o of fake.ops) {
      if (o.table === 'cron_run_logs') {
        // 自测自己的运行记录 + 卫青主脑的考试决定记录；运行记录表没有客户列，读只许按考试专用任务名读
        const jobs: unknown[] = [ADS_LINE_SELFTEST_JOB, ADS_WEIQING_HEAD_EXAM_JOB, undefined]
        expect(o.rows.every(r => jobs.includes(r.job_name)), JSON.stringify(o)).toBe(true)
        if (o.op === 'select') expect(o.filters).toContainEqual({ op: 'eq', col: 'job_name', val: ADS_WEIQING_HEAD_EXAM_JOB })
        continue
      }
      if (o.op !== 'select') expect(SEED_TABLES as readonly string[]).toContain(o.table)
      if (o.op === 'insert') {
        expect(o.rows.length).toBeGreaterThan(0)
        expect(o.rows.every(r => r.client_id === SELFTEST_CLIENT_ID && r.ad_account_id === SELFTEST_AD_ACCOUNT_ID)).toBe(true)
        continue
      }
      const scope = o.table === 'clients' ? { op: 'eq', col: 'id', val: SELFTEST_CLIENT_ID } : { op: 'eq', col: 'client_id', val: SELFTEST_CLIENT_ID }
      expect(o.filters, `${o.op} ${o.table} 没按演示旅行社过滤`).toContainEqual(scope)
      if (o.op === 'delete') expect(o.filters).toContainEqual({ op: 'eq', col: 'ad_account_id', val: SELFTEST_AD_ACCOUNT_ID })
    }
  })

  it('🔴 跑完假题全删干净，别家客户的行一行没少；账户登记和广告设置一行没写', async () => {
    const { receipt, fake } = await runRound(baseDb())
    expect(receipt.seeded).toEqual({ ad_entity_snapshots: 6, ad_daily_insights: 70, ad_snapshot_captures: 4 })
    expect(receipt.cleanup).toEqual({ ok: true, removed: { ad_daily_insights: 70, ad_entity_snapshots: 6, ad_snapshot_captures: 4 } })
    for (const t of SEED_TABLES) {
      expect(fake.db[t].filter(r => r.client_id === SELFTEST_CLIENT_ID)).toEqual([])
      expect(fake.db[t].filter(r => r.client_id === CTS)).toHaveLength(1)
    }
    expect(fake.db.client_meta_ad_accounts).toEqual(baseDb().client_meta_ad_accounts)
    expect(fake.db.ad_strategy_configs).toEqual(baseDb().ad_strategy_configs)
    expect(fake.ops.some(o => o.op !== 'select' && ['action_runs', 'flywheel_actions', 'client_meta_ad_accounts', 'ad_strategy_configs'].includes(o.table))).toBe(false)
  })
})

describe('护栏 2：不调广告平台、不外发客户', () => {
  it('🔴 Meta 令牌和 Meta 接口一次都没碰；网络只去了 Telegram，只发给 ME 自己人的对话', async () => {
    const { receipt } = await runRound(baseDb())
    expect(meta.token).not.toHaveBeenCalled()
    expect(meta.hourly).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.telegram.org/bottest-bot-token/sendMessage')
    expect(JSON.parse(String(init.body))).toEqual({ chat_id: '42', text: receipt.line })
    expect(receipt.by_design).toEqual({ no_ad_platform_calls: true, no_customer_messages: true })
  })

  it('🔴 就算诊断判定「要拉 Meta 小时数据」，自测也不取令牌、不调 Meta', async () => {
    meta.forceHourly = true
    const { receipt } = await runRound(baseDb())
    expect(meta.token).not.toHaveBeenCalled()
    expect(meta.hourly).not.toHaveBeenCalled()
    expect(receipt.stations[0].status).toBe('pass')
  })

  it('没填对话编号 → 一条都不发，回执写明缺什么、去哪填，运行记录记失败（不静默）', async () => {
    vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '')
    const { receipt, fake } = await runRound(baseDb())
    expect(fetchMock).not.toHaveBeenCalled()
    expect(receipt.delivery).toBe('no_chat_ids')
    expect(receipt.delivery_fix?.href).toMatch(/^https:\/\/dashboard\.render\.com\//)
    expect(receipt.broken_at).toBe(2)
    expect(receipt.line).toBe('自测：6 站通了 1 站，断在第 2 站「告诉 PM」')
    const log = fake.db.cron_run_logs.find(r => r.id === receipt.request_id)
    expect(log?.status).toBe('failed')
    expect(String(log?.error_message)).toContain('推送失败（no_chat_ids）')
    expect(String(log?.error_message)).toContain('ADS_ALERT_OPS_CHAT_IDS')
  })
})

describe('整轮真跑：今天该看到什么', () => {
  it('卫青主脑只提议不动手 → 「6 站通了 3 站，断在第 4 站「动手」」，别家客户和旧记录都不算数', async () => {
    const { receipt, fake } = await runRound(baseDb())
    expect(receipt.line).toBe('自测：6 站通了 3 站，断在第 4 站「动手」')
    expect(receipt.stations.map(s => s.status)).toEqual(['pass', 'pass', 'pass', 'break', 'not_reached', 'not_reached'])
    expect(receipt.stations[2].basis).toBe('主脑留下了针对 A 组的决定（只提议），B 组没被动')
    expect(receipt.stations[3].basis).toBe('A 组的决定只是提议（主脑只提议不动手），还没执行')
    expect(receipt.delivery).toBe('sent')
    expect(receipt.machine_errors).toEqual([])
    const log = fake.db.cron_run_logs.find(r => r.id === receipt.request_id)
    expect(log?.status).toBe('completed')
    expect((log?.summary as { line?: string } | undefined)?.line).toBe(receipt.line)
  })

  it('🔴 主脑的决定记录：走主脑那条路、对上这一轮、挑中 A 组、不碰 B 组、写明只提议，不推送也不调模型', async () => {
    const { receipt, fake } = await runRound(baseDb())
    const rows = fake.db.cron_run_logs.filter(r => r.job_name === ADS_WEIQING_HEAD_EXAM_JOB)
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('completed')
    const head = rows[0].summary as unknown as HeadReceipt
    expect(head.trigger).toBe('exam')
    expect(head.exam_round_started_at).toBe(receipt.round_started_at)
    expect(head.client_ids).toEqual([SELFTEST_CLIENT_ID])
    expect(head.by_design).toEqual({ proposal_only: true, no_kernel_actions: true, no_ad_platform_calls: true, no_customer_messages: true })
    const c = head.clients[0]
    expect([c.execution, c.delivery, c.rank.method, c.rank.model]).toEqual(['proposal_only_not_executed', 'not_sent_exam', 'fallback', null])
    const picked = c.rank.picks.map(p => c.candidates.find(x => x.id === p.candidateId))
    expect(picked[0]?.targets.map(t => t.id)).toContain(EXAM_IDS.badAdset)
    expect(picked.flatMap(x => x?.targets ?? []).some(t => t.id === EXAM_IDS.okAdset || t.id === EXAM_IDS.okAd)).toBe(false)
    expect(c.message).toContain('只提议，没动任何广告')
    // 只发了自测那一行（Telegram），没去别处（没调模型）
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('等后面几站接上、这一轮真留下了决定→执行→结论→经验 → 「6 站全通」', async () => {
    const db = baseDb()
    db.action_runs.push({ id: 'run-a', client_id: SELFTEST_CLIENT_ID, action_key: 'ads.pause_unit', status: 'succeeded', input: { adset_id: EXAM_IDS.badAdset }, finished_at: FUTURE, created_at: FUTURE })
    db.flywheel_actions.push({ id: 'fa-a', client_id: SELFTEST_CLIENT_ID, action_type: 'ads.pause_unit', payload: { adset_id: EXAM_IDS.badAdset }, action_run_id: 'run-a', created_at: FUTURE })
    db.flywheel_outcomes.push({ id: 'fo-a', client_id: SELFTEST_CLIENT_ID, action_id: 'fa-a', verdict: 'confirmed' })
    db.client_learned_preferences.push({ id: 'lp-a', client_id: SELFTEST_CLIENT_ID, extracted_from_table: 'flywheel_actions', extracted_from_id: 'fa-a', is_active: true, created_at: FUTURE })
    const { receipt } = await runRound(db)
    expect(receipt.line).toBe('自测：6 站全通')
    expect(receipt.broken_at).toBeNull()
  })

  it('决定动了正常的 B 组 → 断在第 3 站', async () => {
    const db = baseDb()
    db.action_runs.push({ id: 'run-b', client_id: SELFTEST_CLIENT_ID, action_key: 'ads.pause_unit', status: 'queued', input: { adset_id: EXAM_IDS.okAdset }, finished_at: null, created_at: FUTURE })
    const { receipt } = await runRound(db)
    expect(receipt.stations[2].basis).toBe('有决定动了正常的 B 组')
    expect(receipt.broken_at).toBe(3)
  })

  it('🔴 第 5 站只认演示旅行社自己的效果结论：别家客户同编号的结论不算', async () => {
    const db = withDecisionAndAction(baseDb())
    db.flywheel_outcomes.push({ id: 'fo-cts', client_id: CTS, action_id: 'fa-a', verdict: 'confirmed' })
    const { receipt } = await runRound(db)
    expect(receipt.line).toBe('自测：6 站通了 4 站，断在第 5 站「回头看」')
  })

  it('🔴 第 6 站只认演示旅行社这一轮记下的经验：别家客户的、上一轮之前的都不算', async () => {
    const db = withDecisionAndAction(baseDb())
    db.flywheel_outcomes.push({ id: 'fo-a', client_id: SELFTEST_CLIENT_ID, action_id: 'fa-a', verdict: 'confirmed' })
    db.client_learned_preferences.push(
      { id: 'lp-cts', client_id: CTS, extracted_from_table: 'flywheel_actions', extracted_from_id: 'fa-a', is_active: true, created_at: FUTURE },
      { id: 'lp-old', client_id: SELFTEST_CLIENT_ID, extracted_from_table: 'flywheel_actions', extracted_from_id: 'fa-a', is_active: true, created_at: LONG_AGO },
    )
    const { receipt } = await runRound(db)
    expect(receipt.line).toBe('自测：6 站通了 5 站，断在第 6 站「记下来」')
  })
})

describe('演示客户不干净时', () => {
  it('🔴 被改成正式客户 → 这一轮直接报错，一行假数据都不写、一条消息都不发', async () => {
    const db = baseDb()
    db.clients[0].client_status = 'active'
    state.fake = makeRecordingSupabase(db)
    await expect(runSelftestRound(passThrough, createSelftestDeps(), 'inngest-run-1', { trigger: 'cron', dryRun: false }))
      .rejects.toThrow('演示旅行社被改成了正式客户')
    expect(state.fake.ops.some(o => o.op === 'insert' && o.table !== 'cron_run_logs')).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('🔴 登记了广告账户 → 同样报错', async () => {
    const db = baseDb()
    db.client_meta_ad_accounts.push({ client_id: SELFTEST_CLIENT_ID, ad_account_id: 'act_222', hidden_from_ad_health: false })
    state.fake = makeRecordingSupabase(db)
    await expect(runSelftestRound(passThrough, createSelftestDeps(), 'inngest-run-1', { trigger: 'cron', dryRun: false }))
      .rejects.toThrow('client_meta_ad_accounts')
  })
})

