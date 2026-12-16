/**
 * The confirmed-click path to YouTube: execute mode of the public step, runGoPublic, and end-to-end runs of the
 * real workflow code (approval-time staging, downloader, link record, gate loader, publish step) against a fake
 * YouTube + fake storage network and an in-memory receipt/grant store.
 */
import { describe, expect, it, vi } from 'vitest'
import { PUBLISH_GATE_IDS, type GateResult } from '../gates'
import { runGoPublic, runPublicStep, runStaging, type GoPublicDeps, type GoPublicEventData, type PublicStepDeps, type StagingDeps } from '../workflow'
import { reviewedOrderForUpload, type ReceiptRow, type StagedVideo, type StagingOutcome } from '../store'
import { receiptText } from '../receipt-text'
import { loadGateResults, loadStagingChecks, type GateLoaderDeps } from '../gates-loader'
import type { DocumentaryEpisode } from '../documentary'
import { longVideoLinkFrom, recordLongVideoLink, type LinkInput, type StagedForLink } from '../long-video-link'
import { readBackVideo } from '../client'
import { verifyRecordedClick } from '../click-check'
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

function goDeps(over: Partial<GoPublicDeps> = {}) {
  const saved: ReceiptRow[] = []
  const deps = {
    verifyClick: vi.fn(async () => true),
    now: () => new Date('2026-12-06T01:05:00.000Z'),
    getChannelId: vi.fn(async (): Promise<string | null> => CHANNEL),
    findStaged: vi.fn(async (): Promise<StagedVideo | null> => ({ videoId: 'v9', channelId: CHANNEL, workOrderId: 'w1', thumbnailUrl: null, gates: [] })),
    lastStaging: vi.fn(async (): Promise<StagingOutcome | null> => null),
    grant: vi.fn(async () => undefined),
    publicStep: vi.fn(async (): Promise<ReceiptRow> => ({ requestId: 'p', clientId: 'c1', channelId: CHANNEL, stage: 'public_step', status: 'published', noPublish: false })),
    saveReceipt: vi.fn(async (r: ReceiptRow) => void saved.push(r)),
    ...over,
  }
  return { deps, saved }
}

describe('runGoPublic', () => {
  it('uses the private upload of the film and dates the grant at the click', async () => {
    const { deps } = goDeps()
    await runGoPublic(click, deps)
    expect(deps.verifyClick).toHaveBeenCalledWith(click)
    expect(deps.grant).toHaveBeenCalledWith({ nonce: click.nonce, clientId: 'c1', channelId: CHANNEL, videoId: 'v9', grantedBy: 'pm@example.com', grantedAt: click.clickedAt })
    expect(deps.publicStep).toHaveBeenCalledWith({ clientId: 'c1', nonce: click.nonce, workOrderId: 'w1' })
  })

  it('a click the Facebook record does not show -> blocked click_not_found, nothing read or granted', async () => {
    const { deps, saved } = goDeps({ verifyClick: vi.fn(async () => false) })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'click_not_found', noPublish: true, workOrderId: 'w1' })
    expect(saved).toHaveLength(1)
    for (const fn of [deps.findStaged, deps.grant, deps.publicStep]) expect(fn).not.toHaveBeenCalled()
  })

  it.each([
    ['31 minutes after the click', '2026-12-06T01:31:00.000Z', click.clickedAt],
    ['a click time in the future', '2026-12-06T00:59:00.000Z', click.clickedAt],
    ['a click time that is not a time', '2026-12-06T01:05:00.000Z', 'not-a-time'],
  ])('%s -> blocked click_expired before anything is read or granted', async (_label, now, clickedAt) => {
    const { deps, saved } = goDeps({ now: () => new Date(now) })
    const r = await runGoPublic({ ...click, clickedAt }, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'click_expired', noPublish: true, workOrderId: 'w1' })
    expect(saved).toHaveLength(1)
    for (const fn of [deps.findStaged, deps.grant, deps.publicStep]) expect(fn).not.toHaveBeenCalled()
  })

  it('exactly 30 minutes after the click is still in time', async () => {
    const { deps } = goDeps({ now: () => new Date('2026-12-06T01:30:00.000Z') })
    await runGoPublic(click, deps)
    expect(deps.publicStep).toHaveBeenCalledTimes(1)
  })

  it('the click check itself failing -> failed receipt, nothing granted', async () => {
    const { deps } = goDeps({ verifyClick: vi.fn(async () => { throw new Error('db down') }) })
    expect(await runGoPublic(click, deps)).toMatchObject({ status: 'failed', reason: 'go_public_error', noPublish: true })
    expect(deps.grant).not.toHaveBeenCalled()
  })

  it('no private copy yet -> blocked not_staged on this channel; a click never uploads, grants or goes on', async () => {
    const { deps, saved } = goDeps({ findStaged: vi.fn(async () => null) })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ stage: 'public_step', status: 'blocked', reason: 'not_staged', noPublish: true, channelId: CHANNEL, workOrderId: 'w1', authorizedBy: 'pm@example.com' })
    expect(saved).toHaveLength(1)
    expect(deps.grant).not.toHaveBeenCalled()
    expect(deps.publicStep).not.toHaveBeenCalled()
    expect(r.detail).toBeUndefined()
    expect(receiptText({ stage: r.stage, status: r.status, reason: r.reason ?? null, detail: r.detail ?? null })).toContain('还没私享上传')
  })

  it('no private copy because the film was stopped before upload -> the click names that reason, not "upload first"', async () => {
    const stopped: StagingOutcome = { status: 'blocked', reason: 'gates_not_passed', detail: { preflight: true, blockingGates: [{ id: 'no_price_on_screen', reason: 'fail' }] } }
    const { deps } = goDeps({ findStaged: vi.fn(async () => null), lastStaging: vi.fn(async () => stopped) })
    const r = await runGoPublic(click, deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'not_staged', noPublish: true, detail: { staging: stopped } })
    expect(deps.lastStaging).toHaveBeenCalledWith('c1', 'w1')
    const text = receiptText({ stage: r.stage, status: r.status, reason: r.reason ?? null, detail: r.detail ?? null })
    expect(text).toBe('上传前检查有 1 项没过：「画面上没有价格」，YouTube 没传也没发；Facebook 照常')
    expect(deps.grant).not.toHaveBeenCalled()
  })

  it('the upload-attempt lookup failing still leaves the plain not_staged receipt (never a failure)', async () => {
    const { deps } = goDeps({ findStaged: vi.fn(async () => null), lastStaging: vi.fn(async () => { throw new Error('db down') }) })
    expect(await runGoPublic(click, deps)).toMatchObject({ status: 'blocked', reason: 'not_staged' })
  })

  it('a week-card run (PM 2026-12-07 「跟」): the public step is told so, and every early stop is labelled with that card', async () => {
    const weekCard = { cardRunId: 'card-run-1', approvedAt: '2026-12-04T03:00:00.000Z' }
    const { deps } = goDeps()
    await runGoPublic({ ...click, weekCard }, deps)
    expect(deps.publicStep).toHaveBeenCalledWith({ clientId: 'c1', nonce: click.nonce, workOrderId: 'w1', basis: 'week_card' })
    const notFound = await runGoPublic({ ...click, weekCard }, goDeps({ verifyClick: vi.fn(async () => false) }).deps)
    expect(notFound.detail).toEqual({ authorizationBasis: 'week_card', weekCardRunId: 'card-run-1' })
    const text = (r: ReceiptRow) => receiptText({ stage: r.stage, status: r.status, reason: r.reason ?? null, detail: r.detail ?? null })
    expect(text(notFound)).toBe('到点后台核对不到周卡授权的记录，YouTube 没跟着发；Facebook 照常')
    const noCopy = await runGoPublic({ ...click, weekCard }, goDeps({ findStaged: vi.fn(async () => null) }).deps)
    expect(text(noCopy)).toBe('到点时这条还没私享上传，YouTube 没跟着发；Facebook 照常')
    const stopped: StagingOutcome = { status: 'blocked', reason: 'gates_not_passed', detail: { preflight: true, blockingGates: [{ id: 'title_matches_footage', reason: 'fail' }] } }
    const blocked = await runGoPublic({ ...click, weekCard }, goDeps({ findStaged: vi.fn(async () => null), lastStaging: vi.fn(async () => stopped) }).deps)
    expect(text(blocked)).toBe('到点 YouTube 没跟着发：上传前检查有 1 项没过：「标题对得上画面」，YouTube 没传也没发；Facebook 照常')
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

const EPISODE: DocumentaryEpisode = { key: 'harbour-after-dark', place: 'harbour', url: 'https://www.youtube.com/watch?v=harbourDocA', videoId: 'harbourDocA' }

/**
 * The whole path with the real workflow code: approval-time private upload (runStaging), the Studio link recorded
 * through ME (recordLongVideoLink, kept on the staged receipt like the database does), then the click (runGoPublic).
 */
function realChain(fetchImpl: typeof fetch, order: typeof ORDER = ORDER, episodes: DocumentaryEpisode[] = [EPISODE]) {
  const receipts: ReceiptRow[] = []
  const grants = new Map<string, { clientId: string; channelId: string; videoId: string; grantedBy: string; grantedAt: string; consumed: boolean }>()
  const save = async (r: ReceiptRow) => void receipts.push(r)
  const stagedRow = (videoId?: string, workOrderId?: string) =>
    [...receipts].reverse().find((x) => x.stage === 'staging' && x.status === 'staged' && (!videoId || x.videoId === videoId) && (!workOrderId || x.workOrderId === workOrderId))
  const staged = (videoId?: string, workOrderId?: string): StagedVideo | null => {
    const r = stagedRow(videoId, workOrderId)
    return r?.videoId ? { videoId: r.videoId, channelId: r.channelId, workOrderId: r.workOrderId ?? null, thumbnailUrl: null, gates: [] } : null
  }
  const forLink = (videoId: string): StagedForLink | null => {
    const r = stagedRow(videoId)
    if (!r?.videoId) return null
    const detail = r.detail ?? {}
    return { requestId: r.requestId, videoId: r.videoId, workOrderId: r.workOrderId ?? null, title: String(detail['title']), stagedAt: '2026-01-01T00:00:00.000Z', detail, link: longVideoLinkFrom(detail['long_video_link']) }
  }
  const gateDeps: GateLoaderDeps = {
    getOrderRow: async () => order,
    getDomain: async () => 'example.com',
    getRecentMusic: async () => [],
    getLongVideo: async (_c, v) => forLink(v)?.link ?? null,
    getDocumentaries: async () => episodes,
    readBack: readBackVideo,
    now: () => new Date(),
    fetchImpl,
  }
  const stagingDeps: StagingDeps = {
    getChannelId: async () => CHANNEL,
    getWorkOrder: async () => reviewedOrderForUpload(order, process.env.NEXT_PUBLIC_SUPABASE_URL),
    getContentPost: async () => null,
    alreadyStaged: async () => receipts.some((r) => r.stage === 'staging' && r.workOrderId === 'w1' && r.status === 'staged'),
    stagingChecks: (c, w, title) => loadStagingChecks(c, w, title, gateDeps),
    getToken: async () => 'tok',
    fetchVideo: (url) => fetchFactoryVideo(url, fetchImpl),
    saveReceipt: save,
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
    buildGates: (c, st, t) => loadGateResults(c, st, t, gateDeps),
    saveReceipt: save,
    fetchImpl,
  }
  const deps: GoPublicDeps = {
    verifyClick: async () => true,
    now: () => new Date(),
    getChannelId: async () => CHANNEL,
    findStaged: async (_c, w) => staged(undefined, w),
    lastStaging: async (_c, w) => {
      const r = [...receipts].reverse().find((x) => x.stage === 'staging' && x.workOrderId === w)
      return r ? { status: r.status, reason: r.reason ?? null, detail: r.detail ?? null } : null
    },
    grant: async (g) => {
      if (grants.has(g.nonce)) throw new Error('duplicate key value violates unique constraint')
      grants.set(g.nonce, { ...g, consumed: false })
    },
    publicStep: (ev) => runPublicStep(ev, publicStepDeps, 'execute'),
    saveReceipt: save,
  }
  /** The review approval's private upload. */
  const approve = () => runStaging({ requestId: '99999999-9999-4999-8999-999999999999', clientId: 'c1', workOrderId: 'w1' }, stagingDeps)
  /** The person who set the related video in Studio records it through ME (first write wins, like the database). */
  const recordLink = (input: Partial<LinkInput> = {}) => recordLongVideoLink('c1', {
    videoId: 'yt1',
    episodeKey: EPISODE.key,
    linkedBy: 'window-164 for pm@example.com',
    linkedAt: new Date(Date.now() - 60_000).toISOString(),
    readback: { method: 'studio_reload', observedText: 'Related video: Harbour After Dark', observedAt: new Date(Date.now() - 30_000).toISOString() },
    ...input,
  }, 'pm@example.com', {
    readStaged: async (_c, v) => forLink(v),
    getDocumentaries: async () => episodes,
    save: async (_c, st, link) => {
      const row = receipts.find((r) => r.requestId === st.requestId)
      if (!row || row.detail?.['long_video_link']) return false
      row.detail = { ...row.detail, long_video_link: link }
      return true
    },
    now: () => new Date(),
  })
  return { deps, receipts, approve, recordLink }
}

const nowClick = (nonce: string): GoPublicEventData => ({ ...click, nonce, clickedAt: new Date().toISOString() })

describe('approval -> private upload -> documentary linked in Studio -> click, real workflow code over a fake network', () => {
  it('approval uploads privately and names the episode to link; the click before linking publishes nothing', async () => {
    const net = fakeNetwork()
    const { deps, receipts, approve } = realChain(net.fetchImpl)
    const staged = await approve()
    expect(staged).toMatchObject({ status: 'staged', videoId: 'yt1', noPublish: true, detail: { documentary: { key: EPISODE.key, url: EPISODE.url } } })
    expect(net.state).toMatchObject({ uploads: 1, privacy: 'private', uploadedTitle: 'Harbour At Dusk' })
    const r = await runGoPublic(nowClick('55555555-5555-4555-8555-555555555555'), deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([{ id: 'linked_long_video_saved', reason: 'unknown' }])
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 0, privacy: 'private' })
    expect(net.state.unexpected).toEqual([])
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['staging:pending', 'staging:staged', 'public_step:blocked'])
  })

  it('linked and recorded: the click proves all seven gates, goes public once, reads back public', async () => {
    const net = fakeNetwork()
    const { deps, receipts, approve, recordLink } = realChain(net.fetchImpl)
    await approve()
    expect(await recordLink()).toMatchObject({ ok: true })
    const r = await runGoPublic(nowClick('22222222-2222-4222-8222-222222222222'), deps)
    expect(net.state.unexpected).toEqual([])
    expect(r).toMatchObject({ stage: 'public_step', status: 'published', noPublish: false, videoId: 'yt1', authorizedBy: 'pm@example.com' })
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 1, privacy: 'public' })
    const gates = (r.detail as { gates: Array<{ id: string; status: string; evidence?: string }> }).gates
    expect(gates.map((g) => g.status)).toEqual(Array(7).fill('pass'))
    expect(gates.every((g) => g.evidence)).toBe(true)
    expect(gates.find((g) => g.id === 'linked_long_video_saved')?.evidence).toContain('Related video: Harbour After Dark')
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['staging:pending', 'staging:staged', 'public_step:published'])
  })

  it('a second click reuses the same YouTube video (no second upload) and refuses because it is already public', async () => {
    const net = fakeNetwork()
    const { deps, approve, recordLink } = realChain(net.fetchImpl)
    await approve()
    await recordLink()
    await runGoPublic(nowClick('33333333-3333-4333-8333-333333333333'), deps)
    const again = await runGoPublic(nowClick('44444444-4444-4444-8444-444444444444'), deps)
    expect(again).toMatchObject({ status: 'blocked', reason: 'already_public', noPublish: true })
    expect(net.state.uploads).toBe(1)
    expect(net.state.statusWrites).toBe(1)
  })

  it('another episode than the title matches is refused at recording; a second record is refused', async () => {
    const net = fakeNetwork()
    const { approve, recordLink } = realChain(net.fetchImpl, ORDER, [EPISODE, { key: 'lake-slowly', place: 'lake', url: 'https://www.youtube.com/watch?v=lakeDocAAAA', videoId: 'lakeDocAAAA' }])
    await approve()
    expect(await recordLink({ episodeKey: 'lake-slowly' })).toMatchObject({ ok: false, status: 422 })
    expect(await recordLink()).toMatchObject({ ok: true })
    expect(await recordLink()).toMatchObject({ ok: false, status: 409 })
  })

  it('a film whose title names no place with a documentary is not uploaded; the click then publishes nothing', async () => {
    const net = fakeNetwork()
    const { deps, receipts, approve } = realChain(net.fetchImpl, ORDER, [{ ...EPISODE, key: 'lake-slowly', place: 'lake' }])
    const r = await approve()
    expect(r).toMatchObject({ stage: 'staging', status: 'blocked', reason: 'no_matching_documentary', noPublish: true, detail: { preflight: true, documentary: { kind: 'none', reason: 'no_place_in_title' } } })
    const c = await runGoPublic(nowClick('88888888-8888-4888-8888-888888888888'), deps)
    expect(c).toMatchObject({ status: 'blocked', reason: 'not_staged' })
    expect(receiptText({ stage: c.stage, status: c.status, reason: c.reason ?? null, detail: c.detail ?? null })).toContain('对不上纪录片：片名里没有有纪录片的城市')
    expect(net.state).toMatchObject({ uploads: 0, statusWrites: 0 })
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['staging:blocked', 'public_step:blocked'])
  })

  it('a film with a price on screen is stopped before upload: no private copy is left on the channel', async () => {
    const net = fakeNetwork()
    const priced = { ...ORDER, output: { ...ORDER.output, caption: 'HARBOUR AT DUSK · FROM NZ$2,699' } }
    const { receipts, approve } = realChain(net.fetchImpl, priced)
    const r = await approve()
    expect(r).toMatchObject({ stage: 'staging', status: 'blocked', reason: 'gates_not_passed', noPublish: true, detail: { preflight: true } })
    expect((r.detail as { blockingGates: unknown[] }).blockingGates).toEqual([{ id: 'no_price_on_screen', reason: 'fail' }])
    expect(net.state).toMatchObject({ uploads: 0, statusWrites: 0 })
    expect(net.state.unexpected).toEqual([])
    expect(receipts.map((x) => `${x.stage}:${x.status}`)).toEqual(['staging:blocked'])
  })

  it('week-card run: real record check; linked film goes public once, labelled; a second delivery of the same run publishes nothing', async () => {
    const net = fakeNetwork()
    const { deps, receipts, approve, recordLink } = realChain(net.fetchImpl)
    await approve()
    await recordLink()
    const runId = '77777777-7777-4777-8777-777777777777'
    const ran = new Date().toISOString()
    const approvedAt = '2026-12-04T03:00:00.000Z'
    const record = {
      auth: { status: 'consumed', request_id: runId, work_order_id: 'w1', authorized_by: 'pm@example.com', authorized_at: approvedAt, claimed_at: ran },
      scheduled: { status: 'consumed', attempt_id: runId, work_order_id: 'w1', authorized_by: 'pm@example.com', authorized_at: approvedAt, youtube_follows: { week_card_run_id: 'card-run-1' } },
    }
    const real = { ...deps, verifyClick: (e: GoPublicEventData) => verifyRecordedClick(e, async () => [record]) }
    const ev: GoPublicEventData = { ...click, nonce: runId, clickedAt: ran, weekCard: { cardRunId: 'card-run-1', approvedAt } }
    const r = await runGoPublic(ev, real)
    expect(r).toMatchObject({ status: 'published', noPublish: false, authorizedBy: 'pm@example.com', detail: { authorizationBasis: 'week_card' } })
    expect(receiptText({ stage: r.stage, status: r.status, reason: r.reason ?? null, detail: r.detail ?? null })).toBe('到点跟着 Facebook 公开了，YouTube 读回确认是公开')
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 1, privacy: 'public' })
    const again = await runGoPublic(ev, real)
    expect(again).toMatchObject({ status: 'failed', reason: 'go_public_error', noPublish: true })
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 1 })
    const noNod = { ...record, scheduled: { ...record.scheduled, youtube_follows: undefined } }
    const other = await runGoPublic({ ...ev, nonce: '12121212-1212-4212-8212-121212121212' }, { ...deps, verifyClick: (e: GoPublicEventData) => verifyRecordedClick(e, async () => [noNod]) })
    expect(other).toMatchObject({ status: 'blocked', reason: 'click_not_found' })
    expect(net.state.statusWrites).toBe(1)
    expect(receipts.filter((x) => x.stage === 'public_step').map((x) => x.status)).toEqual(['published', 'failed', 'blocked'])
  })

  it('week-card run on a film whose seven checks fail at the hour: blocked, labelled, the reason reads as the hour', async () => {
    const net = fakeNetwork()
    const { deps, approve } = realChain(net.fetchImpl)
    await approve() // staged, but the documentary is never linked -> the long-video gate fails at the hour
    const ev: GoPublicEventData = { ...nowClick('13131313-1313-4313-8313-131313131313'), weekCard: { cardRunId: 'card-run-1', approvedAt: '2026-12-04T03:00:00.000Z' } }
    const r = await runGoPublic(ev, deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true, detail: { authorizationBasis: 'week_card' } })
    expect(receiptText({ stage: r.stage, status: r.status, reason: r.reason ?? null, detail: r.detail ?? null }))
      .toBe('到点再核：七项检查有 1 项没过：「已挂关联长视频」，YouTube 没跟着发；Facebook 照常')
    expect(net.state).toMatchObject({ uploads: 1, statusWrites: 0, privacy: 'private' })
  })

  it('read-back still private after the update -> receipt is not published', async () => {
    const net = fakeNetwork({ stayPrivate: true })
    const { deps, approve, recordLink } = realChain(net.fetchImpl)
    await approve()
    await recordLink()
    const r = await runGoPublic(nowClick('66666666-6666-4666-8666-666666666666'), deps)
    expect(r.status).not.toBe('published')
    expect(r).toMatchObject({ status: 'failed', reason: 'status_unknown' })
  })
})
