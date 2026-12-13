/**
 * 社媒线六站自测 · 护栏 + 整轮真跑（真读库代码、真判站、真编排、真 Telegram 发送代码；只有数据库和网络是假的）。
 *
 * 护栏 1：只读。整轮唯一的写是运行记录（cron_run_logs）自己那一行；业务表一行不写、不改、不删。
 * 护栏 2：不调任何平台接口，网络只许去 Telegram，而且只发给 ME 自己人的对话编号。
 * 护栏 3：授权内容一个字都不进回执、运行记录、Telegram（连接表只走设置页那个窄读取，只选非密钥列）。
 * 护栏 4：共享代码里没有客户名、客户编号、写库语句、网络调用（逐个文件扫源码，含社媒总管 src/lib/social-steward/）。
 */
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { META_PAGE_SCOPES } from '@/lib/meta-oauth/client'
import { makeRecordingSupabase, type FakeDb, type RecordingSupabase } from './recording-supabase'

const state = vi.hoisted(() => ({ fake: null as RecordingSupabase | null }))
vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: { from: (table: string) => state.fake!.client.from(table), rpc: (name: string) => state.fake!.client.rpc(name) },
}))

import { createSocialSelftestDeps, SOCIAL_LINE_SELFTEST_JOB, socialLineSelftest } from '@/lib/inngest/functions/social-line-selftest'
import { cronRunIdFromInngestRun, startCronRunWithId } from '@/lib/cron/run-logger'
import { runSocialSelftestRound } from '../run'
import { PAGE_ID, iso } from './fixtures'

const A = 'client-a'
const OTHER = 'client-other'
const SECRET = 'SECRET-SHOULD-NEVER-LEAK'
const passThrough = { run: <T,>(_id: string, fn: () => Promise<T>) => fn() }

function db(): FakeDb {
  return {
    clients: [
      { id: A, name: 'Demo Client A', instagram_handle: null, facebook_page_url: 'https://www.facebook.com/demo', tiktok_handle: null, youtube_channel_id: null,
        factory_config: { publish_target: { platform: 'facebook', page_id: PAGE_ID } }, publishing_calendar_config: { weekly_loop: { enabled: true } } },
      { id: OTHER, name: 'Other', publishing_calendar_config: { weekly_loop: { enabled: false } } },
    ],
    platform_oauth_connections: [
      { id: 'c1', client_id: A, provider: 'meta', purpose: 'legacy', account_id: PAGE_ID, display_name: 'Demo Page', status: 'active',
        scopes: [...META_PAGE_SCOPES], token_expiry: new Date(Date.now() + 86_400_000).toISOString(), last_synced_at: iso(30),
        access_token_enc: SECRET, refresh_token_enc: SECRET },
    ],
    social_plans: [{ id: 'p', client_id: A, platform: 'facebook', created_at: new Date(Date.now() - 86_400_000).toISOString(), plan_data: { planKind: 'weekly_slot_plan_v1', weekStart: '2026-11-30', items: [{ format: 'reel' }] } }],
    content_work_orders: [
      { id: 'o1', client_id: A, status: 'published', created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(), updated_at: new Date().toISOString(),
        angle_source: { source: 'me_upload_entry' }, output: { video_path: 'a.mp4', maliang_check: { status: 'pass' } },
        review_ref: { approved_at: iso(1), approved_by: 'pm@example.com' },
        published_ref: { platform: 'facebook', video_state: 'DRAFT', post_id: 'v1', published_at: new Date(Date.now() - 2 * 86_400_000).toISOString() } },
    ],
    social_post_measurement_receipts: [],
    story_items: [],
    daily_plan_auto_publish_attempts: [],
    youtube_publish_receipts: [],
    cron_run_logs: [],
  }
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  state.fake = makeRecordingSupabase(db())
  state.fake.allowWrite.add('cron_run_logs')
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

describe('整轮真跑（只有数据库和网络是假的）', () => {
  it('🔴 只读：唯一的写是运行记录那一行；网络只去 Telegram 一次、只发给 ME 自己人', async () => {
    const receipt = await runSocialSelftestRound(passThrough, createSocialSelftestDeps(), 'inngest-run-1', { trigger: 'cron', dryRun: false })

    const writes = state.fake!.ops.filter(o => o.op !== 'select')
    expect(writes.length).toBeGreaterThan(0)
    expect(new Set(writes.map(o => o.table))).toEqual(new Set(['cron_run_logs']))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }]
    expect(url).toMatch(/^https:\/\/api\.telegram\.org\/bot[^/]+\/sendMessage$/)
    const body = JSON.parse(init.body) as { chat_id: string; text: string }
    expect(body.chat_id).toBe('42')
    // 社媒这条线每天只推这一条：只有要 PM 做的事；自测那一行只在回执里
    expect(body.text).toBe(receipt.message)
    expect(receipt.line_sent).toBe(receipt.message)
    expect(receipt.line).toBe('社媒自测：6 站通了 3 站，断在第 4 站「发布」；Facebook 授权快到期、Instagram 没连、YouTube 没连、TikTok 没连')
    expect(body.text).toMatch(/^社媒总管｜\d{2}-\d{2} 周./)
    expect(body.text).not.toContain('自测')
    expect(receipt.agent_items.map(i => i.kind)).toEqual(expect.arrayContaining(['platform_check', 'station_broken']))

    const log = state.fake!.db.cron_run_logs.find(r => r.job_name === SOCIAL_LINE_SELFTEST_JOB && r.status === 'completed')
    expect(log?.status).toBe('completed')
  })

  it('🔴 授权内容一个字都不进回执、运行记录、Telegram；连接表只选非密钥列', async () => {
    const receipt = await runSocialSelftestRound(passThrough, createSocialSelftestDeps(), 'inngest-run-2', { trigger: 'cron', dryRun: false })
    expect(JSON.stringify(receipt)).not.toContain(SECRET)
    expect(JSON.stringify(state.fake!.db.cron_run_logs)).not.toContain(SECRET)
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(SECRET)
    const connReads = state.fake!.ops.filter(o => o.table === 'platform_oauth_connections')
    expect(connReads).toHaveLength(1)
    expect(connReads[0].columns).not.toBe('*')
    expect(connReads[0].columns).not.toMatch(/_enc|error_message/)
  })

  it('🔴 总管读周卡、YouTube 回执这些块时也只读：周卡总闸开、绑了频道，唯一的写仍是运行记录，网络仍只去 Telegram 一次', async () => {
    vi.stubEnv('WEEKLY_PACK_APPROVAL_ENABLED', 'true')
    state.fake!.db.clients[0].youtube_channel_id = 'UCabcdefghijklmnopqrstuv'
    const receipt = await runSocialSelftestRound(passThrough, createSocialSelftestDeps(), 'inngest-run-4', { trigger: 'cron', dryRun: false })
    const writes = state.fake!.ops.filter(o => o.op !== 'select')
    expect(new Set(writes.map(o => o.table))).toEqual(new Set(['cron_run_logs']))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(state.fake!.ops.filter(o => o.table === 'platform_oauth_connections')).toHaveLength(1)
    expect(state.fake!.ops.some(o => o.table === 'action_runs')).toBe(true)
    expect(state.fake!.ops.some(o => o.table === 'youtube_publish_receipts')).toBe(true)
    expect(receipt.steward?.[0]).toMatchObject({ client_id: A, review: { pending: 0 }, week_card: { state: 'open' }, youtube: { state: 'on' } })
  })

  it('名单没填 → 不发任何网络请求，运行记录记失败、写明没推出去', async () => {
    vi.stubEnv('ADS_ALERT_OPS_CHAT_IDS', '')
    const receipt = await runSocialSelftestRound(passThrough, createSocialSelftestDeps(), 'inngest-run-3', { trigger: 'cron', dryRun: false })
    expect(receipt.delivery).toBe('no_chat_ids')
    expect(fetchMock).not.toHaveBeenCalled()
    const log = state.fake!.db.cron_run_logs.find(r => r.status === 'failed')
    expect(String(log?.error_message ?? '')).toContain('没推出去（no_chat_ids）')
  })
})

describe('失败收口真跑（真 onFailure、真运行记录代码、真 Telegram 发送代码；只有数据库和网络是假的）', () => {
  type OnFailure = (ctx: { event: { name: string; ts: number; data: Record<string, unknown> }; error: Error }) => Promise<void>
  const onFailure = (socialLineSelftest.opts as unknown as { onFailure: OnFailure }).onFailure

  async function failRun(runId: string, original: { name: string; data: Record<string, unknown> }) {
    await startCronRunWithId(SOCIAL_LINE_SELFTEST_JOB, cronRunIdFromInngestRun(runId))
    await onFailure({ event: { name: 'inngest/function.failed', ts: Date.now(), data: { run_id: runId, event: original, error: { message: 'stories_read_failed' } } }, error: new Error('stories_read_failed') })
    return state.fake!.db.cron_run_logs.find(r => r.id === cronRunIdFromInngestRun(runId))
  }

  it('手动叫醒那一轮失败 → 运行记录记失败，再推一次「今天这轮没跑完」', async () => {
    const log = await failRun('fail-manual', { name: 'social.line_selftest.requested', data: {} })
    expect(log?.status).toBe('failed')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = JSON.parse((fetchMock.mock.calls[0] as [string, { body: string }])[1].body) as { text: string }
    expect(body.text).toContain('今天这轮没跑完')
  })

  it('🔴 演练那一轮失败 → 只记失败，网络一次都不碰', async () => {
    const log = await failRun('fail-dry', { name: 'social.line_selftest.requested', data: { dry_run: true } })
    expect(log?.status).toBe('failed')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('🔴 源码护栏：共享代码里没有写库、网络调用、授权字段、客户名和客户编号', () => {
  const dir = join(__dirname, '..')
  const stewardDir = join(__dirname, '../../social-steward')
  const files = [
    ...readdirSync(dir).filter(f => f.endsWith('.ts')).map(f => join(dir, f)),
    // 社媒总管跟自测在同一轮里跑、推同一条，护栏一样
    ...readdirSync(stewardDir).filter(f => f.endsWith('.ts')).map(f => join(stewardDir, f)),
    join(__dirname, '../../inngest/functions/social-line-selftest.ts'),
  ]

  it.each(files)('%s', file => {
    const src = readFileSync(file, 'utf8')
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/)
    expect(src).not.toMatch(/\bfetch\(/)
    // 主机器人服务器只发不收：不挂接收地址、不读消息、不接仓库里现成的接收入口（接了会顶掉 PM 电脑上的收信程序）
    expect(src).not.toMatch(/setWebhook|getUpdates|webhooks\/telegram/)
    expect(src).not.toMatch(/access_token|refresh_token|_enc\b/)
    expect(src).not.toMatch(/select\(\s*['"]\*['"]\s*\)/)
    expect(src).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)
    expect(src).not.toMatch(/\bCTS\b|Oztop|Roman|East Inter|Kiwi Silk/i)
  })
})
