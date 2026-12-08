/**
 * publish-worker 发布正文红线闸测试(补 B10)。
 *
 * 为什么要做成集成测试而不是纯函数测试:这里要证明的不是「扫描函数会算对」,而是
 * 「扫描**真的被接进了发布路径**」。把闸拆成纯函数单测,恰恰证明不了它有没有被调用 ——
 * 而「有实现、没接上」正是这个 bug 本身的形态(红线扫描一直存在于交付环节,却从未
 * 覆盖真正发出去的那串文案)。
 *
 * 发布正文取分镜文案;CTA 与带追踪参数的落地页链接必须放在首评。
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn(async () => ({ event_ids: ['evt-1'] })) }))
const factSource = vi.hoisted(() => ({ load: vi.fn() }))
vi.mock('@/lib/social/weekly-loop/fact-aliases', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/social/weekly-loop/fact-aliases')>()),
  loadSocialFactSource: (...args: unknown[]) => factSource.load(...args),
}))
vi.mock('./facebook-reel-adapter', () => ({
  facebookReelAdapter: {
    publish: vi.fn(),
    findExisting: vi.fn(async () => null),
    recoverStarted: vi.fn(),
    ensureFirstComment: vi.fn(async () => 'comment-1'),
  },
}))

import { LEGACY_INTERRUPTED_REASON, anchoredVideoId, runPublishWorker } from './publish-worker'
import { supabaseAdmin } from '@/lib/supabase'
import { facebookReelAdapter } from './facebook-reel-adapter'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { REEL_AUTO_CHECK_KEYS, REEL_HUMAN_CHECK_KEYS } from '@/lib/social/content-review'

// 默认夹具 = 切换日(2026-10-23)之前批准的旧版清单；不写死时间的话，过了切换日这些用例会被当成「必须第三版」而失败
const LEGACY_APPROVED_AT = '2026-10-20T00:00:00.000Z'

const mockFrom = vi.mocked(supabaseAdmin.from)
const mockPublish = vi.mocked(facebookReelAdapter.publish)
const mockFindExisting = vi.mocked(facebookReelAdapter.findExisting)
const mockRecoverStarted = vi.mocked(facebookReelAdapter.recoverStarted!)

const CLIENT_ID = 'c0000000-0000-0000-0000-000000000000'
const WO_ID = 'wo-publish-1'

interface Scenario {
  redlines: string[]
  excludedTopics?: string[]
  endcard: Record<string, unknown>
  /** 模拟红线查询失败(fail-closed 用例) */
  redlineQueryError?: boolean
  checklistReady?: boolean
  noAngle?: boolean
  /** 上次上传到一半崩了:留着 provisional 回执 */
  interrupted?: boolean
  /** 模拟「幂等锚(provisional 回执)」写库失败 */
  anchorWriteError?: boolean
  /** brief.remotion.deliverable 取值;'asset_only' = 素材,绝不可发布 */
  deliverable?: string
  /** review_ref.checklist_version(防降级用例:带 v3 版本号但清单是旧的) */
  checklistVersion?: string
  /** review_ref.approved_at(切换日用例) */
  approvedAt?: string
  /** brief.engine = external_upload with no talent_consent (consent gate cases) */
  externalNoConsent?: boolean
  /** Post copy (the only segment caption) for catalog fact re-check cases */
  segmentCaption?: string
  /** published_ref on the claimed row (overrides `interrupted`) */
  priorRef?: Record<string, unknown> | null
  /** publish_attempts on the claimed row */
  attempts?: number
  /** Nothing due; only an order the old recovery gave up on (picked up by the legacy query) */
  legacyOnly?: boolean
}

/** 记录所有对 content_work_orders 的 update payload,用来断言最终状态 */
let woUpdates: Record<string, unknown>[]
/** 记录所有 insert payload,用来断言三落库内容 */
let inserts: { table: string; payload: Record<string, unknown> }[]

function installMocks(s: Scenario) {
  woUpdates = []
  inserts = []
  let claimed = false

  mockFrom.mockImplementation((table: string) => {
    const ctx: { select: string; isUpdate: boolean; payload: Record<string, unknown> | null; legacyQuery: boolean } = {
      select: '', isUpdate: false, payload: null, legacyQuery: false,
    }

    const resolve = (): { data: unknown; error: unknown } => {
      if (table === 'content_work_orders') {
        if (ctx.isUpdate) {
          woUpdates.push(ctx.payload ?? {})
          if (s.anchorWriteError && (ctx.payload?.published_ref as { provisional?: boolean } | undefined)?.provisional) {
            return { data: null, error: { message: 'db down' } }
          }
          // claimOne 的条件 UPDATE:返回领到的工单整行
          if (ctx.payload?.status === 'publishing') {
            return {
              data: {
                id: WO_ID,
                client_id: CLIENT_ID,
                master_brief_id: 'mb-1',
                publish_attempts: s.attempts ?? 0,
                published_ref: s.priorRef !== undefined ? s.priorRef : (s.interrupted ? { provisional: true, video_id: 'v1' } : null),
                review_ref: s.checklistReady === false ? {} : { ...(s.checklistVersion === undefined ? {} : { checklist_version: s.checklistVersion }), approved_at: s.approvedAt ?? LEGACY_APPROVED_AT, checklist_human: REEL_HUMAN_CHECK_KEYS.map(key => ({
                  key, judge: 'HUMAN', outcome: 'PASS', detail: null,
                  source_ref: key.startsWith('factual_') ? 'https://example.test/source' : null,
                })) },
                output: {
                  video_path: 'renders/c/wo/final.mp4',
                  ...(s.checklistReady === false ? {} : {
                    quality_checklist_auto: REEL_AUTO_CHECK_KEYS.map(key => ({ key, judge: 'AUTO', outcome: 'PASS', detail: 'measured', source_ref: null })),
                  }),
                },
                brief: { ...(s.externalNoConsent ? { engine: 'external_upload' } : {}), ...(s.noAngle ? {} : { angle: 'X' }), ...(s.deliverable === undefined ? {} : { remotion: { deliverable: s.deliverable } }), copy: { segments: [{ caption: s.segmentCaption ?? 'Explore with us' }], endcard: s.endcard } },
              },
              error: null,
            }
          }
          return { data: null, error: null }
        }
        // claimOne 的候选查询:只给一次,避免无限领。legacyQuery = 旧恢复放弃过的单(用 .is 查 next_retry_at 为空)
        if (claimed) return { data: null, error: null }
        if (ctx.legacyQuery !== Boolean(s.legacyOnly)) return { data: null, error: null }
        claimed = true
        return { data: { id: WO_ID, status: s.legacyOnly ? 'publish_failed' : 'approved' }, error: null }
      }

      if (table === 'clients') {
        if (ctx.select.includes('brand_redline_phrases')) {
          return s.redlineQueryError
            ? { data: null, error: { message: 'boom' } }
            : { data: { brand_redline_phrases: s.redlines }, error: null }
        }
        return {
          data: { factory_config: { publish_target: { platform: 'facebook', page_id: '1616575215312482' } } },
          error: null,
        }
      }

      if (table === 'master_briefs') {
        return ctx.select.includes('excluded_topics')
          ? { data: { excluded_topics: s.excludedTopics ?? [] }, error: null }
          : { data: { brand_name: 'CTS Tours' }, error: null }
      }

      return { data: null, error: null } // 三落库等
    }

    const builder: Record<string, unknown> = {}
    for (const m of ['eq', 'or', 'order', 'limit', 'maybeSingle', 'single']) builder[m] = () => builder
    builder.is = () => { ctx.legacyQuery = true; return builder }
    builder.select = (cols?: string) => { ctx.select = cols ?? ''; return builder }
    builder.update = (p: Record<string, unknown>) => { ctx.isUpdate = true; ctx.payload = p; return builder }
    builder.insert = (p: Record<string, unknown>) => { inserts.push({ table, payload: p }); return builder }
    ;(builder as { then: unknown }).then = (r: (v: { data: unknown; error: unknown }) => unknown) => r(resolve())
    return builder as never
  })

  // 视频 URL HEAD 校验
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true,
    headers: { get: (h: string) => (h === 'content-type' ? 'video/mp4' : '123456') },
  })))
}

const run = () => runPublishWorker({ draft: true, workerId: 'test' })
const finalStatus = () => woUpdates.filter((u) => 'status' in u).at(-1)

beforeEach(() => {
  vi.clearAllMocks()
  mockFindExisting.mockResolvedValue(null)
  mockPublish.mockResolvedValue({ platform: 'facebook', post_id: 'p1', permalink: 'https://fb/p1', video_state: 'DRAFT' } as never)
})

describe('发布正文红线闸', () => {
  it('🔴 发布正文命中红线 → 不发布', async () => {
    installMocks({ redlines: ['affordable'], endcard: { cta: 'Affordable floors, call today', url: 'https://x.test' } })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.result).toBe('failed')
    expect(r.detail).toBe('redline_hit')
  })

  it('🔴 命中后置终态,不排重试(重试只会每轮重扫同一串文案)', async () => {
    installMocks({ redlines: ['affordable'], endcard: { cta: 'Affordable floors', url: 'https://x.test' } })
    await run()

    const last = finalStatus()!
    expect(last.status).toBe('publish_failed')
    expect(last.next_retry_at).toBeNull()
  })

  it('🔴 红线只在发布正文里、不在交付文案里,照样拦得住(两串字本就不同)', async () => {
    // 交付时扫的是 output.caption —— 这里刻意让它干净,红线只藏在 endcard.offer 里
    installMocks({ redlines: ['$35.50'], endcard: { cta: 'Shop now', offer: ['Clearance from $35.50/m²'], url: 'https://x.test' } })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('redline_hit')
  })

  it('brief 的排除话题同样生效', async () => {
    installMocks({ redlines: [], excludedTopics: ['competitor tiles'], endcard: { cta: 'Better than competitor tiles', url: 'https://x.test' } })
    expect((await run()).detail).toBe('redline_hit')
  })

  it('🔴 红线查询失败 → 保守不发(fail-closed:查不到 ≠ 没有)', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Totally clean copy', url: 'https://x.test' }, redlineQueryError: true })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.result).toBe('failed')
  })

  it('干净文案 → 正常发布(闸不误伤)', async () => {
    installMocks({ redlines: ['affordable', '$35.50'], endcard: { cta: 'Book your China tour', url: 'https://ctstours.co.nz' } })
    const r = await run()

    expect(mockPublish).toHaveBeenCalledTimes(1)
    expect(r.result).toBe('drafted')
    expect(finalStatus()!.status).toBe('published')
    const stored = finalStatus()!.published_ref as { video_state?: string }
    expect(stored.video_state).toBe('DRAFT')
  })

  it('🔴 live publish of an external upload without on-camera consent is refused before any provider call', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, externalNoConsent: true })
    const r = await runPublishWorker({ draft: false, workerId: 'test' })

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('consent_blocked')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('🔴 live publish waits (retry later) when the tour catalog cannot be read — never publishes unchecked', async () => {
    factSource.load.mockResolvedValue({ ok: false, reason: 'load_failed' })
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' } })
    const r = await runPublishWorker({ draft: false, workerId: 'test' })

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('fact_check_blocked')
    expect(finalStatus()?.next_retry_at).not.toBeNull()
  })

  it('🔴 live publish of a reel that no longer matches the catalog is refused for good (16 days vs 19)', async () => {
    factSource.load.mockResolvedValue({ ok: true, catalogVersion: 13, aliasesByTourId: {}, tours: [{
      id: 't1', slug: 'x', name: 'Acme — X', destination: 'china', tier: 'signature', title: null, durationText: '19 Days',
      displayPriceText: null, highlights: [], inclusions: [], exclusions: [], singleSupplement: null, soldOut: false,
      managesDepartures: false, isActive: true, departures: [],
    }] })
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, segmentCaption: '16 days across China' })
    const r = await runPublishWorker({ draft: false, workerId: 'test' })

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('fact_check_blocked')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('🔴 already public on the platform (recovery): recorded even when the catalog is unreadable, but no first comment', async () => {
    factSource.load.mockResolvedValue({ ok: false, reason: 'load_failed' })
    mockFindExisting.mockResolvedValue({ platform: 'facebook', post_id: 'p1', video_id: 'v1', permalink: 'https://fb/p1', video_state: 'PUBLISHED', published_at: '2026-11-04T00:00:00+0000' } as never)
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' } })
    const r = await runPublishWorker({ draft: false, workerId: 'test' })

    // Recorded as what it really is (public), just without the first comment.
    expect(r.result).toBe('published')
    expect(vi.mocked(facebookReelAdapter.ensureFirstComment)).not.toHaveBeenCalled()
    expect(mockPublish).not.toHaveBeenCalled()
  })

  it('live publish goes ahead for a client with no published tour catalog (not applicable)', async () => {
    factSource.load.mockResolvedValue({ ok: false, reason: 'catalog_not_published' })
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' } })
    await runPublishWorker({ draft: false, workerId: 'test' })

    expect(mockPublish).toHaveBeenCalledTimes(1)
  })

  it('a draft publish never reads the catalog', async () => {
    factSource.load.mockClear()
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' } })
    await run()

    expect(factSource.load).not.toHaveBeenCalled()
  })

  it('a draft publish of the same external upload is allowed (drafts are not public)', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, externalNoConsent: true })
    await run()

    expect(mockPublish).toHaveBeenCalledTimes(1)
  })

  it('legacy approved row without checklist is quarantined before provider access', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, checklistReady: false })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('approval_checklist_incomplete')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('🔴 asset_only 素材即使被置成 approved 也不发布,且置终态不排重试', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, deliverable: 'asset_only' })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('asset_only_not_publishable')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('deliverable 拼错不当素材放行,也不当素材拦截(按成片正常发布)', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, deliverable: 'asset-only' })
    await run()

    expect(mockPublish).toHaveBeenCalled()
  })

  it('🔴 防降级:带 v3 版本号的批准回执缺「单独看得懂」一项 → 不发布，置终态', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, checklistVersion: 'v3' })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('approval_checklist_incomplete')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('🔴 切换日之后批准但没有版本号的（旧形状）回执 → 不发布；切换日之前批准的旧回执照常发布', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, approvedAt: '2026-10-23T00:00:01.000Z' })
    const late = await run()
    expect(mockPublish).not.toHaveBeenCalled()
    expect(late.detail).toBe('approval_checklist_incomplete')

    vi.clearAllMocks()
    mockFindExisting.mockResolvedValue(null)
    mockPublish.mockResolvedValue({ platform: 'facebook', post_id: 'p1', permalink: 'https://fb/p1', video_state: 'DRAFT' } as never)
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz/x?utm_source=a' }, approvedAt: '2026-10-22T23:59:59.000Z' })
    await run()
    expect(mockPublish).toHaveBeenCalled()
  })

  it('正文使用分镜文案,CTA 与追踪链接放首评', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', offer: ['Save 20%', 'Ends Friday'], url: 'https://ctstours.co.nz' } })
    await run()

    expect(mockPublish).toHaveBeenCalledWith(
      expect.objectContaining({
        caption: 'Explore with us',
        firstComment: expect.stringContaining('Book now\nSave 20% · Ends Friday\nhttps://ctstours.co.nz/?utm_source=facebook&utm_medium=organic_social'),
      }),
    )
  })
})

describe('幂等锚写库', () => {
  const startThenPublish = () => mockPublish.mockImplementation(async args => {
    await args.onStarted?.('vid-1')
    return { platform: 'facebook', post_id: 'p1', video_state: 'DRAFT' } as never
  })

  it('🔴 锚点(provisional 回执)写库失败 → 中止发布并置失败,不能当没事继续上传', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, anchorWriteError: true })
    startThenPublish()
    const r = await run()
    expect(r.result).toBe('failed')
    expect(r.detail).toBe('publish_error')
    expect(finalStatus()!.status).toBe('publish_failed')
  })

  it('锚点写库成功 → 照常发布', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' } })
    startThenPublish()
    expect((await run()).result).toBe('drafted')
    expect(woUpdates.some(u => (u.published_ref as { video_id?: string } | undefined)?.video_id === 'vid-1')).toBe(true)
  })
})

describe('发布记录与失败原因', () => {
  it('publish failure writes a token-free reject_reason', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' } })
    mockPublish.mockRejectedValueOnce(new Error('FB upload 失败 400: access_token=EAAfaketokenfaketokenfaketoken1234 https://graph.facebook.com/x'))
    await run()

    const last = finalStatus()!
    expect(last.status).toBe('publish_failed')
    expect(typeof last.reject_reason).toBe('string')
    expect(String(last.reject_reason)).toContain('FB upload 失败 400')
    expect(String(last.reject_reason)).not.toContain('EAAfake')
    expect(String(last.reject_reason)).not.toContain('graph.facebook.com')
  })

  it('a successful publish clears the old reason and labels the vendor by channel, not customer', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' } })
    await run()

    expect(finalStatus()).toMatchObject({ status: 'published', reject_reason: null })
    const fw = inserts.find((i) => i.table === 'flywheel_actions')
    expect(fw?.payload.vendor).toBe('meta_graph')
    expect(JSON.stringify(inserts)).not.toContain('oztop')
  })

  it('title falls back to the brand name, never the placeholder "factory reel"', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, noAngle: true })
    mockPublish.mockResolvedValue({ platform: 'facebook', post_id: 'p1', permalink: 'https://fb/p1', video_state: 'PUBLISHED' } as never)
    await run()

    const ex = inserts.find((i) => i.table === 'execution_items')
    expect(String(ex?.payload.title)).toContain('CTS Tours')
    expect(String(ex?.payload.title)).not.toContain('factory reel')
  })

  it('a draft receipt is not booked as sent and does not start readback', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' } })
    await run()

    expect(sendInngestEvent).not.toHaveBeenCalled()
    expect(inserts.find((i) => i.table === 'execution_items')).toBeUndefined()
    const log = inserts.find((i) => i.table === 'fde_work_logs')
    expect(String(log?.payload.summary)).toContain('草稿已上传')
    expect(String(log?.payload.summary)).not.toContain('已发到')
  })

  it('a receipt without a Meta state is a failure with a reason, not a publish', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' } })
    mockPublish.mockResolvedValue({ platform: 'facebook', post_id: 'p1', permalink: 'https://fb/p1' } as never)
    const r = await run()

    expect(r).toMatchObject({ result: 'failed', detail: 'publish_state_unconfirmed' })
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
    expect(String(finalStatus()!.reject_reason)).toContain('没有确认')
    expect(sendInngestEvent).not.toHaveBeenCalled()
    expect(inserts.find((i) => i.table === 'flywheel_actions')).toBeUndefined()
  })

  it('interrupted upload is not re-sent and tells the PM to check manually', async () => {
    installMocks({ redlines: [], endcard: { cta: 'Book now', url: 'https://ctstours.co.nz' }, interrupted: true })
    mockRecoverStarted.mockResolvedValue({ kind: 'mismatch', reason: '视频 v1 的描述里没有本工单的零宽标记' })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('interrupted_verify_manual')
    expect(String(finalStatus()!.reject_reason)).toContain('中断')
  })
})

describe('中断恢复:按本地视频号直接读,绝不第二次上传', () => {
  const endcard = { cta: 'Book now', url: 'https://ctstours.co.nz' }
  const draftRef = { platform: 'facebook', page_id: 'page-test-1', post_id: 'v1', video_id: 'v1', published_at: '2026-12-07T23:05:00.000Z', video_state: 'DRAFT' }

  it('🔴 the anchored draft is confirmed by its own id → recorded as a draft; no list scan, no upload', async () => {
    installMocks({ redlines: [], endcard, interrupted: true })
    mockRecoverStarted.mockResolvedValue({ kind: 'confirmed', ref: draftRef } as never)
    const r = await run()

    expect(mockRecoverStarted).toHaveBeenCalledWith(expect.objectContaining({ videoId: 'v1', idempotencyTag: WO_ID }))
    expect(mockFindExisting).not.toHaveBeenCalled()
    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.result).toBe('drafted')
    expect(finalStatus()).toMatchObject({ status: 'published', reject_reason: null })
    expect((finalStatus()!.published_ref as { video_state?: string }).video_state).toBe('DRAFT')
  })

  it('🔴 a failed lookup is not "not there": retried later with Meta code / subcode kept, never uploaded', async () => {
    installMocks({ redlines: [], endcard, interrupted: true })
    mockRecoverStarted.mockResolvedValue({ kind: 'lookup_failed', reason: 'Meta code 10 / subcode 2069007 (HTTP 400 OAuthException): (#10) no permission' })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('recovery_look_again')
    const last = finalStatus()!
    expect(last.status).toBe('publish_failed')
    expect(last.next_retry_at).not.toBeNull()
    expect(String(last.reject_reason)).toContain('code 10 / subcode 2069007')
    expect(last.reject_reason).not.toBe(LEGACY_INTERRUPTED_REASON)
    // The anchor stays: no update touches published_ref, so the next try goes to recovery again.
    expect(woUpdates.some(u => 'published_ref' in u)).toBe(false)
  })

  it('🔴 last try of a failed lookup → handed to a person (terminal), still no upload', async () => {
    installMocks({ redlines: [], endcard, interrupted: true, attempts: 2 })
    mockRecoverStarted.mockResolvedValue({ kind: 'lookup_failed', reason: 'Meta code 1 / subcode - (HTTP 500): An unknown error occurred' })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('interrupted_verify_manual')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
    expect(String(finalStatus()!.reject_reason)).toContain('查了 3 次')
  })

  it('🔴 the recovery call throwing is a failed lookup, not an upload', async () => {
    installMocks({ redlines: [], endcard, interrupted: true })
    mockRecoverStarted.mockRejectedValue(new Error('socket hang up'))
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('recovery_look_again')
    expect(String(finalStatus()!.reject_reason)).toContain('socket hang up')
  })

  it('🔴 stricter: a non-provisional receipt that still carries a video id also goes to recovery, never an upload', async () => {
    installMocks({ redlines: [], endcard, priorRef: { platform: 'facebook', video_id: 'v7', post_id: 'v7', video_state: 'DRAFT' } })
    mockRecoverStarted.mockResolvedValue({ kind: 'unconfirmed', reason: 'Meta 没返回视频 v7 的 published' })
    const r = await run()

    expect(mockRecoverStarted).toHaveBeenCalledWith(expect.objectContaining({ videoId: 'v7' }))
    expect(mockPublish).not.toHaveBeenCalled()
    expect(r.detail).toBe('recovery_look_again')
  })

  it('🔴 an order the old recovery gave up on is picked up once when nothing is due, and only recovered', async () => {
    installMocks({ redlines: [], endcard, legacyOnly: true, attempts: 1, priorRef: { provisional: true, video_id: 'v1' } })
    mockRecoverStarted.mockResolvedValue({ kind: 'confirmed', ref: draftRef } as never)
    const r = await run()

    expect(r.result).toBe('drafted')
    expect(mockPublish).not.toHaveBeenCalled()
    expect(mockFindExisting).not.toHaveBeenCalled()
  })

  it('🔴 a legacy pick-up with no video id is stopped, never uploaded', async () => {
    installMocks({ redlines: [], endcard, legacyOnly: true, priorRef: { provisional: true } })
    const r = await run()

    expect(mockPublish).not.toHaveBeenCalled()
    expect(mockFindExisting).not.toHaveBeenCalled()
    expect(r.detail).toBe('interrupted_verify_manual')
    expect(finalStatus()).toMatchObject({ status: 'publish_failed', next_retry_at: null })
  })

  it('the legacy reason is the exact text the old recovery stored', () => {
    expect(LEGACY_INTERRUPTED_REASON).toBe('上次发布中途中断,平台侧未确认是否已发出,请人工核对 Facebook 主页')
  })

  it('anchoredVideoId: any non-empty video id counts; nothing else does', () => {
    expect(anchoredVideoId({ provisional: true, video_id: 'v1' })).toBe('v1')
    expect(anchoredVideoId({ video_id: ' 123 ' })).toBe('123')
    expect(anchoredVideoId({ video_id: 123 })).toBe('123')
    expect(anchoredVideoId({ video_id: '' })).toBeNull()
    expect(anchoredVideoId({ provisional: true })).toBeNull()
    expect(anchoredVideoId(null)).toBeNull()
    expect(anchoredVideoId([])).toBeNull()
  })
})
