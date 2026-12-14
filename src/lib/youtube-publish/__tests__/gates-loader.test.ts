/**
 * The staging check: same builders and facts as the full check, before any copy exists on YouTube. The four fixed
 * gates answer as the full check does, and the documentary match decides whether a private copy is made at all.
 * Left to the full check after upload: the thumbnail, the long-video link (Studio, on the uploaded copy) and the
 * 7-day music rule (it changes with time).
 */
import { describe, expect, it, vi } from 'vitest'
import { PUBLISH_GATE_IDS } from '../gates'
import { loadGateResults, loadStagingChecks, longVideoRecordReady, noLongVideoRecord, productionGateLoaderDeps, STAGING_GATE_IDS, type GateLoaderDeps } from '../gates-loader'
import type { GateOrderRow } from '../gate-facts'
import type { VideoReadback } from '../client'
import type { DocumentaryEpisode } from '../documentary'
import type { LongVideoLink } from '../gate-evidence'

const TITLE = 'Harbour At Dusk'
const VIDEO_URL = 'https://proj.supabase.co/storage/v1/object/public/content-factory/renders/c1/w1.mp4'
const EPISODE: DocumentaryEpisode = { key: 'harbour-after-dark', place: 'harbour', url: 'https://www.youtube.com/watch?v=harbourDocA', videoId: 'harbourDocA' }

function order(over: { caption?: string; shots?: unknown; music?: string } = {}): GateOrderRow {
  return {
    output: {
      video_path: 'renders/c1/w1.mp4',
      caption: over.caption ?? 'HARBOUR AT DUSK · OLD TOWN',
      quality_checklist_auto: [
        { key: 'resolution_aspect_ratio_correct', outcome: 'PASS' },
        { key: 'cover_frame_not_blank_or_placeholder', outcome: 'PASS' },
      ],
      maliang_check: {
        video_url: VIDEO_URL,
        shots: over.shots ?? [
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
    brief: { remotion: { props: { musicFile: over.music ?? 'music/track_a.mp3' } } },
  }
}

const LINKED: LongVideoLink = {
  episodeKey: EPISODE.key,
  url: EPISODE.url,
  linkedBy: 'editor@example.com',
  linkedAt: '2026-12-05T09:00:00.000Z',
  recordedBy: 'editor@example.com',
  recordedAt: '2026-12-05T09:02:00.000Z',
  readback: { method: 'studio_reload', observedText: 'Harbour After Dark', observedAt: '2026-12-05T09:01:00.000Z' },
}

function deps(row: GateOrderRow | null, recentMusicId: string | null = null, linked = false, title = TITLE, episodes: DocumentaryEpisode[] = [EPISODE]) {
  const back: VideoReadback = { videoId: 'yt1', channelId: 'UC_x', title, privacyStatus: 'private', publishAt: null, thumbnailUrl: 'https://i.ytimg.com/vi/yt1/hq.jpg', rawStatus: {} }
  const readBack = vi.fn(async (): Promise<VideoReadback | null> => back)
  const getLongVideo = vi.fn(async (): Promise<LongVideoLink | null> => (linked ? LINKED : null))
  const d: GateLoaderDeps = {
    getOrderRow: async () => row,
    getDomain: async () => 'example.com',
    getRecentMusic: async () => (recentMusicId ? [{ videoId: 'older', musicId: recentMusicId, publishedAt: '2026-12-05T00:00:00.000Z' }] : []),
    getLongVideo,
    getDocumentaries: async () => episodes,
    readBack,
    now: () => new Date('2026-12-06T00:00:00.000Z'),
  }
  return { d, readBack, getLongVideo }
}

const STAGED = { videoId: 'yt1', channelId: 'UC_x', workOrderId: 'w1', thumbnailUrl: null, gates: [] }

describe('loadStagingChecks', () => {
  it('checks the four fixed gates and the documentary match, never reads YouTube or a link record', async () => {
    const { d, readBack, getLongVideo } = deps(order(), null, true)
    const checks = await loadStagingChecks('c1', 'w1', TITLE, d)
    expect(checks.gates.map((g) => g.id)).toEqual([...STAGING_GATE_IDS])
    expect(checks.gates.every((g) => g.status === 'pass' && g.evidence)).toBe(true)
    expect(checks.documentary).toEqual({ kind: 'match', episode: EPISODE })
    expect(PUBLISH_GATE_IDS.filter((id) => !STAGING_GATE_IDS.includes(id)))
      .toEqual(['thumbnail_9x16_verified', 'linked_long_video_saved', 'bgm_not_repeated_in_7_days'])
    expect(readBack).not.toHaveBeenCalled()
    expect(getLongVideo).not.toHaveBeenCalled()
  })

  it('an unreadable work order makes every checked gate unknown (so nothing is uploaded)', async () => {
    const { d } = deps(null)
    expect((await loadStagingChecks('c1', 'w1', TITLE, d)).gates.map((g) => g.status)).toEqual(Array(4).fill('unknown'))
  })

  it('a title naming no place with a documentary is no match', async () => {
    const { d } = deps(order())
    expect((await loadStagingChecks('c1', 'w1', 'Mountains And Pandas', d)).documentary).toEqual({ kind: 'none', reason: 'no_place_in_title', places: ['harbour'] })
  })

  it('a music clash this week does not stop the private upload (it is rechecked when going public)', async () => {
    const { d } = deps(order(), 'music/track_a.mp3')
    const checks = await loadStagingChecks('c1', 'w1', TITLE, d)
    expect(checks.gates.every((g) => g.status === 'pass')).toBe(true)
    const full = await loadGateResults('c1', STAGED, 'tok', d)
    expect(full.find((g) => g.id === 'bgm_not_repeated_in_7_days')?.status).toBe('fail')
  })

  it.each([
    ['all good', order(), null],
    ['price on screen', order({ caption: 'FROM NZ$2,699' }), null],
    ['no shot review', order({ shots: [] }), null],
    ['title words not in the footage', order({ shots: [{ t_start: 0, t_end: 3, shown: 'Mountain lake', text_seen: 'LAKE' }] }), null],
  ] as const)('%s: each staging gate has the same status as in the full check after upload', async (_label, row, recent) => {
    const { d } = deps(row, recent)
    const staging = (id: string) => STAGING_GATE_IDS.some((g) => g === id)
    const pre = (await loadStagingChecks('c1', 'w1', TITLE, d)).gates
    const full = await loadGateResults('c1', STAGED, 'tok', d)
    expect(pre.map((g) => [g.id, g.status])).toEqual(full.filter((g) => staging(g.id)).map((g) => [g.id, g.status]))
  })
})

describe('loadGateResults: the long-video gate', () => {
  it('passes only for the recorded link of the episode the title YouTube holds now matches', async () => {
    const { d } = deps(order(), null, true)
    expect((await loadGateResults('c1', STAGED, 'tok', d)).find((g) => g.id === 'linked_long_video_saved')?.status).toBe('pass')
  })

  it('without a record it stays unknown; a title changed in Studio to match nothing fails', async () => {
    expect((await loadGateResults('c1', STAGED, 'tok', deps(order()).d)).find((g) => g.id === 'linked_long_video_saved')?.status).toBe('unknown')
    const renamed = deps(order(), null, true, 'Mountains At Dusk').d
    expect((await loadGateResults('c1', STAGED, 'tok', renamed)).find((g) => g.id === 'linked_long_video_saved')?.status).toBe('fail')
  })

  it('the production loader reads the real link record', () => {
    expect(longVideoRecordReady()).toBe(true)
    expect(longVideoRecordReady({ ...productionGateLoaderDeps, getLongVideo: noLongVideoRecord })).toBe(false)
  })
})
