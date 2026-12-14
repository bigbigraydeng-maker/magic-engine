/**
 * 社媒总管 · 从库里读：只 select、点名列、每条读都按客户过滤；哪块读不到就那块记「读不到」，不连累别的块。
 * 真读库代码（含复用的周卡片单、今日待办的周卡读法），只有数据库换成会记账的假库（照真表的列名和形状填行）。
 */
import { describe, expect, it, vi } from 'vitest'
import { makeRecordingSupabase, type FakeDb, type RecordingSupabase } from '../../social-line-selftest/__tests__/recording-supabase'

const state = vi.hoisted(() => ({ fake: null as RecordingSupabase | null }))
vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: { from: (table: string) => state.fake!.client.from(table) },
}))

import { supabaseAdmin } from '@/lib/supabase'
import { loadStewardFacts, REVIEW_COUNT_CAP } from '../load'
import type { StewardInput } from '../types'

const A = 'client-a'
const OTHER = 'client-other'
/** 新西兰 12-07 周一 07:25；下一张周卡是 12-14 那一周，周五 12-11 点 */
const NOW = new Date('2026-12-06T18:25:00Z')
const ON = { WEEKLY_PACK_APPROVAL_ENABLED: 'true', WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }
const INPUT: StewardInput = { client_id: A, client_name: 'Demo Client', platform_asks: [{ label: 'Facebook', word: '未知', ask: 'agent_check' }], broken_station: '第 2 站「出片」', youtube_connected: true }

function db(): FakeDb {
  const approved = (id: string, client: string, angle: string, publishOn: string) => ({
    id, client_id: client, status: 'approved', created_at: '2026-12-05T00:00:00Z', angle,
    review_ref: { approved_at: '2026-12-05T01:00:00Z', approved_by: 'pm' }, published_ref: null,
    brief: { weekly_pack: { publish_on: publishOn } },
  })
  return {
    clients: [
      { id: A, name: 'Demo Client', youtube_channel_id: 'UCabcdefghijklmnopqrstuv', publishing_calendar_config: { weekly_pack: { approve_weekday: 5 } } },
      { id: OTHER, name: 'Other', youtube_channel_id: 'UCzzzzzzzzzzzzzzzzzzzzzz', publishing_calendar_config: {} },
    ],
    content_work_orders: [
      { id: 'r1', client_id: A, status: 'in_review' },
      { id: 'r2', client_id: A, status: 'in_review' },
      { id: 'r3', client_id: OTHER, status: 'in_review' },
      approved('wo-1', A, 'Shanghai in 30 seconds: hook', '2026-12-15'),
      approved('wo-2', A, 'Beijing walls', '2026-12-16'),
      approved('wo-9', OTHER, 'Other film', '2026-12-15'),
      { ...approved('wo-undated', A, 'Old undated draft', '2026-12-15'), brief: {} },
      approved('wo-next', A, 'Following week film', '2026-12-22'),
    ],
    youtube_publish_receipts: [
      { request_id: 'q1', client_id: A, work_order_id: 'wo-1', stage: 'staging', status: 'staged', reason: null, video_id: 'abcdefghijk',
        detail: { documentary: { key: 'shanghai' } }, created_at: '2026-12-06T18:00:00Z' },
      { request_id: 'q2', client_id: OTHER, work_order_id: 'wo-2', stage: 'public_step', status: 'published', reason: null, video_id: 'zzzzzzzzzzz',
        detail: null, created_at: '2026-12-06T18:00:00Z' },
    ],
    action_runs: [
      { id: 1, client_id: A, action_key: 'governance.p0_confirmation', status: 'authorized', input: { subject_key: `social:week-pack:${A}:2026-12-14` }, authorization_decision_id: 'd1' },
    ],
    authorization_decisions: [],
  }
}

function setup(data: FakeDb = db()): RecordingSupabase {
  state.fake = makeRecordingSupabase(data)
  return state.fake
}

describe('loadStewardFacts', () => {
  it('读出等审条数、周卡点没点、周卡上排了那一周日子的片在 YouTube 走到哪；没排日子的、别的周的、别的客户的都不混进来', async () => {
    setup()
    const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
    expect(f.review).toEqual({ pending: 2, capped: false, href: `https://app.magicengine.com.au/dashboard/factory?client=${A}`, by: 'pm' })
    expect(f).toMatchObject({ platform_asks: INPUT.platform_asks, broken_station: INPUT.broken_station })
    expect(f.week_card).toMatchObject({ state: 'agreed', week_start: '2026-12-14', week_end: '2026-12-20', approve_on: '2026-12-11', approve_weekday: 5 })
    expect(f.youtube).toMatchObject({ state: 'on', connected: true, card_mode: 'scheduled', truncated: false })
    const films = f.youtube !== 'unread' && f.youtube.state === 'on' ? f.youtube.films : []
    expect(films.map((x) => [x.work_order_id, x.title, x.state, x.scheduled_on])).toEqual([
      ['wo-1', 'Shanghai in 30 seconds', 'needs_link', '2026-12-15'],
      ['wo-2', 'Beijing walls', 'not_uploaded', '2026-12-16'],
    ])
  })

  it('🔴 广告素材不发布也批不了，不算进「等审」；没写交付类型的照样算成片，也不会被素材挤掉', async () => {
    const data = db()
    const asset = (n: number) => ({ id: `m${n}`, client_id: A, status: 'in_review', brief: { remotion: { deliverable: 'asset_only' } } })
    data.content_work_orders = [
      ...Array.from({ length: REVIEW_COUNT_CAP + 5 }, (_, i) => asset(i)),
      { id: 'f1', client_id: A, status: 'in_review', brief: { remotion: { deliverable: 'reel' } } },
      { id: 'f2', client_id: A, status: 'in_review', brief: { remotion: {} } },
      { id: 'f3', client_id: A, status: 'in_review', brief: {} },
    ]
    setup(data)
    expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).review).toMatchObject({ pending: 3, capped: false })
  })

  it('工单读不到 → 等审条数是「读不到」，不是 0', async () => {
    const fake = setup()
    fake.failTables.add('content_work_orders')
    expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).review).toBe('unread')
  })

  it('🔴 只读、点名列、每条读都按这个客户过滤', async () => {
    const fake = setup()
    await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
    expect(fake.ops.length).toBeGreaterThan(0)
    expect(fake.ops.every((o) => o.op === 'select')).toBe(true)
    for (const o of fake.ops) {
      expect(o.columns).not.toBe('*')
      const scoped = o.filters.some((f) => (f.col === 'client_id' || f.col === 'id') && (f.val === A || (Array.isArray(f.val) && f.val.length === 1 && f.val[0] === A)))
      expect(scoped, `${o.table} 没按客户过滤`).toBe(true)
    }
  })

  it('下一张周卡没点过 → 还开着，写明周五 12-11 点', async () => {
    const data = db()
    data.action_runs = []
    setup(data)
    expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).week_card).toMatchObject({ state: 'open', approve_on: '2026-12-11' })
  })

  it('周卡总闸关着 → 周卡记「关着」，不去读确认卡', async () => {
    const fake = setup()
    const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, {})
    expect(f.week_card).toEqual({ state: 'off' })
    expect(fake.ops.some((o) => o.table === 'action_runs')).toBe(false)
    expect(f.youtube).toMatchObject({ card_mode: 'off' })
  })

  it('🔴 过去 24 小时到点自动公开的片：周卡点过头的和没点头的都列出，带片名；更早的、人点公开的、别的客户的不混进来', async () => {
    const data = db()
    const run = (request_id: string, client: string, wo: string, status: string, reason: string | null, detail: Record<string, unknown> | null, at: string) =>
      ({ request_id, client_id: client, work_order_id: wo, stage: 'public_step', status, reason, video_id: null, detail, created_at: at })
    data.youtube_publish_receipts.push(
      run('h1', A, 'wo-1', 'published', null, { authorizationBasis: 'week_card', weekCardRunId: 'run-1' }, '2026-12-06T05:05:00Z'),
      run('h2', A, 'wo-2', 'stopped', 'gates_not_passed', { authorizationBasis: 'week_card', failed: [{ name: '已挂关联长视频' }] }, '2026-12-06T05:05:00Z'),
      run('h3', A, 'wo-next', 'stopped', 'scheduled_no_click', null, '2026-12-06T05:06:00Z'),
      run('old', A, 'wo-undated', 'published', null, { authorizationBasis: 'week_card' }, '2026-12-05T05:00:00Z'),
      run('person', A, 'wo-1', 'published', null, null, '2026-12-06T04:00:00Z'),
      run('other', OTHER, 'wo-9', 'published', null, { authorizationBasis: 'week_card' }, '2026-12-06T05:05:00Z'),
    )
    setup(data)
    const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
    const runs = f.youtube !== 'unread' && f.youtube.state === 'on' ? f.youtube.hour_runs : 'unread'
    expect(runs).not.toBe('unread')
    const list = runs === 'unread' ? [] : runs
    expect(list.map((r) => [r.work_order_id, r.title, r.followed])).toEqual([
      ['wo-next', 'Following week film', false],
      ['wo-1', 'Shanghai in 30 seconds', true],
      ['wo-2', 'Beijing walls', false],
    ])
    expect(list.find((r) => r.work_order_id === 'wo-2')?.text).toContain('YouTube 没跟着发')
    expect(list.find((r) => r.work_order_id === 'wo-next')?.text).toContain('YouTube 不跟着发')
  })

  it('没绑 YouTube 频道 → 记「没开」，不去读 YouTube 回执', async () => {
    const data = db()
    data.clients[0].youtube_channel_id = null
    const fake = setup(data)
    expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).youtube).toEqual({ state: 'no_channel' })
    expect(fake.ops.some((o) => o.table === 'youtube_publish_receipts')).toBe(false)
  })

  it('🔴 工单表读不到 → 等审和周卡上的片记「读不到」，周卡照读；不抛', async () => {
    const fake = setup()
    fake.failTables.add('content_work_orders')
    const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
    expect(f.review).toBe('unread')
    expect(f.youtube).toBe('unread')
    expect(f.week_card).toMatchObject({ state: 'agreed' })
  })

  it('🔴 谁审看客户自己的开关：明确写 true 才归 AI；没写、写错都归人', async () => {
    for (const [config, by] of [[{ ai_review: { enabled: true } }, 'agent'], [{ ai_review: { enabled: 'true' } }, 'pm'], [{ ai_review: true }, 'pm'], [{}, 'pm'], [null, 'pm']] as const) {
      const data = db()
      ;(data.clients as Array<Record<string, unknown>>)[0].factory_config = config
      setup(data)
      expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).review, JSON.stringify(config)).toMatchObject({ pending: 2, by })
    }
  })

  it('🔴 客户设置读不到 → 不知道该谁审，等审、周卡、YouTube 都记「读不到」，不猜', async () => {
    const fake = setup()
    fake.failTables.add('clients')
    const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
    expect(f.week_card).toBe('unread')
    expect(f.youtube).toBe('unread')
    expect(f.review).toBe('unread')
  })

  it('YouTube 回执读不到 → YouTube 记「读不到」，不当成「还没传」', async () => {
    const fake = setup()
    fake.failTables.add('youtube_publish_receipts')
    expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).youtube).toBe('unread')
  })

  describe('图文常设授权那一块', () => {
    const STANDING = { image_post_auto_authorize: { enabled: true, basis: 'PM said so' }, weekly_pack: { approve_weekday: 5 } }
    const run = (startedAt: string, finished: boolean, summary: unknown) => ({
      id: startedAt, job_name: 'daily-plan-auto-publish', started_at: startedAt, finished_at: finished ? startedAt : null, summary,
    })
    const withStanding = (logs: unknown[]) => {
      const data = db()
      ;(data.clients as Array<Record<string, unknown>>)[0].publishing_calendar_config = STANDING
      data.cron_run_logs = logs as never
      return data
    }

    it('没开常设授权 → 记「没开」，不去读运行记录', async () => {
      const fake = setup()
      const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
      expect(f.image_posts).toEqual({ state: 'off' })
      expect(fake.ops.some((o) => o.table === 'cron_run_logs')).toBe(false)
    })

    it('开着 → 取最近跑完的一轮，只列这个客户要人动手的', async () => {
      setup(withStanding([
        run('2026-12-06T18:20:00Z', false, {}),
        run('2026-12-06T17:20:00Z', true, {
          records: [{ client_id: A, plan_id: 'p1', date: '2026-12-08', mode: 'live', result: 'blocked', reason: 'POST_TIME_TOO_CLOSE' }],
          auto_authorize: { records: [
            { client_id: A, plan_id: 'p2', result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: ['2026-12-09'] },
            { client_id: OTHER, plan_id: 'p9', result: 'skipped', reason: 'PLAN_NOT_REVIEWED', dates: ['2026-12-09'] },
          ] },
        }),
      ]))
      const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
      expect(f.image_posts).toMatchObject({ state: 'on', practice: false, href: `https://app.magicengine.com.au/dashboard/clients/${A}/daily-plan` })
      const issues = f.image_posts !== 'unread' && f.image_posts?.state === 'on' ? f.image_posts.issues : []
      expect(issues.map((i) => [i.plan_id, i.dates])).toEqual([['p2', ['2026-12-09']], ['p1', ['2026-12-08']]])
    })

    it('🔴 昨晚「不确定发没发」的那天也列出来（每小时记录只看今天往后）', async () => {
      const data = withStanding([run('2026-12-06T17:20:00Z', true, { records: [] })])
      ;(data as Record<string, unknown>).daily_plan_auto_publish_attempts = [
        { client_id: A, plan_id: 'p1', date: '2026-12-06', status: 'unknown_outcome' },
        { client_id: A, plan_id: 'p1', date: '2026-12-05', status: 'unknown_outcome' },
        { client_id: OTHER, plan_id: 'p9', date: '2026-12-06', status: 'unknown_outcome' },
      ]
      setup(data)
      const f = await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)
      const issues = f.image_posts !== 'unread' && f.image_posts?.state === 'on' ? f.image_posts.issues : []
      expect(issues.map((i) => [i.plan_id, i.dates])).toEqual([['p1', ['2026-12-06']]])
    })

    it('🔴 发布尝试记录读不到 → 读不到，不当成没事', async () => {
      const fake = setup(withStanding([run('2026-12-06T17:20:00Z', true, { records: [] })]))
      fake.failTables.add('daily_plan_auto_publish_attempts')
      expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).image_posts).toBe('unread')
    })

    it('🔴 两小时内没有跑完的一轮 → 读不到，不当成没事', async () => {
      setup(withStanding([run('2026-12-06T10:20:00Z', true, {})]))
      expect((await loadStewardFacts(supabaseAdmin, INPUT, NOW, ON)).image_posts).toBe('unread')
    })
  })
})

