/**
 * The pre-upload gate check: same builders and facts as the full check, before any copy exists on YouTube. The five
 * work-order gates answer as the full check does; the long-video link (only possible on an uploaded copy) is always
 * missing, so a click never uploads a film that could not go public. Only the thumbnail is left to the full check.
 */
import { describe, expect, it, vi } from 'vitest'
import { PUBLISH_GATE_IDS } from '../gates'
import { loadGateResults, loadPreUploadGates, PRE_UPLOAD_GATE_IDS, type GateLoaderDeps } from '../gates-loader'
import type { GateOrderRow } from '../gate-facts'
import type { VideoReadback } from '../client'

const TITLE = 'Harbour At Dusk'
const VIDEO_URL = 'https://proj.supabase.co/storage/v1/object/public/content-factory/renders/c1/w1.mp4'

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

const LINKED = { url: 'https://www.youtube.com/watch?v=long1', recordedBy: 'editor@example.com', recordedAt: '2026-12-05T09:00:00.000Z' }

function deps(row: GateOrderRow | null, recentMusicId: string | null = null, linked = false) {
  const back: VideoReadback = { videoId: 'yt1', channelId: 'UC_x', title: TITLE, privacyStatus: 'private', publishAt: null, thumbnailUrl: 'https://i.ytimg.com/vi/yt1/hq.jpg', rawStatus: {} }
  const readBack = vi.fn(async (): Promise<VideoReadback | null> => back)
  const getLongVideo = vi.fn(async () => (linked ? LINKED : null))
  const d: GateLoaderDeps = {
    getOrderRow: async () => row,
    getDomain: async () => 'example.com',
    getRecentMusic: async () => (recentMusicId ? [{ videoId: 'older', musicId: recentMusicId, publishedAt: '2026-12-05T00:00:00.000Z' }] : []),
    getLongVideo,
    readBack,
    now: () => new Date('2026-12-06T00:00:00.000Z'),
  }
  return { d, readBack, getLongVideo }
}

describe('loadPreUploadGates', () => {
  it('checks every gate except the thumbnail, never reads YouTube or the long-video record, and the long video is missing', async () => {
    const { d, readBack, getLongVideo } = deps(order(), null, true)
    const gates = await loadPreUploadGates('c1', 'w1', TITLE, d)
    expect(gates.map((g) => g.id)).toEqual([...PRE_UPLOAD_GATE_IDS])
    expect(gates.filter((g) => g.id !== 'linked_long_video_saved').every((g) => g.status === 'pass' && g.evidence)).toBe(true)
    expect(gates.find((g) => g.id === 'linked_long_video_saved')?.status).toBe('unknown')
    expect(PUBLISH_GATE_IDS.filter((id) => !PRE_UPLOAD_GATE_IDS.includes(id))).toEqual(['thumbnail_9x16_verified'])
    expect(readBack).not.toHaveBeenCalled()
    expect(getLongVideo).not.toHaveBeenCalled()
  })

  it('an unreadable work order makes every checked gate unknown (so nothing is uploaded)', async () => {
    const { d } = deps(null)
    expect((await loadPreUploadGates('c1', 'w1', TITLE, d)).map((g) => g.status)).toEqual(Array(6).fill('unknown'))
  })

  it('a film whose uploaded copy has its long video recorded passes that gate in the full check, never before upload', async () => {
    const { d } = deps(order(), null, true)
    const full = await loadGateResults('c1', { videoId: 'yt1', channelId: 'UC_x', workOrderId: 'w1', thumbnailUrl: null, gates: [] }, 'tok', d)
    expect(full.find((g) => g.id === 'linked_long_video_saved')?.status).toBe('pass')
    const pre = await loadPreUploadGates('c1', 'w1', TITLE, d)
    expect(pre.find((g) => g.id === 'linked_long_video_saved')?.status).toBe('unknown')
  })

  it.each([
    ['all good', order(), null],
    ['price on screen', order({ caption: 'FROM NZ$2,699' }), null],
    ['no shot review', order({ shots: [] }), null],
    ['music used on YouTube this week', order(), 'music/track_a.mp3'],
    ['title words not in the footage', order({ shots: [{ t_start: 0, t_end: 3, shown: 'Mountain lake', text_seen: 'LAKE' }] }), null],
  ] as const)('%s: each work-order gate has the same status as in the full check after upload', async (_label, row, recent) => {
    const { d } = deps(row, recent)
    const workOrderGate = (id: string) => id !== 'linked_long_video_saved' && PRE_UPLOAD_GATE_IDS.some((g) => g === id)
    const pre = await loadPreUploadGates('c1', 'w1', TITLE, d)
    const full = await loadGateResults('c1', { videoId: 'yt1', channelId: 'UC_x', workOrderId: 'w1', thumbnailUrl: null, gates: [] }, 'tok', d)
    expect(pre.filter((g) => workOrderGate(g.id)).map((g) => [g.id, g.status])).toEqual(full.filter((g) => workOrderGate(g.id)).map((g) => [g.id, g.status]))
  })
})
