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
import { runScheduledPromote } from './scheduled-action'
import type { PromoteClick, PromoteDeps, PromoteResult, PromoteYouTube, TrafficRow } from './types'
import { clickRecordFromPayload, isRecordedClick } from '@/lib/youtube-publish/click-check'
import { createPromoteYouTube, goPublicEventFromClick } from '@/lib/youtube-publish/go-public-trigger'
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
  orderWriteThrows: Error | null
}

function makeWorld(): World {
  return {
    now: T0, seq: 0, published: false,
    orderRef: { platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z' },
    row: { id: ROW_ID, client_id: CLIENT_ID, payload: { work_order_id: ORDER_ID, platform: 'facebook', page_id: PAGE, video_id: VIDEO, video_state: 'DRAFT', published_at: '2026-10-19T00:00:00.000Z' } },
    log: [], alerts: [], promoteError: null, orderWriteThrows: null,
  }
}

interface Calls { person: PromoteClick[]; scheduled: PromoteClick[] }

function recorder(behaviour: 'ok' | 'throws' | 'rejects' = 'ok'): PromoteYouTube & { calls: Calls } {
  const calls: Calls = { person: [], scheduled: [] }
  const act = async (list: PromoteClick[], c: PromoteClick) => {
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
        if (w.promoteError) throw w.promoteError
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

  it('an alert that itself throws still cannot break Facebook', async () => {
    const yt = recorder('throws')
    const deps = { ...makeDeps(w, yt), alert: () => { throw new Error('logger down') } }
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
  })
})

describe('scheduled go-public (nobody clicking at the time) → YouTube does not follow', () => {
  it('week-card grant then the scheduled run: Facebook publishes, YouTube only gets the "scheduled, nobody clicked" note', async () => {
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
    expect(yt.calls.scheduled[0]).toMatchObject({ clientId: CLIENT_ID, workOrderId: ORDER_ID, by: ADMIN })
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

describe('clients without a YouTube port', () => {
  it('behave exactly as before (no port = YouTube never touched)', async () => {
    const deps = makeDeps(w)
    const r = await confirm(deps, await previewToken(deps))
    expect(r.ok && r.kind).toBe('promoted')
    expect(w.alerts).toEqual([])
  })
})
