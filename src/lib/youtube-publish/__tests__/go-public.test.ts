/**
 * The confirmed-click path to YouTube: execute mode of the public step, runGoPublic, and one
 * end-to-end run of the real workflow code (staging, downloader, gate loader, publish step)
 * against a fake YouTube + fake storage network and an in-memory receipt/grant store.
 */
import { describe, expect, it, vi } from 'vitest'
import { PUBLISH_GATE_IDS, type GateResult } from '../gates'
import { runGoPublic, runPublicStep, runStaging, type GoPublicDeps, type GoPublicEventData, type PublicStepDeps } from '../workflow'
import { reviewedOrderForUpload, type ReceiptRow, type StagedVideo } from '../store'
import { loadGateResults, loadPreUploadGates, PRE_UPLOAD_GATE_IDS, type GateLoaderDeps } from '../gates-loader'
import type { GateWithNote } from '../gate-evidence'
import { readBackVideo } from '../client'
import { fetchFactoryVideo } from '@/lib/inngest/functions/youtube-publish'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proj.supabase.co'

const CHANNEL = 'UC_target_channel_0000000'
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), { status: 200, ...init })
const channelsOk = (id = CHANNEL) => json({ items: [{ id, snippet: { title: 'Target' } }] })
const videoBack = (privacy: string) =>
  json({ items: [{ id: 'v1', snippet: { channelId: CHANNEL, title: 'T', thumbnails: { high: { url: 'https://i/x.jpg' } } }, status: { privacyStatus: privacy, license: 'youtube' } }] })
const allPass: GateResult[] = PUBLISH_GATE_IDS.map((id) => ({ id, videoId: 'v1', status: 'pass', evidence: 'doc:x' }))
const isWrite = (c: unknown[]) => ((c[1] as RequestInit | undefined)?.method ?? 'GET') !== 'GET'

function publicDeps(over: Partial<PublicStepDeps> = {}) {
  const saved: ReceiptRow[] = []
  const deps: PublicStepDeps = {
    consume: async () => ({ clientId: 'c1', channelId: CHANNEL, videoId: 'v1', grantedBy: 'pm@example.com', grantedAt: new Date().toISOString() }),
    getStaged: async () => ({ videoId: 'v1', channelId: CHANNEL, workOrderId: 'w1', thumbnailUrl: null, gates: [] }),
    getChannelId: async () => CHANNEL,
    getToken: async () => 'tok',
    buildGates: async () => allPass,
    saveReceipt: async (r) => void saved.push(r),
    ...over,
  }
  return { deps, saved }
}

describe('runPublicStep in execute mode', () => {
  it('all gates pass + right channel + read-back public -> published, no_publish false, gates kept in the receipt', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(channelsOk()).mockResolvedValueOnce(videoBack('private'))
      .mockResolvedValueOnce(json({})).mockResolvedValueOnce(videoBack('public'))
    const { deps, saved } = publicDeps({ fetchImpl: f })
    const r = await runPublicStep({ clientId: 'c1', nonce: 'n1' }, deps, 'execute')
    expect(r).toMatchObject({ status: 'published', noPublish: false, authorizedBy: 'pm@example.com', authorizationNonce: 'n1', workOrderId: 'w1' })
    expect((r.detail as { gates: GateResult[] }).gates).toHaveLength(7)
    expect(f.mock.calls.filter(isWrite)).toHaveLength(1)
    expect(saved).toHaveLength(1)
  })

  it('no grant (missing or already used) -> blocked, nothing called', async () => {
    const f = vi.fn()
    const { deps } = publicDeps({ consume: async () => null, fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'used' }, deps, 'execute')).toMatchObject({ status: 'blocked', reason: 'authorization_invalid', noPublish: true })
    expect(f).not.toHaveBeenCalled()
  })

  it('every receipt of a go-public step names the film, even one written before the staged video is known', async () => {
    const { deps, saved } = publicDeps({ consume: async () => null })
    await runPublicStep({ clientId: 'c1', nonce: 'used', workOrderId: 'w7' }, deps, 'execute')
    const { deps: d2, saved: s2 } = publicDeps({ getStaged: async () => null })
    await runPublicStep({ clientId: 'c1', nonce: 'n', workOrderId: 'w7' }, d2, 'execute')
    expect([...saved, ...s2].map((r) => [r.reason, r.workOrderId])).toEqual([['authorization_invalid', 'w7'], ['video_not_staged', 'w7']])
  })

  it('a grant older than 30 minutes -> blocked, no write', async () => {
    const f = vi.fn()
    const stale = new Date(Date.now() - 31 * 60 * 1000).toISOString()
    const { deps } = publicDeps({ consume: async () => ({ clientId: 'c1', channelId: CHANNEL, videoId: 'v1', grantedBy: 'pm', grantedAt: stale }), fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps, 'execute')).toMatchObject({ status: 'blocked', reason: 'authorization_invalid' })
    expect(f.mock.calls.filter(isWrite)).toHaveLength(0)
  })

  it('one gate without evidence -> blocked with that gate named, no write', async () => {
    const f = vi.fn()
    const gates = allPass.map((g) => (g.id === 'linked_long_video_saved' ? { ...g, status: 'unknown' as const, evidence: undefined } : g))
    const { deps } = publicDeps({ buildGates: async () => gates, fetchImpl: f })
    const r = await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps, 'execute')
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([{ id: 'linked_long_video_saved', reason: 'unknown' }])
    expect(f).not.toHaveBeenCalled()
  })

  it('the authorised account does not manage the channel -> blocked channel_mismatch, no write', async () => {
    const f = vi.fn().mockResolvedValueOnce(channelsOk('UC_someone_else_000000000'))
    const { deps } = publicDeps({ fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps, 'execute')).toMatchObject({ status: 'blocked', reason: 'channel_mismatch', noPublish: true })
    expect(f.mock.calls.filter(isWrite)).toHaveLength(0)
  })

  it('the staged receipt is on another channel -> blocked before any network call', async () => {
    const f = vi.fn()
    const { deps } = publicDeps({ getStaged: async () => ({ videoId: 'v1', channelId: 'UC_other_channel_00000000', workOrderId: 'w1', thumbnailUrl: null, gates: [] }), fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps, 'execute')).toMatchObject({ status: 'blocked', reason: 'video_not_staged' })
    expect(f).not.toHaveBeenCalled()
  })

  it('update accepted but read-back is not public -> not published (failed, status_unknown, flagged as maybe public)', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(channelsOk()).mockResolvedValueOnce(videoBack('private'))
      .mockResolvedValueOnce(json({})).mockResolvedValueOnce(videoBack('private'))
    const { deps } = publicDeps({ fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps, 'execute')).toMatchObject({ status: 'failed', reason: 'status_unknown', noPublish: false })
  })

  it('the default mode stays dry run even with every gate passing', async () => {
    const f = vi.fn().mockResolvedValueOnce(channelsOk()).mockResolvedValueOnce(videoBack('private'))
    const { deps } = publicDeps({ fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)).toMatchObject({ status: 'dry_run_ok', noPublish: true })
    expect(f.mock.calls.filter(isWrite)).toHaveLength(0)
  })
})

const click: GoPublicEventData = { clientId: 'c1', nonce: '11111111-1111-4111-8111-111111111111', workOrderId: 'w1', clickedBy: 'pm@example.com', clickedAt: '2026-12-06T01:00:00.000Z' }

const preUploadPass: GateWithNote[] = PRE_UPLOAD_GATE_IDS.map((id) => ({ id, videoId: '', status: 'pass', evidence: 'doc:x' }))

function goDeps(over: Partial<GoPublicDeps> = {}) {
  const saved: ReceiptRow[] = []
  const deps = {
    verifyClick: vi.fn(async () => true),
    now: () => new Date('2026-12-06T01:05:00.000Z'),
    getChannelId: vi.fn(async (): Promise<string | null> => CHANNEL),
    preUploadGates: vi.fn(async (): Promise<GateWithNote[] | null> => preUploadPass),
    findStaged: vi.fn(async (): Promise<StagedVideo | null> => ({ videoId: 'v9', channelId: CHANNEL, workOrderId: 'w1', thumbnailUrl: null, gates: [] })),
    stage: vi.fn(async (): Promise<ReceiptRow> => ({ requestId: 'r', clientId: 'c1', channelId: CHANNEL, stage: 'staging', status: 'staged', videoId: 'vNew', noPublish: true })),
    grant: vi.fn(async () => undefined),
    publicStep: vi.fn(async (): Promise<ReceiptRow> => ({ requestId: 'p', clientId: 'c1', channelId: CHANNEL, stage: 'public_step', status: 'published', noPublish: false })),
    saveReceipt: vi.fn(async (r: ReceiptRow) => void saved.push(r)),
    ...over,
  }
  return { deps, saved }
}

describe('runGoPublic', () => {
  it('reuses the existing private upload (never uploads twice) and dates the grant at the click', async () => {
    const { deps } = goDeps()
    await runGoPublic(click, deps)
    expect(deps.stage).not.toHaveBeenCalled()
    expect(deps.preUploadGates).not.toHaveBeenCalled() // an existing private copy needs no pre-upload check
    expect(deps.verifyClick).toHaveBeenCalledWith(click)
    expect(deps.grant).toHaveBeenCalledWith({ nonce: click.nonce, clientId: 'c1', channelId: CHANNEL, videoId: 'v9', grantedBy: 'pm@example.com', grantedAt: click.clickedAt })
    expect(deps.publicStep).toHaveBeenCalledWith({ clientId: 'c1', nonce: click.nonce, workOrderId: 'w1' })
  })

  it('a click the Facebook record does not show -> blocked click_not_found, nothing read, uploaded or granted', async () => {
    const { deps, saved } = goDeps({ verifyClick: vi.fn(async () => false) })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'click_not_found', noPublish: true, workOrderId: 'w1' })
    expect(saved).toHaveLength(1)
    for (const fn of [deps.findStaged, deps.preUploadGates, deps.stage, deps.grant, deps.publicStep]) expect(fn).not.toHaveBeenCalled()
  })

  it.each([
    ['31 minutes after the click', '2026-12-06T01:31:00.000Z', click.clickedAt],
    ['a click time in the future', '2026-12-06T00:59:00.000Z', click.clickedAt],
    ['a click time that is not a time', '2026-12-06T01:05:00.000Z', 'not-a-time'],
  ])('%s -> blocked click_expired before anything is read, uploaded or granted', async (_label, now, clickedAt) => {
    const { deps, saved } = goDeps({ now: () => new Date(now) })
    const r = await runGoPublic({ ...click, clickedAt }, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'click_expired', noPublish: true, workOrderId: 'w1' })
    expect(saved).toHaveLength(1)
    for (const fn of [deps.findStaged, deps.preUploadGates, deps.stage, deps.grant, deps.publicStep]) expect(fn).not.toHaveBeenCalled()
  })

  it('exactly 30 minutes after the click is still in time', async () => {
    const { deps } = goDeps({ now: () => new Date('2026-12-06T01:30:00.000Z') })
    await runGoPublic(click, deps)
    expect(deps.publicStep).toHaveBeenCalledTimes(1)
  })

  it('the click check itself failing -> failed receipt, nothing uploaded or granted', async () => {
    const { deps } = goDeps({ verifyClick: vi.fn(async () => { throw new Error('db down') }) })
    expect(await runGoPublic(click, deps)).toMatchObject({ status: 'failed', reason: 'go_public_error', noPublish: true })
    expect(deps.stage).not.toHaveBeenCalled()
    expect(deps.grant).not.toHaveBeenCalled()
  })

  it.each([
    ['fails', { status: 'fail' as const, evidence: undefined, note: 'price on screen' }, 'fail'],
    ['is unknown', { status: 'unknown' as const, evidence: undefined }, 'unknown'],
    ['passes without evidence', { status: 'pass' as const, evidence: ' ' }, 'pass without evidence'],
  ])('nothing staged and a pre-upload gate %s -> blocked before any upload, gate named', async (_label, change, reason) => {
    const gates = preUploadPass.map((g) => (g.id === 'no_price_on_screen' ? { ...g, ...change } : g))
    const { deps, saved } = goDeps({ findStaged: vi.fn(async () => null), preUploadGates: vi.fn(async () => gates) })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'gates_not_passed', noPublish: true, channelId: CHANNEL, workOrderId: 'w1' })
    expect(r.detail).toMatchObject({ preflight: true, blockingGates: [{ id: 'no_price_on_screen', reason }] })
    expect(saved).toHaveLength(1)
    expect(deps.stage).not.toHaveBeenCalled()
    expect(deps.grant).not.toHaveBeenCalled()
    expect(deps.publicStep).not.toHaveBeenCalled()
  })

  it('a film the pre-upload check cannot read is left to staging, which refuses it without uploading', async () => {
    const { deps } = goDeps({ findStaged: vi.fn(async () => null), preUploadGates: vi.fn(async () => null) })
    await runGoPublic(click, deps)
    expect(deps.stage).toHaveBeenCalledTimes(1)
  })

  it('uploads privately first when nothing is staged, then grants that new video', async () => {
    const { deps } = goDeps({ findStaged: vi.fn(async () => null) })
    await runGoPublic(click, deps)
    expect(deps.stage).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'c1', workOrderId: 'w1' }))
    expect(deps.grant).toHaveBeenCalledWith(expect.objectContaining({ videoId: 'vNew' }))
  })

  it('staging refused -> one blocked receipt naming why, no grant, no public step', async () => {
    const { deps, saved } = goDeps({
      findStaged: vi.fn(async () => null),
      stage: vi.fn(async (): Promise<ReceiptRow> => ({ requestId: 'r', clientId: 'c1', channelId: CHANNEL, stage: 'staging', status: 'blocked', reason: 'already_staged', noPublish: true })),
    })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'staging_not_ready', noPublish: true, authorizedBy: 'pm@example.com', detail: { stagingReason: 'already_staged' } })
    expect(saved).toHaveLength(1)
    expect(deps.grant).not.toHaveBeenCalled()
    expect(deps.publicStep).not.toHaveBeenCalled()
  })

  it('a grant that cannot be written (e.g. the same click delivered twice) -> failed receipt, no public step', async () => {
    const { deps } = goDeps({ grant: vi.fn(async () => { throw new Error('duplicate key') }) })
    expect(await runGoPublic(click, deps)).toMatchObject({ status: 'failed', reason: 'go_public_error', noPublish: true })
    expect(deps.publicStep).not.toHaveBeenCalled()
  })
})

// ─── real code + fake network ────────────────────────────────────────────────

const ORDER = {
  id: 'w1',
  status: 'published',
  output: {
    video_path: 'renders/c1/w1.mp4',
    caption: 'HARBOUR AT DUSK · OLD TOWN',
    quality_checklist_auto: [
      { key: 'resolution_aspect_ratio_correct', outcome: 'PASS' },
      { key: 'cover_frame_not_blank_or_placeholder', outcome: 'PASS' },
    ],
    maliang_check: {
      video_url: 'https://proj.supabase.co/storage/v1/object/public/content-factory/renders/c1/w1.mp4',
      shots: [
        { t_start: 0, t_end: 3, shown: 'Harbour skyline at dusk', text_seen: 'HARBOUR\nAT DUSK' },
        { t_start: 3, t_end: 6, shown: 'Old town lanes', text_seen: 'OLD TOWN' },
      ],
      audio: { music_present: true, transcript: '' },
    },
  },
  review_ref: {
    checklist_human: [
      { key: 'viral_recipe_hook_matched', outcome: 'PASS' },
      { key: 'factual_claims_have_source', outcome: 'PASS', source_ref: 'https://www.example.com/tours/harbour' },
      { key: 'factual_claims_source_verified', outcome: 'PASS', source_ref: 'https://www.example.com/tours/harbour' },
    ],
  },
  brief: {
    remotion: { props: { hook: { lines: ['HARBOUR', 'AT DUSK'] }, musicFile: 'music/track_a.mp3' } },
    copy: { caption: 'Harbour at dusk.\n\nFull itinerary in the first comment.' },
  },
}

/** A tiny YouTube + storage double that keeps the video's state between calls. */
function fakeNetwork(opts: { stayPrivate?: boolean } = {}) {
  const state = { privacy: null as string | null, uploads: 0, statusWrites: 0, uploadedTitle: '', unexpected: [] as string[] }
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    if (url.startsWith('https://proj.supabase.co/storage/')) return new Response('video-bytes', { headers: { 'content-type': 'video/mp4' } })
    if (url.includes('/youtube/v3/channels')) return channelsOk()
    if (url.includes('/upload/youtube/v3/videos') && method === 'POST') {
      state.uploadedTitle = (JSON.parse(String(init?.body)) as { snippet: { title: string } }).snippet.title
      return new Response('{}', { headers: { location: 'https://upload.example/session1' } })
    }
    if (url === 'https://upload.example/session1' && method === 'PUT') {
      state.uploads += 1
      state.privacy = 'private'
      return json({ id: 'yt1' })
    }
    if (url.includes('/youtube/v3/videos?part=status') && method === 'PUT') {
      state.statusWrites += 1
      if (!opts.stayPrivate) state.privacy = 'public'
      return json({})
    }
    if (url.includes('/youtube/v3/videos?part=snippet,status')) {
      return json({ items: [{ id: 'yt1', snippet: { channelId: CHANNEL, title: state.uploadedTitle, thumbnails: { high: { url: 'https://i.ytimg.com/vi/yt1/hq.jpg' } } }, status: { privacyStatus: state.privacy } }] })
    }
    state.unexpected.push(`${method} ${url}`)
    return new Response('unexpected', { status: 500 })
  }
  return { state, fetchImpl }
}

function realChain(fetchImpl: typeof fetch, longVideo: GateLoaderDeps['getLongVideo'], order: typeof ORDER = ORDER) {
  const receipts: ReceiptRow[] = []
  const grants = new Map<string, { clientId: string; channelId: string; videoId: string; grantedBy: string; grantedAt: string; consumed: boolean }>()
  const save = async (r: ReceiptRow) => void receipts.push(r)
  const staged = (videoId?: string, workOrderId?: string): StagedVideo | null => {
    const r = [...receipts].reverse().find((x) => x.stage === 'staging' && x.status === 'staged' && (!videoId || x.videoId === videoId) && (!workOrderId || x.workOrderId === workOrderId))
    return r?.videoId ? { videoId: r.videoId, channelId: r.channelId, workOrderId: r.workOrderId ?? null, thumbnailUrl: null, gates: [] } : null
  }
  const gateDeps: GateLoaderDeps = {
    getOrderRow: async () => order,
    getDomain: async () => 'example.com',
    getRecentMusic: async () => [],
    getLongVideo: longVideo,
    readBack: readBackVideo,
    now: () => new Date(),
    fetchImpl,
  }
  const publicStepDeps: PublicStepDeps = {
    consume: async (nonce) => {
      const g = grants.get(nonce)
      if (!g || g.consumed) return null
      g.consumed = true
      return g
    },
    getStaged: async (_c, v) => staged(v),
    getChannelId: async () => CHANNEL,
    getToken: async () => 'tok',
    buildGates: (c, s, t) => loadGateResults(c, s, t, gateDeps),
    saveReceipt: save,
    fetchImpl,
  }
  const deps: GoPublicDeps = {
    verifyClick: async () => true,
    now: () => new Date(),
    getChannelId: async () => CHANNEL,
    preUploadGates: async (c, w) => {
      const order = reviewedOrderForUpload(ORDER, process.env.NEXT_PUBLIC_SUPABASE_URL)
      return order ? loadPreUploadGates(c, w, order.title, gateDeps) : null
    },
    findStaged: async (_c, w) => staged(undefined, w),
    stage: (ev) => runStaging(ev, {
      getChannelId: async () => CHANNEL,
      getWorkOrder: async () => reviewedOrderForUpload(ORDER, process.env.NEXT_PUBLIC_SUPABASE_URL),
      getContentPost: async () => null,
      alreadyStaged: async () => receipts.some((r) => r.stage === 'staging' && r.workOrderId === 'w1' && r.status === 'staged'),
      getToken: async () => 'tok',
      fetchVideo: (url) => fetchFactoryVideo(url, fetchImpl),
      saveReceipt: save,
      fetchImpl,
    }),
    grant: async (g) => {
      if (grants.has(g.nonce)) throw new Error('duplicate key value violates unique constraint')
      grants.set(g.nonce, { ...g, consumed: false })
    },
    publicStep: (ev) => runPublicStep(ev, publicStepDeps, 'execute'),
    saveReceipt: save,
  }
  return { deps, receipts }
}

const recorded = async () => ({ url: 'https://www.youtube.com/watch?v=long1', recordedBy: 'pm@example.com', recordedAt: new Date().toISOString() })
const nowClick = (nonce: string): GoPublicEventData => ({ ...click, nonce, clickedAt: new Date().toISOString() })

/** The admin tool's private upload made before the click (the only way a long video can be linked in time). */
const preStage = (deps: GoPublicDeps) => deps.stage({ requestId: '99999999-9999-4999-8999-999999999999', clientId: 'c1', workOrderId: 'w1' })

describe('confirmed click -> YouTube, real workflow code over a fake network', () => {
  it('no private copy yet: stopped before upload on the long-video link (only possible on an uploaded copy), nothing left on the channel', async () => {
    const net = fakeNetwork()
    const { deps, receipts } = realChain(net.fetchImpl, recorded)
    const r = await runGoPublic(nowClick('55555555-5555-4555-8555-555555555555'), deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true, detail: { preflight: true } })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([{ id: 'linked_long_video_saved', reason: 'unknown' }])
    expect(net.state).toMatchObject({ uploads: 0, statusWrites: 0 })
    expect(net.state.unexpected).toEqual([])
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['public_step:blocked'])
  })

  it('copy uploaded privately in advance with its long video recorded: the click proves all seven gates, goes public, reads back public', async () => {
    const net = fakeNetwork()
    const { deps, receipts } = realChain(net.fetchImpl, recorded)
    await preStage(deps)
    expect(net.state).toMatchObject({ uploads: 1, privacy: 'private', uploadedTitle: 'Harbour At Dusk' })
    const r = await runGoPublic(nowClick('22222222-2222-4222-8222-222222222222'), deps)
    expect(net.state.unexpected).toEqual([])
    expect(r).toMatchObject({ stage: 'public_step', status: 'published', noPublish: false, videoId: 'yt1', authorizedBy: 'pm@example.com' })
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 1, privacy: 'public' })
    const gates = (r.detail as { gates: Array<{ status: string; evidence?: string }> }).gates
    expect(gates.map((g) => g.status)).toEqual(Array(7).fill('pass'))
    expect(gates.every((g) => g.evidence)).toBe(true)
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['staging:pending', 'staging:staged', 'public_step:published'])
  })

  it('a second click reuses the same YouTube video (no second upload) and refuses because it is already public', async () => {
    const net = fakeNetwork()
    const { deps } = realChain(net.fetchImpl, recorded)
    await preStage(deps)
    await runGoPublic(nowClick('33333333-3333-4333-8333-333333333333'), deps)
    const again = await runGoPublic(nowClick('44444444-4444-4444-8444-444444444444'), deps)
    expect(again).toMatchObject({ status: 'blocked', reason: 'already_public', noPublish: true })
    expect(net.state.uploads).toBe(1)
    expect(net.state.statusWrites).toBe(1)
  })

  it('copy uploaded in advance but no long-video record: nothing goes public, the receipt says which gate', async () => {
    const net = fakeNetwork()
    const { deps } = realChain(net.fetchImpl, async () => null)
    await preStage(deps)
    const r = await runGoPublic(nowClick('88888888-8888-4888-8888-888888888888'), deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([{ id: 'linked_long_video_saved', reason: 'unknown' }])
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 0, privacy: 'private' })
  })

  it('a film with a price on screen is stopped before upload: no private copy is left on the channel', async () => {
    const net = fakeNetwork()
    const priced = { ...ORDER, output: { ...ORDER.output, caption: 'HARBOUR AT DUSK · FROM NZ$2,699' } }
    const { deps, receipts } = realChain(net.fetchImpl, recorded, priced)
    const r = await runGoPublic(nowClick('77777777-7777-4777-8777-777777777777'), deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true, detail: { preflight: true } })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([
      { id: 'linked_long_video_saved', reason: 'unknown' },
      { id: 'no_price_on_screen', reason: 'fail' },
    ])
    expect(net.state).toMatchObject({ uploads: 0, statusWrites: 0 })
    expect(net.state.unexpected).toEqual([])
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['public_step:blocked'])
  })

  it('read-back still private after the update -> receipt is not published', async () => {
    const net = fakeNetwork({ stayPrivate: true })
    const { deps } = realChain(net.fetchImpl, recorded)
    await preStage(deps)
    const r = await runGoPublic(nowClick('66666666-6666-4666-8666-666666666666'), deps)
    expect(r.status).not.toBe('published')
    expect(r).toMatchObject({ status: 'failed', reason: 'status_unknown' })
  })
})
