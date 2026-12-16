import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import { documentaryEpisodesFrom } from '../documentary'
import type { GateOrderRow } from '../gate-facts'
import { loadStagingChecks, type GateLoaderDeps } from '../gates-loader'
import { shortsDescription, shortsTitle, youtubeTitleOverride } from '../shorts-copy'
import { reviewedOrderForUpload } from '../store'
import { parseTitleInput, recordYouTubeTitle, type TitleDeps, type TitleOrderRow } from '../youtube-title'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const WO = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-08T09:00:00.000Z')
const CAPTION = 'The harbour ferry runs right under the old bridge.\n\nNobody planned it that way.\n\nThe plan is in the comments.'
const NEW_TITLE = 'This Ferry Goes Under the Bridge: Harbour Pier'

/** A reviewed uploaded film whose caption's first sentence uses words the footage never shows. */
const BRIEF = {
  engine: 'external_upload',
  copy: { caption: CAPTION },
  weekly_pack: { publish_on: '2026-12-14', scheduled_by: 'pm' },
}
const ORDER_ROW: GateOrderRow = {
  output: {
    video_path: 'renders/wo.mp4',
    caption: '',
    quality_checklist_auto: [{ key: 'cover_frame_not_blank_or_placeholder', outcome: 'PASS', source_ref: null }],
    maliang_check: {
      video_url: 'https://cdn.example.test/storage/v1/object/public/factory/renders/wo.mp4',
      shots: [
        { t_start: 0, t_end: 2, shown: 'A ferry passing under a stone bridge, sign reading Harbour Pier', text_seen: 'This ferry goes / UNDER the bridge / HARBOUR' },
        { t_start: 2, t_end: 5, shown: 'Passengers on deck', text_seen: 'Would you ride it?' },
      ],
      audio: { transcript: '', music_present: true },
    },
  },
  review_ref: {
    checklist_human: [
      { key: 'viral_recipe_hook_matched', outcome: 'PASS', source_ref: null },
      { key: 'factual_claims_have_source', outcome: 'PASS', source_ref: 'https://www.example-client.test/tours/harbour' },
      { key: 'factual_claims_source_verified', outcome: 'PASS', source_ref: 'https://www.example-client.test/tours/harbour' },
    ],
  },
  brief: BRIEF,
}
const EPISODES = documentaryEpisodesFrom({ 'harbour-after-dark': { youtube: 'https://youtu.be/AAAAAAAAAAA' } })

function gateLoaderDeps(): GateLoaderDeps {
  return {
    getOrderRow: async () => ORDER_ROW,
    getDomain: async () => 'example-client.test',
    getRecentMusic: async () => [],
    getLongVideo: async () => null,
    getDocumentaries: async () => EPISODES,
    readBack: async () => null,
    now: () => NOW,
  }
}

function deps(over: Partial<TitleDeps> = {}, row: Partial<TitleOrderRow> = {}) {
  const writes: Array<{ brief: Record<string, unknown>; expected: string; nowIso: string }> = []
  const d: TitleDeps = {
    readOrder: async () => ({ id: WO, status: 'published', brief: BRIEF, updated_at: '2026-12-01T14:08:32.66609+00:00', master_brief_id: null, ...row }),
    receiptFacts: async () => [{ workOrderId: WO, stage: 'staging', status: 'blocked', videoId: null, createdAt: '2026-12-07T17:50:14Z' }],
    stagingBlocked: async () => false,
    redlineHit: async () => null,
    // The real pre-upload checks, on fixed facts.
    stagingChecks: (clientId, workOrderId, title) => loadStagingChecks(clientId, workOrderId, title, gateLoaderDeps()),
    writeBrief: async (_c, _w, brief, expected, nowIso) => { writes.push({ brief, expected, nowIso }); return true },
    now: () => NOW,
    ...over,
  }
  return { d, writes }
}

const input = (over: Record<string, unknown> = {}) => {
  const p = parseTitleInput({ workOrderId: WO, title: NEW_TITLE, note: 'PM said 改 + 做; set by window 164', ...over })
  if (!p.ok) throw new Error(p.error)
  return p.input
}

describe('shortsTitle with a film\'s own YouTube title', () => {
  it('the own title wins over the caption and the hook lines; the Facebook caption and description stay as they are', () => {
    const brief = { ...BRIEF, remotion: { props: { hook: { lines: ['HOOK LINE'] } } }, youtube_title: { text: NEW_TITLE } }
    expect(shortsTitle(brief)).toBe(NEW_TITLE)
    expect(shortsDescription(brief)).toBe(shortsDescription(BRIEF))
    expect(brief.copy.caption).toBe(CAPTION)
  })

  it('without one (or with a malformed one) the title is built exactly as before', () => {
    expect(shortsTitle(BRIEF)).toBe('The harbour ferry runs right under the old bridge.')
    const badTexts = ['', '   ', 'two\nlines', 'line\u2028sep', 'a <b> title', 'x'.repeat(101), 'Harbour from NZ$4,999', 'Harbour 2999元', 'Harbour from 2,999pp', 'see www.example.test']
    for (const bad of [...badTexts.map((text) => ({ text })), { text: 42 }, 'just a string', null]) {
      expect(youtubeTitleOverride({ ...BRIEF, youtube_title: bad })).toBeNull()
      expect(shortsTitle({ ...BRIEF, youtube_title: bad })).toBe('The harbour ferry runs right under the old bridge.')
    }
  })

  it('the upload and the pre-upload checks both get the own title', () => {
    const wo = reviewedOrderForUpload(
      { id: WO, status: 'published', output: { video_path: 'renders/wo.mp4' }, brief: { ...BRIEF, youtube_title: { text: NEW_TITLE } } },
      'https://cdn.example.test',
    )
    expect(wo?.title).toBe(NEW_TITLE)
    expect(wo?.description).toBe(shortsDescription(BRIEF))
  })
})

describe('parseTitleInput', () => {
  it('needs a work order id, a one-line title and a note', () => {
    expect(parseTitleInput({ workOrderId: 'nope', title: NEW_TITLE, note: 'n' }).ok).toBe(false)
    expect(parseTitleInput({ workOrderId: WO, title: '', note: 'n' }).ok).toBe(false)
    expect(parseTitleInput({ workOrderId: WO, title: 'a\nb', note: 'n' }).ok).toBe(false)
    expect(parseTitleInput({ workOrderId: WO, title: 'x'.repeat(101), note: 'n' }).ok).toBe(false)
    expect(parseTitleInput({ workOrderId: WO, title: NEW_TITLE }).ok).toBe(false)
    expect(parseTitleInput({ workOrderId: WO, title: NEW_TITLE, note: 'n', dryRun: 'yes' }).ok).toBe(false)
  })

  it('refuses a price, a link or characters YouTube rejects', () => {
    expect(parseTitleInput({ workOrderId: WO, title: 'Harbour Pier from NZ$4,999', note: 'n' })).toEqual({ ok: false, error: 'the title must not contain a price or a link' })
    for (const title of ['Harbour Pier, 2999 dollars', 'Harbour Pier 2999元', 'Harbour Pier from 2,999pp', 'See https://example.test', 'Harbour <Pier>']) {
      expect(parseTitleInput({ workOrderId: WO, title, note: 'n' }).ok).toBe(false)
    }
  })

  it('trims and defaults to a real save', () => {
    const p = parseTitleInput({ workOrderId: WO, title: `  ${NEW_TITLE}  `, note: ' why ' })
    expect(p).toEqual({ ok: true, input: { workOrderId: WO, title: NEW_TITLE, note: 'why', dryRun: false } })
  })
})

describe('recordYouTubeTitle', () => {
  it('a title whose words the footage shows passes the real checks and is stored with its record; other brief fields stay', async () => {
    const { d, writes } = deps()
    const r = await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)
    expect(r.ok && r.saved).toBe(true)
    expect(writes).toHaveLength(1)
    expect(writes[0].expected).toBe('2026-12-01T14:08:32.66609+00:00')
    expect(writes[0].brief).toMatchObject({ ...BRIEF })
    expect(writes[0].brief['youtube_title']).toEqual({
      text: NEW_TITLE,
      set_by: 'staff@example.test',
      set_at: NOW.toISOString(),
      note: 'PM said 改 + 做; set by window 164',
      replaced: 'The harbour ferry runs right under the old bridge.',
      history: [],
    })
    if (r.ok) {
      expect(r.checks.gates.find((g) => g.id === 'title_matches_footage')?.status).toBe('pass')
      expect(r.checks.documentary.kind).toBe('match')
    }
  })

  it('the old caption title fails the same check, so nothing is saved (the check is not relaxed)', async () => {
    const { d, writes } = deps()
    const r = await recordYouTubeTitle(CLIENT, input({ title: 'The harbour ferry runs right under the old bridge.' }), 'staff@example.test', d)
    expect(r).toMatchObject({ ok: false, status: 422 })
    if (!r.ok) expect(r.error).toContain('title_matches_footage')
    expect(writes).toHaveLength(0)
  })

  it('a title that matches no documentary episode is not saved', async () => {
    const { d, writes } = deps()
    const r = await recordYouTubeTitle(CLIENT, input({ title: 'This Ferry Goes Under the Bridge' }), 'staff@example.test', d)
    expect(r).toMatchObject({ ok: false, status: 422 })
    if (!r.ok) expect(r.error).toContain('no documentary episode')
    expect(writes).toHaveLength(0)
  })

  it('a dry run reports the checks and saves nothing', async () => {
    const { d, writes } = deps()
    const r = await recordYouTubeTitle(CLIENT, input({ dryRun: true }), 'staff@example.test', d)
    expect(r).toMatchObject({ ok: true, saved: false, title: NEW_TITLE, replaced: 'The harbour ferry runs right under the old bridge.' })
    expect(writes).toHaveLength(0)
  })

  it('refuses whenever the staging job would refuse another upload, or the film is already public', async () => {
    const blocked = deps({ stagingBlocked: async () => true })
    expect(await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', blocked.d)).toMatchObject({ ok: false, status: 409 })
    expect(blocked.writes).toHaveLength(0)
    const published = deps({ receiptFacts: async () => [{ workOrderId: WO, stage: 'public_step', status: 'published', videoId: 'yt_public01', createdAt: '2026-12-07T00:00:00Z' }] })
    expect(await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', published.d)).toMatchObject({ ok: false, status: 409 })
    expect(published.writes).toHaveLength(0)
  })

  it('an upload that starts during the checks still stops the write', async () => {
    let calls = 0
    const { d, writes } = deps({ stagingBlocked: async () => ++calls > 1 })
    expect(await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)).toMatchObject({ ok: false, status: 409 })
    expect(writes).toHaveLength(0)
  })

  it('a title hitting the client red line (or a failed red-line lookup) is not saved', async () => {
    const seen: Array<string | null> = []
    const { d, writes } = deps({ redlineHit: async (_c, mb, text) => { seen.push(mb, text); return 'hit: under the bridge' } }, { master_brief_id: 'mb-1' })
    const r = await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(seen).toEqual(['mb-1', NEW_TITLE])
    expect(writes).toHaveLength(0)
  })

  it('a caller skipping the input parser still cannot store a priced title', async () => {
    const { d, writes } = deps()
    const r = await recordYouTubeTitle(CLIENT, { workOrderId: WO, title: 'Harbour Pier from NZ$4,999', note: 'n', dryRun: false }, 'x', d)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(writes).toHaveLength(0)
  })

  it('never writes an updated_at at or before the previous one', async () => {
    const { d, writes } = deps({ now: () => new Date('2026-12-01T00:00:00.000Z') })
    await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)
    expect(Date.parse(writes[0].nowIso)).toBeGreaterThan(Date.parse('2026-12-01T14:08:32.66609+00:00'))
  })

  it('refuses unknown, unreviewed and material-only work orders', async () => {
    expect(await recordYouTubeTitle(CLIENT, input(), 'x', deps({ readOrder: async () => null }).d)).toMatchObject({ ok: false, status: 404 })
    expect(await recordYouTubeTitle(CLIENT, input(), 'x', deps({}, { status: 'in_review' }).d)).toMatchObject({ ok: false, status: 409 })
    const assetOnly = { ...BRIEF, remotion: { deliverable: 'asset_only' } }
    expect(await recordYouTubeTitle(CLIENT, input(), 'x', deps({}, { brief: assetOnly }).d)).toMatchObject({ ok: false, status: 409 })
  })

  it('a second title keeps the earlier record in its history', async () => {
    const earlier = { text: 'Harbour Pier: This Ferry Goes Under', set_by: 'a@example.test', set_at: '2026-12-07T00:00:00.000Z', note: 'first', replaced: null, history: [] }
    const { d, writes } = deps({}, { brief: { ...BRIEF, youtube_title: earlier } })
    const r = await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)
    expect(r).toMatchObject({ ok: true, saved: true, replaced: earlier.text })
    const { history: _h, ...earlierOwn } = earlier
    expect((writes[0].brief['youtube_title'] as { history: unknown[] }).history).toEqual([earlierOwn])
  })

  it('a work order changed while saving is a conflict, not a silent overwrite', async () => {
    const { d } = deps({ writeBrief: async () => false })
    expect(await recordYouTubeTitle(CLIENT, input(), 'staff@example.test', d)).toMatchObject({ ok: false, status: 409 })
  })
})
