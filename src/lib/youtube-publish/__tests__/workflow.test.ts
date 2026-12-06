import { describe, expect, it, vi } from 'vitest'
import { PUBLISH_GATE_IDS, type GateResult } from '../gates'
import { runPublicStep, runStaging, type PublicStepDeps, type StagingDeps } from '../workflow'
import type { ReceiptRow, StagedVideo } from '../store'
import type { StagingChecks } from '../gates-loader'
import type { GateWithNote } from '../gate-evidence'

const CHANNEL = 'UCmJJDRx88y0IuZXJJQuGNFw'
const json = (body: unknown, init?: ResponseInit) => new Response(JSON.stringify(body), { status: 200, ...init })
const channelsOk = () => json({ items: [{ id: CHANNEL, snippet: { title: 'CTS' } }] })
const videoBack = (privacy: string, channelId = CHANNEL) =>
  json({ items: [{ id: 'v1', snippet: { channelId, title: 'T', thumbnails: { high: { url: 'https://t/x.jpg' } } }, status: { privacyStatus: privacy } }] })

const EPISODE = { key: 'harbour-after-dark', place: 'harbour', url: 'https://www.youtube.com/watch?v=harbourDocA', videoId: 'harbourDocA' }
const fixedGates = (change: Partial<GateWithNote> = {}): GateWithNote[] => (['title_matches_footage', 'best_frame_in_first_second', 'no_price_on_screen', 'facts_have_website_evidence'] as const)
  .map((id) => ({ id, videoId: '', status: 'pass' as const, evidence: 'doc:x', ...(id === 'no_price_on_screen' ? change : {}) }))
const checksPass = async (): Promise<StagingChecks> => ({ gates: fixedGates(), documentary: { kind: 'match', episode: EPISODE } })

function stagingDeps(over: Partial<StagingDeps> = {}) {
  const saved: ReceiptRow[] = []
  const deps: StagingDeps = {
    getChannelId: async () => CHANNEL,
    getWorkOrder: async () => ({ id: 'w1', videoUrl: 'https://cdn/x.mp4', title: 'T', description: 'D' }),
    getContentPost: async () => ({ id: 'p1', videoUrl: 'https://cdn/x.mp4', title: 'T', description: 'D' }),
    alreadyStaged: async () => false,
    stagingChecks: checksPass,
    getToken: async () => 'tok',
    fetchVideo: async () => new Blob(['x'], { type: 'video/mp4' }),
    saveReceipt: async (r) => void saved.push(r),
    ...over,
  }
  return { deps, saved }
}
const ev = { requestId: 'r1', clientId: 'c1', workOrderId: 'w1' }

describe('runStaging', () => {
  it.each([
    ['no channel configured', { getChannelId: async () => null }, 'channel_not_configured'],
    ['work order not approved / not factory', { getWorkOrder: async () => null }, 'work_order_not_approved'],
    ['already staged', { alreadyStaged: async () => true }, 'already_staged'],
  ])('blocks: %s, with a receipt and no network', async (_n, over, reason) => {
    const f = vi.fn()
    const { deps, saved } = stagingDeps({ ...over, fetchImpl: f })
    const r = await runStaging(ev, deps)
    expect(r).toMatchObject({ status: 'blocked', reason, noPublish: true })
    expect(saved).toHaveLength(1)
    expect(f).not.toHaveBeenCalled()
  })

  it.each([
    ['a fixed gate fails', { gates: fixedGates({ status: 'fail', evidence: undefined }), documentary: { kind: 'match', episode: EPISODE } }, 'gates_not_passed'],
    ['a fixed gate passes without evidence', { gates: fixedGates({ evidence: ' ' }), documentary: { kind: 'match', episode: EPISODE } }, 'gates_not_passed'],
    ['no documentary episode matches the title', { gates: fixedGates(), documentary: { kind: 'none', reason: 'no_place_in_title', places: ['harbour'] } }, 'no_matching_documentary'],
  ] as const)('blocks before credentials, download or upload when %s', async (_n, checks, reason) => {
    const f = vi.fn()
    const getToken = vi.fn(async () => 'tok')
    const fetchVideo = vi.fn(async () => new Blob(['x']))
    const { deps, saved } = stagingDeps({ stagingChecks: async () => checks as StagingChecks, getToken, fetchVideo, fetchImpl: f })
    const r = await runStaging(ev, deps)
    expect(r).toMatchObject({ stage: 'staging', status: 'blocked', reason, noPublish: true, detail: { preflight: true, title: 'T', documentary: checks.documentary } })
    expect(saved).toHaveLength(1)
    for (const fn of [f, getToken, fetchVideo]) expect(fn).not.toHaveBeenCalled()
  })

  it('checks the film with the title it would upload, and only for work-order films', async () => {
    const stagingChecks = vi.fn(checksPass)
    const { deps } = stagingDeps({ stagingChecks, getToken: async () => { throw new Error('stop here') } })
    await runStaging(ev, deps)
    expect(stagingChecks).toHaveBeenCalledWith('c1', 'w1', 'T')
    stagingChecks.mockClear()
    await runStaging({ requestId: 'r2', clientId: 'c1', contentPostId: 'p1' }, deps)
    expect(stagingChecks).not.toHaveBeenCalled()
  })

  it('a throw while loading config still leaves a failed receipt', async () => {
    const { deps, saved } = stagingDeps({ getWorkOrder: async () => { throw new Error('db down') } })
    expect(await runStaging(ev, deps)).toMatchObject({ status: 'failed', reason: 'preflight_error', noPublish: true })
    expect(saved).toHaveLength(1)
  })

  it('blocks on channel mismatch and never uploads', async () => {
    const f = vi.fn().mockResolvedValueOnce(json({ items: [{ id: 'UCother', snippet: {} }] }))
    const { deps, saved } = stagingDeps({ fetchImpl: f })
    const r = await runStaging(ev, deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'channel_mismatch' })
    expect(f).toHaveBeenCalledTimes(1)
    expect(saved[0]?.videoId).toBeUndefined()
  })

  it('uploads private, reads back, records staged', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(channelsOk())
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { location: 'https://up/1' } }))
      .mockResolvedValueOnce(json({ id: 'v1' }))
      .mockResolvedValueOnce(videoBack('private'))
    const { deps, saved } = stagingDeps({ fetchImpl: f })
    const r = await runStaging(ev, deps)
    expect(r).toMatchObject({ status: 'staged', videoId: 'v1', noPublish: true })
    const initBody = JSON.parse(f.mock.calls[1][1].body as string) as { status: { privacyStatus: string } }
    expect(initBody.status.privacyStatus).toBe('private')
    expect(saved.map((x) => x.status)).toEqual(['pending', 'staged'])
    expect(saved[0].requestId).not.toBe(saved[1].requestId)
  })

  it('stages an approved organic content post and records its source id', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(channelsOk())
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { location: 'https://up/1' } }))
      .mockResolvedValueOnce(json({ id: 'v1' }))
      .mockResolvedValueOnce(videoBack('private'))
    const { deps, saved } = stagingDeps({
      getContentPost: async () => ({ id: 'p1', videoUrl: 'https://cdn/x.mp4', title: 'T', description: 'D' }),
      alreadyStaged: async (_clientId, source) => {
        expect(source).toEqual({ contentPostId: 'p1' })
        return false
      },
      fetchImpl: f,
    })
    const r = await runStaging({ requestId: 'r2', clientId: 'c1', contentPostId: 'p1' }, deps)
    expect(r).toMatchObject({ status: 'staged', contentPostId: 'p1', videoId: 'v1', noPublish: true })
    expect(saved.map((x) => x.status)).toEqual(['pending', 'staged'])
    expect(saved.every((x) => x.contentPostId === 'p1')).toBe(true)
  })

  it('rejects an event with both source ids before upload', async () => {
    const f = vi.fn()
    const { deps } = stagingDeps({ fetchImpl: f })
    expect(await runStaging({ requestId: 'r3', clientId: 'c1', workOrderId: 'w1', contentPostId: 'p1' }, deps))
      .toMatchObject({ status: 'blocked', reason: 'invalid_source' })
    expect(f).not.toHaveBeenCalled()
  })

  it('records failed (not staged) when read-back is not private', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(channelsOk())
      .mockResolvedValueOnce(new Response('', { status: 200, headers: { location: 'https://up/1' } }))
      .mockResolvedValueOnce(json({ id: 'v1' }))
      .mockResolvedValueOnce(videoBack('public'))
    const { deps } = stagingDeps({ fetchImpl: f })
    expect(await runStaging(ev, deps)).toMatchObject({ status: 'failed', reason: 'readback_mismatch' })
  })

  it('a failure before the upload leaves no pending row, so a retry stays possible', async () => {
    const { deps, saved } = stagingDeps({ fetchVideo: async () => { throw new Error('download timeout') }, fetchImpl: vi.fn().mockResolvedValueOnce(channelsOk()) })
    expect(await runStaging(ev, deps)).toMatchObject({ status: 'failed', reason: 'staging_error' })
    expect(saved.map((x) => x.status)).toEqual(['failed'])
  })

  it('turns an upload error into a failed receipt instead of throwing', async () => {
    const f = vi.fn().mockResolvedValueOnce(channelsOk()).mockResolvedValueOnce(new Response('quota', { status: 403 }))
    const { deps, saved } = stagingDeps({ fetchImpl: f })
    expect(await runStaging(ev, deps)).toMatchObject({ status: 'failed', reason: 'staging_error', noPublish: true })
    expect(saved.map((x) => x.status)).toEqual(['pending', 'failed'])
  })
})

const grantedAt = new Date().toISOString()
const allPass: GateResult[] = PUBLISH_GATE_IDS.map((id) => ({ id, videoId: 'v1', status: 'pass', evidence: 'doc:x' }))

const staged = (over: Partial<StagedVideo> = {}): StagedVideo =>
  ({ videoId: 'v1', channelId: CHANNEL, workOrderId: 'w1', thumbnailUrl: null, gates: [], ...over })

function publicDeps(over: Partial<PublicStepDeps> = {}) {
  const saved: ReceiptRow[] = []
  const deps: PublicStepDeps = {
    consume: async (_n: string, _c: string) => ({ clientId: 'c1', channelId: CHANNEL, videoId: 'v1', grantedBy: 'ray', grantedAt }),
    getStaged: async () => staged(),
    getChannelId: async () => CHANNEL,
    getToken: async () => 'tok',
    buildGates: async () => allPass,
    saveReceipt: async (r) => void saved.push(r),
    ...over,
  }
  return { deps, saved }
}

describe('runPublicStep', () => {
  it('an unknown or already-consumed nonce blocks with no network', async () => {
    const f = vi.fn()
    const { deps, saved } = publicDeps({ consume: async (_n: string, _c: string) => null, fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)).toMatchObject({ status: 'blocked', reason: 'authorization_invalid' })
    expect(saved).toHaveLength(1)
    expect(f).not.toHaveBeenCalled()
  })

  it('a grant for another client is refused', async () => {
    const f = vi.fn()
    const { deps } = publicDeps({ fetchImpl: f })
    expect(await runPublicStep({ clientId: 'other', nonce: 'n' }, deps)).toMatchObject({ reason: 'authorization_invalid' })
    expect(f).not.toHaveBeenCalled()
  })

  it('a video without a staging receipt is refused', async () => {
    const { deps } = publicDeps({ getStaged: async () => null, fetchImpl: vi.fn() })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)).toMatchObject({ reason: 'video_not_staged' })
  })

  it('a grant is void if the client channel was reconfigured after it was issued', async () => {
    const f = vi.fn()
    const { deps } = publicDeps({ getChannelId: async () => 'UCsomethingElseElseElse12', fetchImpl: f })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)).toMatchObject({ reason: 'channel_config_changed', noPublish: true })
    expect(f).not.toHaveBeenCalled()
  })

  it('a transient failure after the grant is consumed still leaves a failed receipt', async () => {
    const { deps, saved } = publicDeps({ getStaged: async () => { throw new Error('db down') }, fetchImpl: vi.fn() })
    expect(await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)).toMatchObject({ status: 'failed', reason: 'public_step_error', noPublish: true })
    expect(saved).toHaveLength(1)
  })

  it('missing gate evidence blocks (no gate results at all)', async () => {
    const { deps } = publicDeps({ buildGates: async () => [], fetchImpl: vi.fn() })
    const r = await runPublicStep({ clientId: 'c1', nonce: 'n' }, deps)
    expect(r).toMatchObject({ status: 'blocked', reason: 'gates_not_passed', noPublish: true })
  })

  it('even with every gate passing it only dry-runs: no write call is ever made', async () => {
    const f = vi.fn().mockResolvedValueOnce(channelsOk()).mockResolvedValueOnce(videoBack('private'))
    const { deps, saved } = publicDeps({ fetchImpl: f })
    const r = await runPublicStep({ clientId: 'c1', nonce: 'n-1' }, deps)
    expect(r).toMatchObject({ status: 'dry_run_ok', noPublish: true, authorizationNonce: 'n-1', authorizedBy: 'ray' })
    expect(f.mock.calls.every((c) => (c[1]?.method ?? 'GET') === 'GET')).toBe(true)
    expect(saved).toHaveLength(1)
  })
})
