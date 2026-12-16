/**
 * 读事实：只读、点名列、每条读都按客户过滤；读不到就抛，不当成「没有记录」。
 * 数据库换成会记账的假库（照真表的列名和形状填行）；读的代码是真的。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordingSupabase, type FakeDb, type RecordingSupabase } from './recording-supabase'

const state = vi.hoisted(() => ({ fake: null as RecordingSupabase | null }))
vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: { from: (table: string) => state.fake!.client.from(table) },
}))

import { supabaseAdmin } from '@/lib/supabase'
import { listExamClients, loadLineFacts } from '../load'
import { NOW, PAGE_ID, iso } from './fixtures'

const A = 'client-a'
const B = 'client-b'

function seed(): FakeDb {
  return {
    clients: [
      { id: A, name: 'Demo Client A', instagram_handle: null, facebook_page_url: 'https://www.facebook.com/demo', tiktok_handle: null, youtube_channel_id: null,
        factory_config: { publish_target: { platform: 'facebook', page_id: PAGE_ID }, auto_order_enabled: false },
        publishing_calendar_config: { weekly_loop: { enabled: true } } },
      { id: B, name: 'Other Client', publishing_calendar_config: { weekly_loop: { enabled: false } } },
    ],
    social_plans: [
      { id: 'plan-a', client_id: A, platform: 'facebook', created_at: iso(3), plan_data: { planKind: 'weekly_slot_plan_v1', weekStart: '2026-11-30', status: 'draft', items: [{ format: 'reel' }, { format: 'story' }, { format: 'story' }] } },
      { id: 'daily-a', client_id: A, platform: 'facebook', created_at: iso(2), plan_data: { plan_kind: 'campaign_daily_v1' } },
      { id: 'plan-b', client_id: B, platform: 'facebook', created_at: iso(1), plan_data: { planKind: 'weekly_slot_plan_v1', items: [{ format: 'reel' }] } },
    ],
    content_work_orders: [
      { id: 'o1', client_id: A, status: 'published', created_at: iso(5), updated_at: iso(4), angle_source: { source: 'me_upload_entry' },
        output: { video_path: 'a/b.mp4', maliang_check: { status: 'pass' } }, review_ref: { approved_at: iso(4), approved_by: 'pm@example.com' },
        published_ref: { platform: 'facebook', video_state: 'DRAFT', post_id: 'v1', published_at: iso(4) } },
      { id: 'o-old-public', client_id: A, status: 'published', created_at: iso(60), updated_at: iso(59), angle_source: { type: 'content_pillar' },
        output: { video_path: 'x.mp4' }, review_ref: { approved_at: iso(59), approved_by: 'pm@example.com' },
        published_ref: { platform: 'facebook', video_state: 'PUBLISHED', video_id: 'v9', post_id: 'v9', published_at: iso(59) } },
      { id: 'o-b', client_id: B, status: 'published', created_at: iso(2), updated_at: iso(2), angle_source: { type: 'content_pillar' },
        output: { video_path: 'y.mp4' }, review_ref: {}, published_ref: { platform: 'facebook', video_state: 'PUBLISHED', post_id: 'vb', published_at: iso(2) } },
    ],
    social_post_measurement_receipts: [
      { client_id: A, post_id: `${PAGE_ID}_v9`, window_hours: 72, status: 'ok', measured_at: iso(56), created_at: iso(56) },
      { client_id: A, post_id: 'x', window_hours: 4, status: 'ok', measured_at: iso(5), created_at: iso(5) },
      { client_id: B, post_id: 'vb', window_hours: 72, status: 'ok', measured_at: iso(1), created_at: iso(1) },
    ],
    story_items: [
      { client_id: A, channel: 'facebook_story', status: 'SENT', sent_at: iso(1) },
      { client_id: A, channel: 'facebook_story', status: 'SENT', sent_at: iso(30) },
      { client_id: A, channel: 'facebook_story', status: 'PENDING', sent_at: null },
      { client_id: B, channel: 'facebook_story', status: 'SENT', sent_at: iso(0, 1) },
    ],
    daily_plan_auto_publish_attempts: [{ client_id: B, status: 'published', scheduled_publish_time: iso(1) }],
    youtube_publish_receipts: [
      { client_id: A, status: 'dry_run_ok', no_publish: true, created_at: iso(2) },
      { client_id: B, status: 'published', no_publish: false, created_at: iso(3) },
    ],
  }
}

const opts = { loadConnections: vi.fn(async () => []), instagramAvailable: false }

beforeEach(() => {
  state.fake = makeRecordingSupabase(seed())
  opts.loadConnections.mockClear()
})

describe('读事实', () => {
  it('只考开着每周社媒循环的客户', async () => {
    expect(await listExamClients(supabaseAdmin)).toEqual([A])
  })

  it('把一个客户的事实整理好：每周计划、工单、读数、Story、YouTube；别家客户的行一条不进来', async () => {
    const f = await loadLineFacts(supabaseAdmin, A, NOW, opts)
    expect(f.client_name).toBe('Demo Client A')
    expect(f.social_facts.facebookPublishPageId).toBe(PAGE_ID)
    expect(f.plans).toHaveLength(1)
    expect(f.plans[0]).toMatchObject({ week_start: '2026-11-30', item_count: 3, formats: { reel: 1, story: 2 } })
    expect(f.orders.map(o => o.id)).toEqual(['o1'])
    expect(f.orders[0]).toMatchObject({ source_kind: 'uploaded', has_video: true, maliang: 'pass', approved: true })
    expect(f.public_orders.map(o => o.id)).toEqual(['o-old-public'])
    expect(f.public_orders[0].published).toMatchObject({ ref: 'v9', video_state: 'PUBLISHED', estimated: false })
    expect(f.measurements).toEqual([]) // 72 小时那条在 4 周之前，4 小时那条不算
    expect(f.stories).toEqual({ sent_in_window: 1, last_sent_at: iso(1) })
    expect(f.daily_plan_posts.last_published_at).toBeNull()
    expect(f.youtube.last_published_at).toBeNull()
    expect(opts.loadConnections).toHaveBeenCalledWith(A)
  })

  it('🔴 只读、点名列；每条读都按客户过滤；连接表一次都不碰（连接走设置页那个窄读取）', async () => {
    await loadLineFacts(supabaseAdmin, A, NOW, opts)
    const ops = state.fake!.ops
    expect(ops.length).toBeGreaterThan(0)
    for (const op of ops) {
      expect(op.op).toBe('select')
      expect(op.columns).not.toBe('*')
      expect(op.columns ?? '').not.toMatch(/token|secret|password/i)
      const scoped = op.filters.some(f => f.op === 'eq' && (f.col === 'client_id' || (op.table === 'clients' && f.col === 'id')) && f.val === A)
      expect(scoped, `${op.table} 没按客户过滤`).toBe(true)
    }
    expect(ops.map(o => o.table)).not.toContain('platform_oauth_connections')
    expect(ops.map(o => o.table)).not.toContain('social_sources')
  })

  it('排计划的节奏跟每周出稿的分发同一套判断：默认周四；开着社媒 agent 就每天；出草稿日从客户设置读', async () => {
    expect((await loadLineFacts(supabaseAdmin, A, NOW, opts)).plan_cadence).toEqual({ daily: false, draft_weekday: 4 })
    state.fake!.db.clients[0].publishing_calendar_config = { weekly_loop: { enabled: true }, social_agent: { enabled: true }, weekly_pack: { draft_weekday: 7 } }
    expect((await loadLineFacts(supabaseAdmin, A, NOW, opts)).plan_cadence).toEqual({ daily: true, draft_weekday: 7 })
  })

  it('「最近一次真发出去」只认现在以前的：排到将来的帖子、没有时间的行都不算', async () => {
    state.fake!.db.daily_plan_auto_publish_attempts = [
      { client_id: A, status: 'published', scheduled_publish_time: iso(-2) },
      { client_id: A, status: 'published', scheduled_publish_time: null },
      { client_id: A, status: 'published', scheduled_publish_time: iso(6) },
    ]
    state.fake!.db.youtube_publish_receipts = [
      { client_id: A, status: 'published', no_publish: false, created_at: iso(-1) },
      { client_id: A, status: 'published', no_publish: false, created_at: iso(8) },
    ]
    const f = await loadLineFacts(supabaseAdmin, A, NOW, opts)
    expect(f.daily_plan_posts.last_published_at).toBe(iso(6))
    expect(f.youtube.last_published_at).toBe(iso(8))
  })

  it('YouTube 窗口内公开条数只认带授权人的、往回看窗口内的、现在以前的', async () => {
    state.fake!.db.youtube_publish_receipts = [
      { client_id: A, status: 'published', no_publish: false, created_at: iso(2), authorized_by: 'pm@example.com' },
      { client_id: A, status: 'published', no_publish: false, created_at: iso(3), authorized_by: null },
      { client_id: A, status: 'published', no_publish: false, created_at: iso(40), authorized_by: 'pm@example.com' },
      { client_id: A, status: 'published', no_publish: false, created_at: iso(-1), authorized_by: 'pm@example.com' },
      { client_id: A, status: 'blocked', no_publish: true, created_at: iso(1), authorized_by: 'pm@example.com' },
      { client_id: B, status: 'published', no_publish: false, created_at: iso(1), authorized_by: 'pm@example.com' },
    ]
    const f = await loadLineFacts(supabaseAdmin, A, NOW, opts)
    expect(f.youtube).toEqual({ last_published_at: iso(2), published_in_window: 1 })
  })

  it('任何一张表读不到 → 抛错（让这一步重跑），不当成没有记录', async () => {
    state.fake!.failTables.add('story_items')
    await expect(loadLineFacts(supabaseAdmin, A, NOW, opts)).rejects.toThrow('stories_read_failed')
  })
})
