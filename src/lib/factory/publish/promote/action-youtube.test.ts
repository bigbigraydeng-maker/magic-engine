// The YouTube hook on the Facebook go-public: in-memory store + fake Meta, real action code.
// YouTube is told exactly once per person-confirmed click that turned the film public on Facebook just now — never
// on preview / failed claim / Facebook failure / sync of an already-public reel / scheduled run — and whatever the
// YouTube side does (throw, reject, never answer), Facebook's result and writes are the same as with no YouTube.

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/social/content-review', () => ({
  REEL_AUTO_CHECK_KEYS: [],
  checklistPasses: () => true,
  humanKeysForReviewRef: () => [],
  validateContentChecklist: () => ({ ok: true, items: [{ key: 'k' }] }),
}))

import { runPromote, YOUTUBE_NOTIFY_TIMEOUT_MS } from './action'
import { authorizeScheduledReel } from './scheduled-authorize'
import { authorizeFromList } from './scheduled-authorize-list'
import { buildContext } from './context'
import { grantFingerprint, runScheduledPromote } from './scheduled-action'
import { revokeGrant } from './scheduled-grants-admin'
import type { PromoteClick, PromoteDeps, PromoteResult, PromoteYouTube, ScheduledRun, TrafficRow } from './types'
import { clickRecordFromPayload, isRecordedClick } from '@/lib/youtube-publish/click-check'
import { createPromoteYouTube, goPublicEventFromClick, goPublicEventFromWeekCardRun } from '@/lib/youtube-publish/go-public-trigger'
import type { GoPublicEventData } from '@/lib/youtube-publish/workflow'

const ORDER_ID = 'c0000000-0000-4000-8000-0000000000a1'
const CLIENT_ID = 'c0000000-0000-4000-8000-0000000000c1'
const ROW_ID = 'c0000000-0000-4000-8000-0000000000f1'
const PAGE = '1111111111'
const VIDEO = '2222222222'
const T0 = Date.parse('2026-10-20T00:00:00.000Z') // 2026-10-20 in New Zealand
const ADMIN = 'boss@example.com'
const CAPTION = 'Great Acme tour deal'

interface World {
  now: number
  seq: number
  published: boolean
  orderRef: Record<string, unknown>
  row: TrafficRow
  log: string[]
  alerts: string[]
  promoteError: Error | null
  /** Facebook answered with promoteError, yet the film did go public. */
  publicDespiteError: boolean
  orderWriteThrows: Error | null
}

function makeWorld(): World {
  return {
    now: T0, seq: 0, published: false,
    orderRef: { platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z' },
    row: { id: ROW_ID, client_id: CLIENT_ID, payload: { work_order_id: ORDER_ID, platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z' } },
    log: [], alerts: [], promoteError: null, publicDespiteError: false, orderWriteThrows: null,
  }
}

interface Calls { person: PromoteClick[]; scheduled: ScheduledRun[] }

function recorder(behaviour: 'ok' | 'throws' | 'rejects' = 'ok'): PromoteYouTube & { calls: Calls } {
  const calls: Calls = { person: [], scheduled: [] }
  const act = async <T extends PromoteClick>(list: T[], c: T) => {
    list.push(c)
    if (behaviour === 'throws') throw new Error('youtube side exploded')
    if (behaviour === 'rejects') return Promise.reject(new Error('queue down'))
  }
  return { calls, personConfirmed: (c) => act(calls.person, c), scheduledRan: (c) => act(calls.scheduled, c) }
}

function makeDeps(w: World, youtube?: PromoteYouTube): PromoteDeps {
  const brief = { copy: { caption: CAPTION, endcard: { cta: 'Book now', url: 'https://example.com/tour' } }, weekly_pack: { publish_on: '2026-10-20' } }
  return {
    store: {
      async loadOrder() {
        return { id: ORDER_ID, client_id: CLIENT_ID, status: 'published', master_brief_id: 'mb1', brief, output: { quality_checklist_auto: [] }, review_ref: { approved_at: '2026-10-19T01:00:00.000Z', checklist_human: [] }, published_ref: structuredClone(w.orderRef), updated_at: `u${w.log.filter((l) => l === 'order').length}` }
      },
      async loadTrafficRows() { return [structuredClone(w.row)] },
      async loadTrafficRow() { return structuredClone(w.row) },
      async casPayload(_id, _c, expected, next) {
        if ((w.row.payload['promote_rev'] ?? null) !== expected) return false
        w.row.payload = structuredClone(next)
        w.log.push('traffic')
        return true
      },
      async writeOrderPublishedRef(_id, _expected, nextRef) {
        if (w.orderWriteThrows) throw w.orderWriteThrows
        w.orderRef = structuredClone(nextRef)
        w.log.push('order')
        return true
      },
    },
    books: { async completeExecutionItem() { w.log.push('item') }, async writeWorkLog() { w.log.push('worklog') } },
    meta: {
      async readReel() { return { published: w.published, fromId: PAGE, description: CAPTION, updatedTime: '2026-10-19T12:00:00.000Z', permalink: '/reel/2222222222/' } },
      async promote() {
        w.log.push('meta.promote')
        if (w.promoteError) { w.published = w.publicDespiteError; throw w.promoteError }
        w.published = true
        return { platform: 'facebook', page_id: PAGE, post_id: VIDEO, video_id: VIDEO, published_at: new Date(w.now).toISOString(), permalink: '/reel/2222222222/', video_state: 'PUBLISHED' }
      },
      async ensureFirstComment() { w.log.push('comment'); return 'comment-1' },
    },
    resolveTarget: async () => ({ platform: 'facebook', page_id: PAGE, expect_brand: 'Acme', client_id: CLIENT_ID }),
    loadFactSource: async () => ({ ok: false as const, reason: 'catalog_not_published' }),
    scanRedline: async () => null,
    now: () => new Date(w.now),
    uuid: () => `00000000-0000-4000-8000-${String(++w.seq).padStart(12, '0')}`,
    randomToken: () => `tok-${++w.seq}`,
    alert: (m) => { w.alerts.push(m) },
    ...(youtube ? { youtube } : {}),
  }
}

async function previewToken(deps: PromoteDeps): Promise<string> {
  const r = await runPromote(deps, { orderId: ORDER_ID, adminEmail: ADMIN, confirm: false })
  if (!r.ok || r.kind !== 'preview') throw new Error(`preview failed: ${JSON.stringify(r)}`)
  return r.data.preview_token
}
const confirm = (deps: PromoteDeps, token: string | undefined): Promise<PromoteResult> =>
  runPromote(deps, { orderId: ORDER_ID, adminEmail: ADMIN, confirm: true, previewToken: token })

/** Same steps in a world with no YouTube port and in one with `youtube`; returns both outcomes. */
async function twin(youtube: PromoteYouTube, setup: (w: World) => void = () => {}) {
  const run = async (yt?: PromoteYouTube) => {
    const w = makeWorld(); setup(w)
    const deps = makeDeps(w, yt)
    const result = await confirm(deps, await previewToken(deps))
    return { w, result }
  }
  return { plain: await run(), withYouTube: await run(youtube) }
}

let w: World
beforeEach(() => { w = makeWorld() })

describe('person confirms → YouTube is told exactly once, after the claim', () => {
  it('one confirm = one YouTube call, bound to this film, this click id, who clicked and when', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
    expect(yt.calls.person).toHaveLength(1)
    expect(yt.calls.scheduled).toHaveLength(0)
    const auth = w.row.payload['promote_authorization'] as Record<string, unknown>
    expect(yt.calls.person[0]).toEqual({
      clientId: CLIENT_ID, workOrderId: ORDER_ID, requestId: r.ok && r.kind === 'promoted' ? r.data.request_id : 'x',
      by: ADMIN, at: auth['claimed_at'],
    })
    expect(yt.calls.person[0].requestId).toBe(auth['request_id'])
  })

  it('preview alone never reaches YouTube', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await previewToken(deps)
    await previewToken(deps)
    expect(yt.calls.person).toHaveLength(0)
    expect(yt.calls.scheduled).toHaveLength(0)
  })

  it('no claim, no YouTube: missing token, wrong token, token already used', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    expect((await confirm(deps, undefined)).ok).toBe(false)
    expect((await confirm(deps, 'wrong-token')).ok).toBe(false)
    expect(yt.calls.person).toHaveLength(0)
    const token = await previewToken(deps)
    expect((await confirm(deps, token)).ok).toBe(true)
    expect((await confirm(deps, token)).ok).toBe(false) // the same click replayed
    expect(yt.calls.person).toHaveLength(1)
    expect(w.log.filter((l) => l === 'meta.promote')).toHaveLength(1)
  })

  it('Facebook failing after the claim: YouTube is not told (fail closed), result unchanged', async () => {
    const yt = recorder()
    const { plain, withYouTube } = await twin(yt, (x) => { x.promoteError = new Error('meta said no') })
    expect(withYouTube.result).toEqual(plain.result)
    expect(withYouTube.result.ok).toBe(false)
    expect(yt.calls.person).toHaveLength(0)
  })

  it('a reel that was already public on Facebook only syncs: nothing new went public, so YouTube is not told', async () => {
    const yt = recorder()
    const { plain, withYouTube } = await twin(yt, (x) => { x.published = true })
    expect(withYouTube.result).toEqual(plain.result)
    expect(withYouTube.result.ok && withYouTube.result.kind).toBe('synced')
    expect(yt.calls.person).toHaveLength(0)
  })
})

describe('the YouTube side can never change Facebook', () => {
  it.each(['throws', 'rejects'] as const)('callback %s: same Facebook result, same writes, only a log line', async (behaviour) => {
    const yt = recorder(behaviour)
    const { plain, withYouTube } = await twin(yt)
    expect(withYouTube.result).toEqual(plain.result)
    expect(withYouTube.result.ok && withYouTube.result.kind).toBe('promoted')
    expect(withYouTube.w.log).toEqual(plain.w.log)
    expect(withYouTube.w.orderRef).toEqual(plain.w.orderRef)
    expect(withYouTube.w.row.payload).toEqual(plain.w.row.payload)
    expect(yt.calls.person).toHaveLength(1)
    expect(withYouTube.w.alerts.filter((a) => a.includes('YouTube'))).toHaveLength(1)
    expect(plain.w.alerts.filter((a) => a.includes('YouTube'))).toHaveLength(0)
  })

  it('a Facebook-side exception surfaces exactly as without YouTube; YouTube is not told', async () => {
    const yt = recorder()
    const { plain, withYouTube } = await twin(yt, (x) => { x.orderWriteThrows = new Error('db connection reset') })
    expect(withYouTube.result).toEqual(plain.result)
    expect(withYouTube.result.ok).toBe(false)
    expect(yt.calls.person).toHaveLength(0)
  })

  it('a YouTube side that never answers holds Facebook back at most the time limit, then the same result', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const never = () => new Promise<void>(() => {})
      const hang: PromoteYouTube = { personConfirmed: never, scheduledRan: never }
      const x = makeWorld()
      const deps = makeDeps(x, hang)
      const token = await previewToken(deps)
      let settled = false
      const pending = confirm(deps, token).then((r) => { settled = true; return r })
      await vi.advanceTimersByTimeAsync(YOUTUBE_NOTIFY_TIMEOUT_MS - 1)
      expect(settled).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      const r = await pending
      const p = makeWorld()
      const plainDeps = makeDeps(p)
      expect(r).toEqual(await confirm(plainDeps, await previewToken(plainDeps)))
      expect(x.log).toEqual(p.log)
      expect(x.alerts.filter((a) => a.includes('YouTube'))).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('Facebook answers a person\'s click with an error but the film did go public: YouTube follows that click once', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    const token = await previewToken(deps)
    w.promoteError = new Error('FB 500')
    w.publicDespiteError = true
    const r = await confirm(deps, token)
    expect(r.ok && r.kind).toBe('promoted')
    expect(yt.calls.person).toHaveLength(1)
  })

  it('an alert that itself throws still cannot break Facebook', async () => {
    const yt = recorder('throws')
    const deps = { ...makeDeps(w, yt), alert: () => { throw new Error('logger down') } }
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
  })
})

describe('scheduled go-public armed without the week card list nod → YouTube does not follow', () => {
  it('grant armed from a preview (not the week card list approval) then the scheduled run: Facebook publishes, YouTube only gets the "scheduled, nobody clicked" note', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    const armed = await authorizeScheduledReel(deps, { orderId: ORDER_ID, adminEmail: ADMIN, previewToken: await previewToken(deps), source: 'run-1' })
    expect(armed).toEqual({ ok: true, publishOn: '2026-10-20' })
    expect(yt.calls.person).toHaveLength(0) // arming the grant is not a go-public
    w.now += 5 * 60 * 60 * 1000 // the day's publish hour
    const res = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: (e) => e === ADMIN, dryRun: false })
    expect(res.outcome).toBe('published')
    expect(yt.calls.person).toHaveLength(0)
    expect(yt.calls.scheduled).toHaveLength(1)
    expect(yt.calls.scheduled[0]).toMatchObject({ clientId: CLIENT_ID, workOrderId: ORDER_ID, by: ADMIN, weekCard: null })
  })

  it('a dry run of the scheduled executor tells YouTube nothing', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await authorizeScheduledReel(deps, { orderId: ORDER_ID, adminEmail: ADMIN, previewToken: await previewToken(deps), source: 'run-1' })
    const res = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:test', isApprover: () => true, dryRun: true })
    expect(res.outcome).toBe('dry_run_ok')
    expect(yt.calls.person).toHaveLength(0)
    expect(yt.calls.scheduled).toHaveLength(0)
  })

  it('a scheduled run whose Facebook side fails leaves no YouTube note either', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await authorizeScheduledReel(deps, { orderId: ORDER_ID, adminEmail: ADMIN, previewToken: await previewToken(deps), source: 'run-1' })
    w.now += 5 * 60 * 60 * 1000
    w.promoteError = new Error('meta said no')
    const res = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: () => true, dryRun: false })
    expect(res.outcome).not.toBe('published')
    expect(yt.calls.scheduled).toHaveLength(0)
    expect(yt.calls.person).toHaveLength(0)
  })

  it('a failing YouTube note leaves the scheduled Facebook result as it would be without YouTube', async () => {
    const runIt = async (yt?: PromoteYouTube) => {
      const x = makeWorld()
      const deps = makeDeps(x, yt)
      await authorizeScheduledReel(deps, { orderId: ORDER_ID, adminEmail: ADMIN, previewToken: await previewToken(deps), source: 'run-1' })
      return runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: () => true, dryRun: false })
    }
    expect(await runIt(recorder('throws'))).toEqual(await runIt())
  })
})

describe('the YouTube job reads back what this Facebook action really stores (no copied field names)', () => {
  it('a person-confirmed click, queued by the production port, is found in the stored record by the job\'s check', async () => {
    const sent: GoPublicEventData[] = []
    const port = createPromoteYouTube({
      outlet: async () => ({ connected: true, channelId: 'UC_x' }),
      send: async (event) => {
        const d = event.data
        sent.push({ clientId: String(d['clientId']), nonce: String(d['nonce']), workOrderId: String(d['workOrderId']), clickedBy: String(d['clickedBy']), clickedAt: String(d['clickedAt']) })
        return { event_ids: ['e1'] }
      },
      saveReceipt: async () => undefined,
      log: () => undefined,
    })
    const deps = makeDeps(w, port)
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
    expect(sent).toHaveLength(1)
    expect(isRecordedClick([clickRecordFromPayload(w.row.payload)], sent[0])).toBe(true)
    // the same record does not vouch for an event that differs in any bound field
    for (const change of [{ clickedBy: 'someone@example.com' }, { clickedAt: new Date(w.now + 1).toISOString() }, { nonce: '00000000-0000-4000-8000-0000000000ff' }]) {
      expect(isRecordedClick([clickRecordFromPayload(w.row.payload)], { ...sent[0], ...change })).toBe(false)
    }
  })

  it('the claim a scheduled run leaves behind never passes as a click', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await authorizeScheduledReel(deps, { orderId: ORDER_ID, adminEmail: ADMIN, previewToken: await previewToken(deps), source: 'run-1' })
    w.now += 5 * 60 * 60 * 1000
    const res = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: (e) => e === ADMIN, dryRun: false })
    expect(res.outcome).toBe('published')
    expect(yt.calls.scheduled).toHaveLength(1)
    expect(isRecordedClick([clickRecordFromPayload(w.row.payload)], goPublicEventFromClick(yt.calls.scheduled[0]))).toBe(false)
  })
})

/** The week card's 「同意这一周」 (scheduled mode) approves from the server-rebuilt list, as week-pack/wire.ts does. */
async function armFromList(deps: PromoteDeps, follows?: { weekCardRunId: string }) {
  const order = await deps.store.loadOrder(ORDER_ID)
  if (!order) throw new Error('no order')
  const ctx = await buildContext(deps, order)
  if ('ok' in ctx) throw new Error(`context: ${ctx.error}`)
  return authorizeFromList(deps, {
    orderId: ORDER_ID, adminEmail: ADMIN, fingerprint: grantFingerprint(ctx), publishOn: '2026-10-20', listId: 'L1', dryRun: false,
    ...(follows ? { youtubeFollows: follows } : {}),
  })
}
const atTheHour = (deps: PromoteDeps) => {
  w.now += 5 * 60 * 60 * 1000
  return runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: (e) => e === ADMIN, dryRun: false })
}

describe('week card 「同意这一周」 also nods YouTube (PM 2026-12-07 「跟」)', () => {
  it('approved from the week card: at the hour Facebook publishes, then YouTube is told once with the week card\'s nod', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    expect(await armFromList(deps, { weekCardRunId: 'card-run-1' })).toMatchObject({ ok: true, outcome: 'armed' })
    const grant = w.row.payload['scheduled_go_public'] as Record<string, unknown>
    expect(grant['youtube_follows']).toEqual({ week_card_run_id: 'card-run-1' })
    expect(yt.calls.scheduled).toHaveLength(0) // approving is not publishing
    expect((await atTheHour(deps)).outcome).toBe('published')
    expect(yt.calls.person).toHaveLength(0)
    expect(yt.calls.scheduled).toHaveLength(1)
    expect(yt.calls.scheduled[0].weekCard).toEqual({ weekCardRunId: 'card-run-1', approvedBy: ADMIN, approvedAt: grant['authorized_at'] })
  })

  it('the production port queues an event the YouTube job\'s record check accepts; any changed field is refused', async () => {
    const sent: GoPublicEventData[] = []
    const port = createPromoteYouTube({
      outlet: async () => ({ connected: true, channelId: 'UC_x' }),
      send: async (event) => { sent.push(event.data as unknown as GoPublicEventData); return { event_ids: ['e1'] } },
      saveReceipt: async () => undefined,
      log: () => undefined,
    })
    const deps = makeDeps(w, port)
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    expect((await atTheHour(deps)).outcome).toBe('published')
    expect(sent).toHaveLength(1)
    expect(sent[0].weekCard?.cardRunId).toBe('card-run-1')
    const stored = clickRecordFromPayload(w.row.payload)
    expect(isRecordedClick([stored], sent[0])).toBe(true)
    for (const change of [
      { clickedBy: 'someone@example.com' }, { clickedAt: new Date(w.now + 1).toISOString() }, { nonce: '00000000-0000-4000-8000-0000000000ff' },
      { weekCard: { cardRunId: 'card-run-2', approvedAt: sent[0].weekCard?.approvedAt ?? '' } },
      { weekCard: { cardRunId: 'card-run-1', approvedAt: new Date(w.now).toISOString() } },
    ]) {
      expect(isRecordedClick([stored], { ...sent[0], ...change })).toBe(false)
    }
  })

  it('approved from the daily list (no week card): YouTube is not told to follow', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await armFromList(deps)
    expect(w.row.payload['scheduled_go_public']).not.toHaveProperty('youtube_follows')
    expect((await atTheHour(deps)).outcome).toBe('published')
    expect(yt.calls.scheduled).toHaveLength(1)
    expect(yt.calls.scheduled[0].weekCard).toBeNull()
  })

  it('a later daily-list approval never takes the week card\'s nod away; a week card after a daily list adds it', async () => {
    const deps = makeDeps(w, recorder())
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    expect(await armFromList(deps)).toMatchObject({ ok: true, outcome: 'already_armed' })
    expect((w.row.payload['scheduled_go_public'] as Record<string, unknown>)['youtube_follows']).toEqual({ week_card_run_id: 'card-run-1' })
    const x = makeWorld()
    const d2 = makeDeps(x, recorder())
    await armFromList(d2)
    expect(await armFromList(d2, { weekCardRunId: 'card-run-2' })).toMatchObject({ ok: true, outcome: 'armed' })
    expect((x.row.payload['scheduled_go_public'] as Record<string, unknown>)['youtube_follows']).toEqual({ week_card_run_id: 'card-run-2' })
  })

  it('PM revokes the Facebook go-public before the hour: nothing publishes, YouTube is never told', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    expect(await revokeGrant(deps, { orderId: ORDER_ID, clientId: CLIENT_ID, by: ADMIN })).toEqual({ ok: true })
    const res = await atTheHour(deps)
    expect(res.outcome).not.toBe('published')
    expect(w.log).not.toContain('meta.promote')
    expect(yt.calls.scheduled).toHaveLength(0)
    expect(yt.calls.person).toHaveLength(0)
  })

  it('Facebook fails at the hour: YouTube is never told, nod or not', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    w.promoteError = new Error('meta said no')
    expect((await atTheHour(deps)).outcome).not.toBe('published')
    expect(yt.calls.scheduled).toHaveLength(0)
  })

  it('Facebook answers with an error but the film did go public at the hour: the nod still counts, YouTube is told once and the record backs it', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    w.promoteError = new Error('FB 500')
    w.publicDespiteError = true
    expect((await atTheHour(deps)).outcome).toBe('published')
    expect(yt.calls.scheduled).toHaveLength(1)
    const run = yt.calls.scheduled[0]
    expect(run.weekCard?.weekCardRunId).toBe('card-run-1')
    expect(isRecordedClick([clickRecordFromPayload(w.row.payload)], goPublicEventFromWeekCardRun({ ...run, weekCard: run.weekCard! }))).toBe(true)
  })

  it('the run cannot be replayed: a second wake-up after publishing does nothing more on either side', async () => {
    const yt = recorder()
    const deps = makeDeps(w, yt)
    await armFromList(deps, { weekCardRunId: 'card-run-1' })
    expect((await atTheHour(deps)).outcome).toBe('published')
    const again = await runScheduledPromote(deps, { orderId: ORDER_ID, executedBy: 'system:week-card:run-1', isApprover: () => true, dryRun: false })
    expect(again.outcome).not.toBe('published')
    expect(w.log.filter((l) => l === 'meta.promote')).toHaveLength(1)
    expect(yt.calls.scheduled).toHaveLength(1)
    expect(goPublicEventFromWeekCardRun({ ...yt.calls.scheduled[0], weekCard: yt.calls.scheduled[0].weekCard! }).nonce).toBe(yt.calls.scheduled[0].requestId)
  })
})

describe('clients without a YouTube port', () => {
  it('behave exactly as before (no port = YouTube never touched)', async () => {
    const deps = makeDeps(w)
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
    expect(w.alerts).toEqual([])
  })
})
