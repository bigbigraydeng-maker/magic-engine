// Standing authorisation for Reel scheduled go-public: the system arms the same grant the week card arms, through
// the same gates, and the executor claims it only while the client's standing authorisation is still on.
// Harness trimmed from action.test.ts (same fake world: one draft on a Facebook Page, a CAS-guarded payload).
import { beforeEach, describe, expect, it, vi } from 'vitest'

const review = vi.hoisted(() => ({ passes: true }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/social/content-review', () => ({
  REEL_AUTO_CHECK_KEYS: [],
  checklistPasses: () => review.passes,
  humanKeysForReviewRef: () => [],
  validateContentChecklist: () => ({ ok: true, items: [{ key: 'k' }] }),
}))
import { createReelScheduledFunction } from '@/lib/inngest/functions/cloud-reel-scheduled-go-public'
import { armStandingReel } from './scheduled-standing-authorize'
import { runScheduledPromote } from './scheduled-action'
import { readGrant, withGrant, type ScheduledGrant } from './scheduled-grant'
import { REEL_STANDING_AUTHORIZER, grantApprover, readFaceCheckWaiver, standingReelAllowed } from './standing-reel-grant'
import type { MetaReelView, PromoteDeps, TrafficRow } from './types'
import type { PublishTarget } from '../../types'

const ORDER_ID = 'c0000000-0000-4000-8000-0000000000a1'
const CLIENT_ID = 'c0000000-0000-4000-8000-0000000000c1'
const ROW_ID = 'c0000000-0000-4000-8000-0000000000f1'
const PAGE = '1111111111'
const VIDEO = '2222222222'
const T0 = Date.parse('2026-10-20T00:00:00.000Z') // 13:00 NZDT on 2026-10-20
const TODAY = '2026-10-20'
const ADMIN = 'boss@example.com'
const CAPTION = 'Great Acme tour deal'

interface World {
  endcard: Record<string, unknown>
  alerts: string[]
  orderStatus: string
  publishOn: string | null
  excluded: boolean
  /** Written as the mark instead of the usual object. */
  mark?: unknown
  /** Identifiable faces per 马良 v2 check; null = not checked. */
  faces: number[] | null
  checkStatus?: string
  consent: Record<string, unknown> | null
  engine?: string
  caption?: string
  row: TrafficRow
  meta: MetaReelView
  log: string[]
  readError: Error | null
  redlineWord: string
  seq: number
  orderUpdatedAt: string
  publishedRef: Record<string, unknown>
  onCas: (() => void) | null
  onRead: (() => void) | null
}

function makeWorld(): World {
  return {
    endcard: { cta: 'Book now', url: 'https://example.com/tour' }, alerts: [],
    orderStatus: 'published', publishOn: TODAY, excluded: false, faces: [], consent: null,
    row: { id: ROW_ID, client_id: CLIENT_ID, payload: { work_order_id: ORDER_ID, platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z' } },
    meta: { published: false, fromId: PAGE, description: `${CAPTION}⁣​‌`, updatedTime: '2026-10-19T12:00:00.000Z', permalink: '/reel/2222222222/' },
    log: [], readError: null, redlineWord: 'badword', seq: 0, orderUpdatedAt: 'u1',
    publishedRef: { platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z', event_ids: ['old'] },
    onCas: null, onRead: null,
  }
}

function makeDeps(w: World): PromoteDeps {
  const target: PublishTarget = { platform: 'facebook', page_id: PAGE, expect_brand: 'Acme', client_id: CLIENT_ID }
  return {
    store: {
      async loadOrder() {
        const brief = {
          copy: { caption: w.caption ?? CAPTION, endcard: w.endcard },
          ...(w.engine ? { engine: w.engine } : {}),
          ...(w.publishOn ? { weekly_pack: { publish_on: w.publishOn, ...(w.excluded ? { excluded_by_card: w.mark === undefined ? { run_id: 'card-1' } : w.mark } : {}) } } : {}),
          ...(w.consent ? { talent_consent: w.consent } : {}),
        }
        const maliang = w.faces === null ? {} : {
          maliang_check: { check_version: 'v2', status: w.checkStatus ?? 'pass', identifiable_faces: w.faces.map((count) => ({ count, t_start: 0, t_end: 5 })) },
        }
        return {
          id: ORDER_ID, client_id: CLIENT_ID, status: w.orderStatus, master_brief_id: 'mb1', brief,
          output: { quality_checklist_auto: [], ...maliang }, review_ref: { approved_at: '2026-10-19T01:00:00.000Z', checklist_human: [] },
          published_ref: structuredClone(w.publishedRef), updated_at: w.orderUpdatedAt,
        }
      },
      async loadTrafficRows() { return [structuredClone(w.row)] },
      async loadTrafficRow() { return structuredClone(w.row) },
      async casPayload(_id, _c, expected, next) {
        w.onCas?.()
        if ((w.row.payload['promote_rev'] ?? null) !== expected) return false
        w.row.payload = structuredClone(next)
        w.log.push('traffic')
        return true
      },
      async writeOrderPublishedRef(_id, expectedUpdatedAt, nextRef) {
        if (expectedUpdatedAt !== w.orderUpdatedAt) return false
        w.publishedRef = structuredClone(nextRef)
        w.orderUpdatedAt = `u${++w.seq + 1}`
        return true
      },
    },
    books: { async completeExecutionItem() {}, async writeWorkLog() {} },
    meta: {
      async readReel() {
        w.log.push('meta.read')
        w.onRead?.()
        if (w.readError) throw w.readError
        return structuredClone(w.meta)
      },
      async promote() {
        w.log.push('meta.promote')
        w.meta.published = true
        return { platform: 'facebook', page_id: PAGE, post_id: VIDEO, video_id: VIDEO, published_at: new Date(T0).toISOString(), permalink: '/reel/2222222222/', video_state: 'PUBLISHED' }
      },
      async ensureFirstComment() { w.log.push('comment'); return 'comment-1' },
    },
    resolveTarget: async () => ({ ...target }),
    loadFactSource: async () => ({ ok: false as const, reason: 'catalog_not_published' }),
    scanRedline: async (_c, _m, text) => (text.toLowerCase().includes(w.redlineWord) ? `命中红线: ${w.redlineWord}` : null),
    now: () => new Date(T0),
    uuid: () => `00000000-0000-4000-8000-${String(++w.seq).padStart(12, '0')}`,
    randomToken: () => `tok-${++w.seq}`,
    alert: (m) => { w.alerts.push(m) },
  }
}

let w: World
let deps: PromoteDeps
const arm = (dryRun = false, today = TODAY, faceWaiver?: string | null) => armStandingReel(deps, { orderId: ORDER_ID, today, dryRun, faceWaiver })
const grant = () => readGrant(w.row.payload)
const run = (standing: boolean, faceWaiver?: string | null) => runScheduledPromote(deps, {
  orderId: ORDER_ID, executedBy: 'system:week-card:t', isApprover: grantApprover((e) => e === ADMIN, standing), dryRun: false, faceWaiver,
})
function putGrant(over: Partial<ScheduledGrant>): void {
  w.row.payload = withGrant(w.row.payload, {
    status: 'armed', work_order_id: ORDER_ID, publish_on: TODAY, fingerprint: 'fp-old', card_run_id: 'week-card',
    authorized_by: ADMIN, authorized_at: new Date(T0).toISOString(), catalog_version_at_approval: null, ...over,
  })
}

beforeEach(() => { w = makeWorld(); deps = makeDeps(w); review.passes = true })

describe('常设授权：系统写跟周卡一样的「到点公开」授权', () => {
  it('全部闸过 → 写一条系统授权（不调 Meta 公开）；到点时开关还开着 → 公开', async () => {
    const r = await arm()
    expect(r).toMatchObject({ outcome: 'armed', reason: 'all_gates_pass', publish_on: TODAY, needs_person: false })
    expect(grant()).toMatchObject({ status: 'armed', authorized_by: REEL_STANDING_AUTHORIZER, card_run_id: 'standing:reel-auto-authorize', publish_on: TODAY })
    expect(w.log).not.toContain('meta.promote')
    const done = await run(true)
    expect(done.outcome).toBe('published')
    expect(w.log).toContain('meta.promote')
    expect(grant()?.status).toBe('consumed')
  })

  it('到点前开关被关掉 → 系统授权作废，不公开，要人看', async () => {
    await arm()
    const done = await run(false)
    expect(done).toMatchObject({ outcome: 'stale', reason: 'approver_not_admin', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
  })

  it('演练只报「会授权」，什么都不写', async () => {
    const r = await arm(true)
    expect(r.outcome).toBe('would_arm')
    expect(grant()).toBeNull()
    expect(w.log).not.toContain('traffic')
  })

  it('已经由系统授权过、内容和日子都没变 → 跳过，不再读 Facebook', async () => {
    await arm()
    w.log = []
    const again = await arm()
    expect(again).toMatchObject({ outcome: 'skipped', reason: 'already_armed' })
    expect(w.log).toEqual([])
  })

  it('人在周卡上批过的授权原样保留', async () => {
    putGrant({ authorized_by: ADMIN })
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason: 'person_grant_kept' })
    expect(grant()?.authorized_by).toBe(ADMIN)
  })

  it.each([
    ['revoked', 'revoked_by_person'], ['claimed', 'grant_in_progress'], ['consumed', 'grant_needs_person'],
    ['failed', 'grant_needs_person'], ['missed', 'grant_needs_person'], ['unknown', 'grant_needs_person'],
  ] as const)('已有 %s 的授权 → 不动（%s）', async (status, reason) => {
    putGrant({ status, authorized_by: REEL_STANDING_AUTHORIZER })
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason })
    expect(grant()?.status).toBe(status)
  })

  it('作废的授权（内容改过）→ 新内容重新过闸后再授权', async () => {
    putGrant({ status: 'stale', authorized_by: ADMIN, fingerprint: 'fp-old' })
    expect((await arm()).outcome).toBe('armed')
    expect(grant()).toMatchObject({ status: 'armed', authorized_by: REEL_STANDING_AUTHORIZER })
    expect(grant()?.fingerprint).not.toBe('fp-old')
  })

  it.each([
    ['日子已过', () => { w.publishOn = '2026-10-19' }, 'day_passed'],
    ['后天才发', () => { w.publishOn = '2026-10-22' }, 'too_far_ahead'],
    ['没排日子', () => { w.publishOn = null }, 'no_publish_day'],
    ['周卡里被剔除', () => { w.excluded = true }, 'excluded_by_card'],
  ])('%s → 跳过，不读 Facebook', async (_name, arrange, reason) => {
    arrange()
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason })
    expect(w.log).toEqual([])
  })

  it('明天的也先授权（今天醒来就排好）', async () => {
    w.publishOn = '2026-10-21'
    expect(await arm()).toMatchObject({ outcome: 'armed', publish_on: '2026-10-21' })
  })

  it.each([
    ['草稿正文命中红线', () => { w.meta.description = 'badword deal' }],
    ['工单还没审过', () => { w.orderStatus = 'in_review' }],
    ['审片清单没全过（含 logo）', () => { review.passes = false }],
  ])('%s → 不授权，要人看', async (_name, arrange) => {
    arrange()
    const r = await arm()
    expect(r).toMatchObject({ outcome: 'blocked', needs_person: true })
    expect(grant()).toBeNull()
  })

  it('明天的被闸拦下 → 不授权、先不打扰人；到了当天还拦 → 要人看', async () => {
    w.meta.description = 'badword deal'
    w.publishOn = '2026-10-21'
    expect(await arm()).toMatchObject({ outcome: 'blocked', needs_person: false })
    w.publishOn = TODAY
    expect(await arm()).toMatchObject({ outcome: 'blocked', needs_person: true })
  })

  it('Facebook 读不到 → 不授权；明天的下次醒来再试不打扰人，今天的要人看', async () => {
    w.readError = new Error('temporarily unavailable')
    w.publishOn = '2026-10-21'
    expect(await arm()).toMatchObject({ outcome: 'blocked', needs_person: false })
    w.publishOn = TODAY
    expect(await arm()).toMatchObject({ outcome: 'blocked', needs_person: true })
    expect(grant()).toBeNull()
  })

  it('已经在 Facebook 公开了 → 不授权', async () => {
    w.meta.published = true
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason: 'already_public' })
    expect(grant()).toBeNull()
  })

  it('到点核对时有人刚撤回、这一轮又有闸没过 → 仍是撤回，系统以后不再授权', async () => {
    await arm()
    w.meta.description = 'badword deal'
    w.onRead = () => {
      w.onRead = null
      const g = grant()
      if (g) w.row.payload = withGrant(w.row.payload, { ...g, status: 'revoked' })
      w.row.payload['promote_rev'] = 'person-revoke'
    }
    const done = await run(true)
    expect(w.log).not.toContain('meta.promote')
    expect(done.outcome).not.toBe('published')
    expect(grant()?.status).toBe('revoked')
    w.meta.description = `${CAPTION}⁣​‌`
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason: 'revoked_by_person' })
  })

  it('写的那一刻有人刚在周卡上批了 → 人赢，不覆盖', async () => {
    w.onCas = () => {
      w.onCas = null
      putGrant({ authorized_by: ADMIN, fingerprint: 'fp-person' })
      w.row.payload['promote_rev'] = 'person-rev'
    }
    const r = await arm()
    expect(r.outcome).toBe('skipped')
    expect(grant()).toMatchObject({ authorized_by: ADMIN, fingerprint: 'fp-person' })
  })
})

describe('客人正脸片：没登记出镜同意，系统不授权、到点也不公开（PM 12-11）', () => {
  const GUEST_CONSENT = {
    status: 'granted', scope: ['facebook_organic'], subject: 'guest couple', confirmed_by: ADMIN,
    confirmed_at: '2026-12-11T00:00:00.000Z', evidence: 'client confirmed by email',
  }

  it('当天的正脸片、没登记同意 → 不授权、不读 Facebook、要人看；到点也不公开', async () => {
    w.faces = [1]
    expect(await arm()).toMatchObject({ outcome: 'blocked', reason: 'face_hold:faces_need_consent', needs_person: true })
    expect(grant()).toBeNull()
    expect(w.log).toEqual([])
    expect(await run(true)).toMatchObject({ outcome: 'no_grant' })
    expect(w.log).not.toContain('meta.promote')
  })

  it('明天的正脸片 → 一样不授权，但先不打扰人', async () => {
    w.faces = [1]
    w.publishOn = '2026-10-21'
    expect(await arm()).toMatchObject({ outcome: 'blocked', reason: 'face_hold:faces_need_consent', needs_person: false })
    expect(grant()).toBeNull()
  })

  it('马良还没看过这条 → 不授权', async () => {
    w.faces = null
    expect(await arm()).toMatchObject({ outcome: 'blocked', reason: 'face_hold:faces_unchecked' })
    expect(grant()).toBeNull()
  })

  it('登记了主页可用的同意 → 照常授权、到点公开', async () => {
    w.faces = [1]
    w.consent = GUEST_CONSENT
    expect(await arm()).toMatchObject({ outcome: 'armed' })
    expect(await run(true)).toMatchObject({ outcome: 'published' })
  })

  it('授权后同意被撤回 → 到点不公开，系统授权作废，要人看', async () => {
    w.faces = [1]
    w.consent = GUEST_CONSENT
    expect(await arm()).toMatchObject({ outcome: 'armed' })
    w.consent = null
    expect(await run(true)).toMatchObject({ outcome: 'stale', reason: 'face_hold:faces_need_consent', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
    expect(grant()?.status).toBe('stale')
    expect(await arm()).toMatchObject({ outcome: 'blocked' })
    expect(grant()?.status).toBe('stale')
  })

  it('人在周卡上亲手批的正脸片 → 按人的决定公开（这条规则只管系统授权）', async () => {
    expect(await arm()).toMatchObject({ outcome: 'armed' })
    putGrant({ fingerprint: grant()?.fingerprint })
    w.faces = [1]
    expect(await run(false)).toMatchObject({ outcome: 'published' })
  })
})

describe('客户关掉正脸检查（PM 2026-12-13）：授权和公开前两处都认，其它闸一项不动', () => {
  const BASIS = 'owner 2026-12-13'
  const WAIVER = { faces_seen: 2, consent_record: 'none', basis: BASIS }

  it('有脸、没同意记录 → 授权并公开；授权记录和运行结果都写着看到几个人、没有同意记录、依据', async () => {
    w.faces = [2]
    expect(await arm(false, TODAY, BASIS)).toMatchObject({ outcome: 'armed', needs_person: false, face_waiver: WAIVER })
    expect(grant()).toMatchObject({ status: 'armed', authorized_by: REEL_STANDING_AUTHORIZER, face_waiver: WAIVER })
    expect(await run(true, BASIS)).toMatchObject({ outcome: 'published', face_waiver: WAIVER })
    expect(grant()).toMatchObject({ status: 'consumed', face_waiver: WAIVER })
  })

  it('没查过脸 → 放行，两处都写 not_checked', async () => {
    w.faces = null
    const unchecked = { ...WAIVER, faces_seen: 'not_checked' }
    expect(await arm(false, TODAY, BASIS)).toMatchObject({ outcome: 'armed', face_waiver: unchecked })
    expect(grant()?.face_waiver).toEqual(unchecked)
    expect(await run(true, BASIS)).toMatchObject({ outcome: 'published', face_waiver: unchecked })
  })

  it('演练：报「会授权」并带放行依据，什么都不写', async () => {
    w.faces = [2]
    expect(await arm(true, TODAY, BASIS)).toMatchObject({ outcome: 'would_arm', face_waiver: WAIVER })
    expect(grant()).toBeNull()
  })

  it('没脸的片照旧，不留放行记录', async () => {
    const r = await arm(false, TODAY, BASIS)
    expect(r.outcome).toBe('armed')
    expect(r).not.toHaveProperty('face_waiver')
    expect(grant()).not.toHaveProperty('face_waiver')
  })

  it('🔴 授权以后检查重新打开 → 到点不公开，系统授权作废，要人看；下一轮也不再授权', async () => {
    w.faces = [2]
    await arm(false, TODAY, BASIS)
    expect(await run(true, null)).toMatchObject({ outcome: 'stale', reason: 'face_hold:faces_need_consent', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
    expect(grant()?.status).toBe('stale')
    expect(await arm()).toMatchObject({ outcome: 'blocked', reason: 'face_hold:faces_need_consent' })
  })

  it('授权时没看到人、公开前看到了 → 放行，授权记录补上当时看到的', async () => {
    await arm(false, TODAY, BASIS)
    expect(grant()).not.toHaveProperty('face_waiver')
    w.faces = [2]
    expect(await run(true, BASIS)).toMatchObject({ outcome: 'published', face_waiver: WAIVER })
    expect(grant()?.face_waiver).toEqual(WAIVER)
  })

  it.each([
    ['同意记录只写了投广告', { scope: ['meta_ads'] }, 'faces_need_consent'],
    ['同意记录登记成「不需要」', { status: 'not_needed', scope: [] }, 'faces_need_consent'],
    ['同意记录格式坏了', { evidence: '' }, 'consent_invalid'],
  ])('🔴 %s → 授权照拦；授权后才变成这样，到点也照拦', async (_name, over, reason) => {
    const consent = {
      status: 'granted', scope: ['facebook_organic'], subject: 'guest couple', confirmed_by: ADMIN,
      confirmed_at: '2026-12-11T00:00:00.000Z', evidence: 'client confirmed by email',
    }
    w.faces = [2]
    w.consent = { ...consent, ...over }
    expect(await arm(false, TODAY, BASIS)).toMatchObject({ outcome: 'blocked', reason: `face_hold:${reason}` })
    expect(grant()).toBeNull()
    w.consent = consent
    expect(await arm(false, TODAY, BASIS)).toMatchObject({ outcome: 'armed' })
    w.consent = { ...consent, ...over }
    const done = await run(true, BASIS)
    expect(done.outcome).not.toBe('published')
    expect(done.needs_person).toBe(true)
    expect(w.log).not.toContain('meta.promote')
  })

  it('同意记录后来补上了 → 公开时清掉旧的放行记录', async () => {
    w.faces = [2]
    await arm(false, TODAY, BASIS)
    w.consent = {
      status: 'granted', scope: ['facebook_organic'], subject: 'guest couple', confirmed_by: ADMIN,
      confirmed_at: '2026-12-11T00:00:00.000Z', evidence: 'client confirmed by email',
    }
    const done = await run(true, null)
    expect(done.outcome).toBe('published')
    expect(done).not.toHaveProperty('face_waiver')
    expect(grant()).not.toHaveProperty('face_waiver')
  })

  it('已经在脸书公开、上一轮没记完账，检查又打开了 → 只补记录，不误报成没发，但仍告诉人；当时的放行依据保留', async () => {
    w.faces = [2]
    await arm(false, TODAY, BASIS)
    w.meta.published = true
    expect(await run(true, null)).toMatchObject({
      outcome: 'synced', reason: 'face_hold:faces_need_consent', needs_person: true, face_waiver: WAIVER,
    })
    expect(w.log).not.toContain('meta.promote')
    expect(grant()).toMatchObject({ status: 'consumed', face_waiver: WAIVER })
  })

  it('核对时有人刚在周卡上批了 → 人的授权上不写系统的放行记录', async () => {
    w.faces = [2]
    await arm(false, TODAY, BASIS)
    const fingerprint = grant()?.fingerprint
    w.onRead = () => {
      w.onRead = null
      putGrant({ authorized_by: ADMIN, fingerprint })
      w.row.payload['promote_rev'] = 'person-rev'
    }
    const done = await run(true, BASIS)
    expect(done.outcome).toBe('published')
    expect(done).not.toHaveProperty('face_waiver')
    expect(grant()).toMatchObject({ status: 'consumed', authorized_by: ADMIN })
    expect(grant()).not.toHaveProperty('face_waiver')
  })

  it('没公开成的结果不带放行记录', async () => {
    w.faces = [2]
    await arm(false, TODAY, BASIS)
    w.publishOn = '2026-10-22'
    const done = await run(true, BASIS)
    expect(done.outcome).not.toBe('published')
    expect(done).not.toHaveProperty('face_waiver')
  })

  it.each([
    ['画面检查没通过', () => { w.checkStatus = 'fail' }, 'face_hold:visual_check_failed'],
    ['审片清单没全过（含 logo）', () => { review.passes = false }, '审片清单'],
    ['正文命中红线', () => {
      w.caption = 'badword deal'
      w.meta.description = 'badword deal'
    }, '命中红线'],
    ['脸书草稿和库里的文案不一致', () => { w.meta.description = 'another text' }, '不一致'],
    ['团目录读不到', () => { deps = { ...deps, loadFactSource: async () => ({ ok: false as const, reason: 'catalog_unreadable' }) } }, '团目录'],
    ['外部上传片没登记出镜同意', () => { w.engine = 'external_upload' }, '出镜授权'],
  ])('🔴 %s → 关了正脸检查也照拦', async (_name, arrange, reason) => {
    w.faces = [2]
    arrange()
    const r = await arm(false, TODAY, BASIS)
    expect(r).toMatchObject({ outcome: 'blocked', needs_person: true })
    expect(r.reason).toContain(reason)
    expect(grant()).toBeNull()
  })

  it('🔴 有排除标记 → 照样跳过', async () => {
    w.faces = [2]
    w.excluded = true
    expect(await arm(false, TODAY, BASIS)).toMatchObject({ outcome: 'skipped', reason: 'excluded_by_card' })
    expect(grant()).toBeNull()
  })
})

describe('授权以后加了排除标记（例如客人反悔）：系统授权的到点不公开', () => {
  it('🔴 日子没清、人脸检查关着 → 不公开，授权作废，要人看；下一轮也不再授权', async () => {
    w.faces = [2]
    expect(await arm(false, TODAY, 'owner')).toMatchObject({ outcome: 'armed' })
    w.excluded = true
    expect(await run(true, 'owner')).toEqual({ order_id: ORDER_ID, outcome: 'stale', reason: 'excluded_by_card', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
    expect(grant()).toMatchObject({ status: 'stale', reason: 'excluded_by_card' })
    expect(await arm(false, TODAY, 'owner')).toMatchObject({ outcome: 'skipped', reason: 'excluded_by_card' })
    expect(grant()?.status).toBe('stale')
  })

  it.each([[true], ['guest changed their mind'], [['guest']], [{}]])('🔴 标记写得不规范（%j）→ 一样拦，授权那一步也不再授权', async (mark) => {
    await arm()
    w.excluded = true
    w.mark = mark
    expect(await run(true)).toMatchObject({ outcome: 'stale', reason: 'excluded_by_card', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
    expect(await arm()).toMatchObject({ outcome: 'skipped', reason: 'excluded_by_card' })
  })

  it.each([[null], [false]])('标记是 %j（等于没标）→ 照常公开', async (mark) => {
    w.excluded = true
    w.mark = mark
    expect(await arm()).toMatchObject({ outcome: 'armed' })
    expect(await run(true)).toMatchObject({ outcome: 'published' })
  })

  it('同时有别的检查没过 → 原因仍写「排除」，不让人以为改好就能再授权', async () => {
    await arm()
    w.excluded = true
    w.meta.description = 'another text'
    expect(await run(true)).toMatchObject({ outcome: 'stale', reason: 'excluded_by_card', needs_person: true })
    expect(grant()).toMatchObject({ status: 'stale', reason: 'excluded_by_card' })
  })

  it('没脸的片、没关人脸检查的客户，一样拦', async () => {
    await arm()
    w.excluded = true
    expect(await run(true)).toMatchObject({ outcome: 'stale', reason: 'excluded_by_card', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
  })

  it('演练只报会拦，不改授权', async () => {
    await arm()
    w.excluded = true
    const r = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 't', isApprover: () => true, dryRun: true })
    expect(r).toMatchObject({ outcome: 'stale', reason: 'excluded_by_card' })
    expect(grant()?.status).toBe('armed')
  })

  it('已经在脸书公开了 → 只补记录，但告诉人这条有排除标记', async () => {
    await arm()
    w.excluded = true
    w.meta.published = true
    expect(await run(true)).toMatchObject({ outcome: 'synced', reason: 'excluded_by_card', needs_person: true })
    expect(w.log).not.toContain('meta.promote')
  })

  it('核对的那几秒里有人亲手批了、又有别的检查没过 → 人的授权也不会被写成「排除」', async () => {
    await arm()
    const fingerprint = grant()?.fingerprint
    w.excluded = true
    w.meta.description = 'another text'
    w.onRead = () => {
      w.onRead = null
      putGrant({ authorized_by: ADMIN, fingerprint })
      w.row.payload['promote_rev'] = 'person-rev'
    }
    await run(true)
    expect(w.log).not.toContain('meta.promote')
    expect(grant()).toMatchObject({ status: 'armed', authorized_by: ADMIN })
    expect(grant()?.reason).not.toBe('excluded_by_card')
  })

  it('核对的那几秒里有人亲手批了 → 这一轮不发，但不作废人的授权；下一轮按人的决定发', async () => {
    await arm()
    const fingerprint = grant()?.fingerprint
    w.excluded = true
    w.onRead = () => {
      w.onRead = null
      putGrant({ authorized_by: ADMIN, fingerprint })
      w.row.payload['promote_rev'] = 'person-rev'
    }
    expect((await run(true)).outcome).toBe('stale')
    expect(w.log).not.toContain('meta.promote')
    expect(grant()).toMatchObject({ status: 'armed', authorized_by: ADMIN })
    expect((await run(true)).outcome).toBe('published')
  })

  it('人亲手批的、带标记、又有别的检查没过 → 写真实原因，不写「排除」', async () => {
    await arm()
    putGrant({ fingerprint: grant()?.fingerprint })
    w.excluded = true
    w.meta.description = 'another text'
    const r = await run(true)
    expect(r).toMatchObject({ needs_person: true })
    expect(r.reason).not.toBe('excluded_by_card')
    expect(w.log).not.toContain('meta.promote')
  })

  it('人亲手批的 → 照旧按人的决定公开', async () => {
    await arm()
    putGrant({ fingerprint: grant()?.fingerprint })
    w.excluded = true
    expect(await run(false)).toMatchObject({ outcome: 'published' })
  })
})

describe('首评做不出追踪链接：照发，记一笔，不拦', () => {
  it('结尾卡没网址 → 照样授权、到点公开；不发首评；回执标「要人看」并告警', async () => {
    w.endcard = { cta: 'Book now' }
    expect((await arm()).outcome).toBe('armed')
    const done = await run(true)
    expect(w.log).toContain('meta.promote')
    expect(w.log).not.toContain('comment')
    expect(done.needs_person).toBe(true)
    expect(w.alerts.some((a) => a.includes('首评没有追踪链接'))).toBe(true)
    const auth = (w.row.payload['promote_authorization'] ?? {}) as Record<string, unknown>
    expect(auth).toMatchObject({ status: 'consumed', first_comment_status: 'failed', needs_attention: true })
    expect(String(auth.fail_reason)).toContain('追踪链接')
  })

  it('正文本身没有 → 仍然拦', async () => {
    deps = { ...deps, store: { ...deps.store, async loadOrder(id: string) {
      const o = await makeDeps(w).store.loadOrder(id)
      return o ? { ...o, brief: { copy: { endcard: w.endcard }, weekly_pack: { publish_on: TODAY } } } : o
    } } }
    const r = await arm()
    expect(r).toMatchObject({ outcome: 'blocked', needs_person: true })
    expect(r.reason).toContain('正文')
  })
})

describe('演练（当场试跑）：每小时那一轮整条链路，假网络、假库', () => {
  type Handler = (args: { event: unknown; step: unknown }) => Promise<unknown>
  const step = { run: async (_id: string, fn: () => Promise<unknown>) => fn() }

  /** faceConfigs: what the client settings say at each successive read of the face switch (default: `config` every time). */
  function tick(config: Record<string, unknown>, env: Record<string, string | undefined>, faceConfigs: unknown[] = []): Promise<unknown> {
    const fn = createReelScheduledFunction({
      env: () => env,
      now: () => new Date(T0),
      listClients: async () => [{ id: CLIENT_ID, config: { ...config, weekly_pack: { publish_hour: 13 } } }],
      loadDueOrderIds: async (_c, day) => (grant()?.status === 'armed' && grant()?.publish_on === day ? [ORDER_ID] : []),
      listArmCandidates: async () => [ORDER_ID],
      standingNow: async () => standingReelAllowed({ ...config }, env.REEL_AUTO_AUTHORIZE_OFF),
      faceWaiverNow: async () => readFaceCheckWaiver(faceConfigs.length > 1 ? faceConfigs.shift() : faceConfigs[0] ?? config),
      armOne: (id, o) => armStandingReel(deps, { orderId: id, ...o }),
      runOne: (id, o) => runScheduledPromote(deps, {
        orderId: id, executedBy: o.executedBy, dryRun: o.dryRun, asOf: o.asOf, isApprover: grantApprover((e) => e === ADMIN, o.standing),
        faceWaiver: o.faceWaiver,
      }),
      startRun: async () => 'drill-run',
      finishRun: async () => undefined,
    })
    return (Reflect.get(fn, 'fn') as Handler)({ event: { name: 'inngest/scheduled.timer', data: {} }, step })
  }
  const STANDING = { reel_auto_authorize: { enabled: true, basis: 'drill' } }
  const ON = { WEEKLY_PACK_REEL_SCHEDULED_PUBLIC: 'true' }

  it('开了常设授权：同一轮里先授权，到发布钟点就公开、发首评、写回执', async () => {
    const out = await tick(STANDING, ON) as { standing: { results: { outcome: string }[] }[]; clients: { results: { outcome: string }[] }[]; failures: string[] }
    expect(out.standing[0].results[0].outcome).toBe('armed')
    expect(out.clients[0].results[0].outcome).toBe('published')
    expect(out.failures).toEqual([])
    expect(w.log).toEqual(expect.arrayContaining(['meta.promote', 'comment']))
    expect(grant()).toMatchObject({ status: 'consumed', authorized_by: REEL_STANDING_AUTHORIZER })
  })

  describe('正脸检查开关，整条链路', () => {
    type Out = {
      standing: { face_check: unknown; results: Record<string, unknown>[] }[]
      clients: { results: Record<string, unknown>[] }[]
      failures: string[]
    }
    const FACE_OFF = { reel_auto_authorize: { enabled: true, basis: 'drill', face_check: { enforce: false, basis: 'owner 2026-12-13' } } }
    const WAIVER = { faces_seen: 1, consent_record: 'none', basis: 'owner 2026-12-13' }

    it('关着：有脸没同意记录的片授权并公开，回执写着程序读到的开关和放行依据', async () => {
      w.faces = [1]
      const out = await tick(FACE_OFF, ON) as Out
      expect(out.standing[0].face_check).toEqual({ enforced: false, basis: 'owner 2026-12-13' })
      expect(out.standing[0].results[0]).toMatchObject({ outcome: 'armed', face_waiver: WAIVER })
      expect(out.clients[0].results[0]).toMatchObject({ outcome: 'published', face_waiver: WAIVER })
      expect(out.failures).toEqual([])
    })

    it('没写这个开关：同一条片照拦，回执写着照拦', async () => {
      w.faces = [1]
      const out = await tick(STANDING, ON) as Out
      expect(out.standing[0].face_check).toEqual({ enforced: true, basis: null })
      expect(out.standing[0].results[0]).toMatchObject({ outcome: 'blocked', reason: 'face_hold:faces_need_consent' })
      expect(grant()).toBeNull()
      expect(w.log).not.toContain('meta.promote')
    })

    it('🔴 同一轮里刚授权、公开前开关被重新打开 → 不公开', async () => {
      w.faces = [1]
      const out = await tick(FACE_OFF, ON, [FACE_OFF, STANDING]) as Out
      expect(out.standing[0].results[0]).toMatchObject({ outcome: 'armed' })
      expect(out.clients[0].results[0]).toMatchObject({ outcome: 'stale', reason: 'face_hold:faces_need_consent' })
      expect(w.log).not.toContain('meta.promote')
    })
  })

  it('没开常设授权 / 总闸关着 → 一样都不动', async () => {
    for (const [config, env] of [[{}, ON], [STANDING, { ...ON, REEL_AUTO_AUTHORIZE_OFF: 'true' }]] as const) {
      w = makeWorld(); deps = makeDeps(w)
      await tick(config, env)
      expect(grant()).toBeNull()
      expect(w.log).not.toContain('meta.promote')
    }
  })
})
