/**
 * End-to-end recovery run: the real worker + the real Facebook adapter, fake Graph network, in-memory work order.
 *
 * Replays the 2026-12-08 case: a draft uploaded, its read-back failed, and the old recovery gave up for good
 * ("请人工核对") because it looked for the draft in a list Meta fills with published Reels only. After the fix the
 * worker picks that order up once more, reads the anchored video by its own id, keeps Meta's error when the read
 * fails, and records the draft when Meta confirms it. At no point may anything be uploaded or posted.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: vi.fn() } }))
vi.mock('@/lib/workflows/inngest-event', () => ({ sendInngestEvent: vi.fn(async () => ({ event_ids: ['evt-1'] })) }))
vi.mock('@/lib/meta/token-manager', () => ({ getStoredPageToken: vi.fn(async () => 'stored-page-key') }))

import { supabaseAdmin } from '@/lib/supabase'
import { REEL_AUTO_CHECK_KEYS, REEL_HUMAN_CHECK_KEYS } from '@/lib/social/content-review'
import { encodeIdemTag } from './facebook-reel-adapter'
import { LEGACY_INTERRUPTED_REASON, runPublishWorker } from './publish-worker'

const WO = '00000000-0000-4000-8000-0000000000a1'
const CLIENT = 'c0000000-0000-4000-8000-000000000009'
const PAGE = 'page-1'
const VIDEO = '900000000000001'

type Row = Record<string, unknown>
let row: Row
let graphCalls: Array<{ url: string; method: string }>

function freshRow(): Row {
  return {
    id: WO, client_id: CLIENT, master_brief_id: 'mb-1', created_at: '2026-12-01T00:00:00Z',
    status: 'publish_failed', next_retry_at: null, publish_attempts: 1,
    reject_reason: LEGACY_INTERRUPTED_REASON,
    published_ref: { provisional: true, platform: 'facebook', page_id: PAGE, video_id: VIDEO },
    review_ref: {
      approved_at: '2026-10-20T00:00:00.000Z',
      checklist_human: REEL_HUMAN_CHECK_KEYS.map(key => ({ key, judge: 'HUMAN', outcome: 'PASS', detail: null, source_ref: key.startsWith('factual_') ? 'https://example.test/s' : null })),
    },
    output: { video_path: 'renders/c/wo/final.mp4', quality_checklist_auto: REEL_AUTO_CHECK_KEYS.map(key => ({ key, judge: 'AUTO', outcome: 'PASS', detail: 'measured', source_ref: null })) },
    brief: { angle: 'Station', copy: { segments: [{ caption: 'Train through a building' }], endcard: { cta: 'See the itinerary', url: 'https://example.test/tour' } } },
  }
}

/** In-memory content_work_orders with just the query shapes the worker uses. */
function installDb() {
  vi.mocked(supabaseAdmin.from).mockImplementation((table: string) => {
    const q = { or: false, is: false, update: null as Row | null, statusGuard: undefined as unknown, select: '' }
    const result = (): { data: unknown; error: null } => {
      if (table === 'clients') {
        return q.select.includes('brand_redline_phrases')
          ? { data: { brand_redline_phrases: [] }, error: null }
          : { data: { factory_config: { publish_target: { platform: 'facebook', page_id: PAGE } } }, error: null }
      }
      if (table === 'master_briefs') {
        return { data: q.select.includes('excluded_topics') ? { excluded_topics: [] } : { brand_name: 'Example Brand' }, error: null }
      }
      if (table !== 'content_work_orders') return { data: null, error: null }
      if (q.update) {
        if (q.statusGuard !== undefined && q.statusGuard !== row['status']) return { data: null, error: null }
        row = { ...row, ...q.update }
        return { data: q.update['status'] === 'publishing' ? { ...row } : null, error: null }
      }
      const now = new Date().toISOString()
      const due = q.or && (row['status'] === 'approved'
        || (row['status'] === 'publish_failed' && typeof row['next_retry_at'] === 'string' && (row['next_retry_at'] as string) <= now))
      const legacy = q.is && row['status'] === 'publish_failed' && row['next_retry_at'] === null
        && row['reject_reason'] === LEGACY_INTERRUPTED_REASON && (row['published_ref'] as Row | null)?.['provisional'] === true
      return { data: due || legacy ? { id: WO, status: row['status'] } : null, error: null }
    }
    const b: Record<string, unknown> = {}
    for (const m of ['order', 'limit', 'insert']) b[m] = () => b
    b.select = (cols?: string) => { q.select = cols ?? ''; return b }
    b.or = () => { q.or = true; return b }
    b.is = () => { q.is = true; return b }
    b.eq = (col: string, val: unknown) => { if (col === 'status' && q.update) q.statusGuard = val; return b }
    b.update = (p: Row) => { q.update = p; return b }
    b.maybeSingle = () => Promise.resolve(result())
    b.single = () => Promise.resolve(result())
    b.then = (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve)
    return b as never
  })
}

/** Fake Graph: page name, then the anchored video read answered by `videoReads` in turn. Anything else = a bug. */
function installGraph(videoReads: Array<{ status: number; body: Row }>) {
  let n = 0
  graphCalls = []
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    graphCalls.push({ url, method: init?.method ?? 'GET' })
    if (url.includes(`/${PAGE}?fields=name`)) return Response.json({ name: 'Example Brand' })
    if (url.includes(`/${VIDEO}?fields=`)) {
      const r = videoReads[Math.min(n++, videoReads.length - 1)]
      return Response.json(r.body, { status: r.status })
    }
    return Response.json({ error: { message: `unexpected call ${url}` } }, { status: 599 })
  }))
}

const draftOnMeta = { status: 200, body: { from: { id: PAGE }, description: `Train through a building${encodeIdemTag(WO)}`, published: false, updated_time: '2026-12-07T23:05:00+0000' } }
const permissionError = { status: 400, body: { error: { message: '(#10) Application does not have permission for this action', type: 'OAuthException', code: 10, error_subcode: 2069007, fbtrace_id: 'Trace1' } } }

function assertNothingUploadedOrPosted() {
  expect(graphCalls.filter(c => c.method !== 'GET')).toEqual([])
  expect(graphCalls.some(c => c.url.includes('rupload') || c.url.includes('/video_reels'))).toBe(false)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  row = freshRow()
  installDb()
})

describe('recovery run on an order the old recovery gave up on', () => {
  it('🔴 read fails → Meta code kept, looked up again later → Meta confirms the draft → recorded as a draft; nothing uploaded', async () => {
    installGraph([permissionError, draftOnMeta])

    const first = await runPublishWorker({ draft: true, workerId: 'dry-run' })
    expect(first.detail).toBe('recovery_look_again')
    expect(row['status']).toBe('publish_failed')
    expect(row['publish_attempts']).toBe(2)
    expect(typeof row['next_retry_at']).toBe('string')
    expect(String(row['reject_reason'])).toContain('code 10 / subcode 2069007')
    expect(String(row['reject_reason'])).not.toContain('stored-page-key')
    expect((row['published_ref'] as Row)['video_id']).toBe(VIDEO) // the anchor stays
    assertNothingUploadedOrPosted()

    row = { ...row, next_retry_at: new Date(Date.now() - 1000).toISOString() } // the back-off has passed
    const second = await runPublishWorker({ draft: true, workerId: 'dry-run' })
    expect(second.result).toBe('drafted')
    expect(row['status']).toBe('published')
    expect(row['reject_reason']).toBeNull()
    expect(row['published_ref']).toMatchObject({ video_id: VIDEO, page_id: PAGE, video_state: 'DRAFT', published_at: '2026-12-07T23:05:00.000Z' })
    assertNothingUploadedOrPosted()

    const third = await runPublishWorker({ draft: true, workerId: 'dry-run' })
    expect(third.result).toBe('no_candidate') // settled: not picked up again
  })

  it('🔴 the anchored video is someone else\'s → handed to a person once, never picked up again, nothing uploaded', async () => {
    installGraph([{ status: 200, body: { ...draftOnMeta.body, from: { id: 'page-other' } } }])

    const first = await runPublishWorker({ draft: true, workerId: 'dry-run' })
    expect(first.detail).toBe('interrupted_verify_manual')
    expect(row).toMatchObject({ status: 'publish_failed', next_retry_at: null })
    expect(row['reject_reason']).not.toBe(LEGACY_INTERRUPTED_REASON)
    assertNothingUploadedOrPosted()

    expect((await runPublishWorker({ draft: true, workerId: 'dry-run' })).result).toBe('no_candidate')
  })
})
