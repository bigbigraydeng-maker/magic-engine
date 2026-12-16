import { beforeEach, describe, expect, it, vi } from 'vitest'

/** Records every query-builder call; awaiting the chain gives `db.result`. */
const db = vi.hoisted(() => {
  const state = { calls: [] as Array<[string, unknown[]]>, result: { data: null as unknown, error: null as unknown } }
  const chain: Record<string, unknown> = {}
  for (const name of ['from', 'select', 'update', 'eq', 'is', 'order', 'limit', 'maybeSingle']) {
    chain[name] = (...args: unknown[]) => {
      state.calls.push([name, args])
      return chain
    }
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(state.result)
  return { state, chain }
})
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { from: (...a: unknown[]) => (db.chain.from as (...x: unknown[]) => unknown)(...a) } }))

import { documentaryEpisodesFrom } from '../documentary'
import {
  getDocumentaryEpisodes,
  linkTasks,
  listStagedForLink,
  longVideoLinkFrom,
  parseLinkInput,
  recordLongVideoLink,
  saveLongVideoLink,
  type LinkInput,
  type RecordLinkDeps,
  type StagedForLink,
} from '../long-video-link'

const CLIENT = '00000000-0000-4000-8000-000000000001'
const WO = '11111111-1111-4111-8111-111111111111'
const VIDEO = 'yt_private1'
const EP_ID = 'AAAAAAAAAAA'
const EPISODES = documentaryEpisodesFrom({
  'harbour-after-dark': { youtube: `https://youtu.be/${EP_ID}` },
  'valley-mist': { youtube: 'https://youtu.be/BBBBBBBBBBB' },
})
const NOW = new Date('2026-12-06T10:00:00.000Z')
const STAGED_AT = '2026-12-06T08:00:00.000Z'

const INPUT: LinkInput = {
  videoId: VIDEO,
  episodeKey: 'harbour-after-dark',
  linkedBy: 'window-164 in PM Chrome',
  linkedAt: '2026-12-06T09:00:00.000Z',
  readback: { method: 'studio_reload', observedText: 'Related video: Harbour After Dark', observedAt: '2026-12-06T09:01:00.000Z' },
}

function staged(over: Partial<StagedForLink> = {}): StagedForLink {
  return { requestId: 'req-1', videoId: VIDEO, workOrderId: WO, title: 'Harbour lights at night', stagedAt: STAGED_AT, detail: { title: 'Harbour lights at night' }, link: null, ...over }
}

function deps(over: Partial<RecordLinkDeps> = {}): RecordLinkDeps & { saved: unknown[] } {
  const saved: unknown[] = []
  return {
    saved,
    readStaged: async () => staged(),
    getDocumentaries: async () => EPISODES,
    save: async (_c, _s, link) => {
      saved.push(link)
      return true
    },
    now: () => NOW,
    ...over,
  }
}

beforeEach(() => {
  db.state.calls.length = 0
  db.state.result = { data: null, error: null }
})

describe('parseLinkInput', () => {
  it('accepts a complete account of the Studio step, trimmed', () => {
    const r = parseLinkInput({ ...INPUT, linkedBy: '  window-164 in PM Chrome  ' }, NOW)
    expect(r).toEqual({ ok: true, input: INPUT })
  })

  it('keeps an https screenshot link', () => {
    const r = parseLinkInput({ ...INPUT, screenshotUrl: 'https://files.example/shot.png' }, NOW)
    expect(r.ok && r.input.screenshotUrl).toBe('https://files.example/shot.png')
  })

  it.each([
    ['no body', null],
    ['bad video id', { ...INPUT, videoId: 'short' }],
    ['no episode', { ...INPUT, episodeKey: ' ' }],
    ['no linker', { ...INPUT, linkedBy: '' }],
    ['linker too long', { ...INPUT, linkedBy: 'x'.repeat(201) }],
    ['time not ISO', { ...INPUT, linkedAt: 'yesterday' }],
    ['unknown read-back method', { ...INPUT, readback: { ...INPUT.readback, method: 'guess' } }],
    ['no read-back text', { ...INPUT, readback: { ...INPUT.readback, observedText: '' } }],
    ['read-back text too long', { ...INPUT, readback: { ...INPUT.readback, observedText: 'x'.repeat(501) } }],
    ['no read-back', { ...INPUT, readback: undefined }],
  ])('%s -> refused', (_name, body) => {
    expect(parseLinkInput(body, NOW).ok).toBe(false)
  })

  it('a time in the future (beyond a small clock skew) is refused', () => {
    const later = new Date(NOW.getTime() + 5 * 60 * 1000).toISOString()
    expect(parseLinkInput({ ...INPUT, readback: { ...INPUT.readback, observedAt: later } }, NOW)).toEqual({ ok: false, error: 'linkedAt / observedAt is in the future' })
    const skew = new Date(NOW.getTime() + 60 * 1000).toISOString()
    expect(parseLinkInput({ ...INPUT, readback: { ...INPUT.readback, observedAt: skew } }, NOW).ok).toBe(true)
  })

  it('a read-back taken before the link was saved is refused', () => {
    const r = parseLinkInput({ ...INPUT, readback: { ...INPUT.readback, observedAt: '2026-12-06T08:59:00.000Z' } }, NOW)
    expect(r).toEqual({ ok: false, error: 'the read-back must come after the link was saved' })
  })

  it.each(['http://files.example/shot.png', '', 42])('screenshot %s -> refused', (screenshotUrl) => {
    expect(parseLinkInput({ ...INPUT, screenshotUrl }, NOW).ok).toBe(false)
  })
})

describe('longVideoLinkFrom', () => {
  const stored = { ...INPUT, url: `https://www.youtube.com/watch?v=${EP_ID}`, recordedBy: 'staff@example.test', recordedAt: NOW.toISOString() }

  it('reads a complete record', () => {
    expect(longVideoLinkFrom(stored)).toEqual({
      episodeKey: 'harbour-after-dark', url: stored.url, linkedBy: INPUT.linkedBy, linkedAt: INPUT.linkedAt,
      recordedBy: 'staff@example.test', recordedAt: NOW.toISOString(), readback: INPUT.readback,
    })
  })

  it.each([
    ['nothing', null],
    ['no read-back', { ...stored, readback: null }],
    ['no recorder', { ...stored, recordedBy: '' }],
    ['bad method', { ...stored, readback: { ...stored.readback, method: 'guess' } }],
    ['bad time', { ...stored, linkedAt: 'soon' }],
  ])('%s -> not linked', (_name, value) => {
    expect(longVideoLinkFrom(value)).toBeNull()
  })
})

describe('recordLongVideoLink', () => {
  it('records who, when, which episode and the read-back, with the session admin as recorder', async () => {
    const d = deps()
    const r = await recordLongVideoLink(CLIENT, INPUT, 'staff@example.test', d)
    expect(r).toEqual({
      ok: true,
      link: {
        episodeKey: 'harbour-after-dark', url: `https://www.youtube.com/watch?v=${EP_ID}`, linkedBy: INPUT.linkedBy, linkedAt: INPUT.linkedAt,
        recordedBy: 'staff@example.test', recordedAt: NOW.toISOString(), readback: INPUT.readback,
      },
    })
    expect(d.saved).toHaveLength(1)
  })

  it('no private upload of this video for this client -> 404, nothing saved', async () => {
    const d = deps({ readStaged: async () => null })
    expect(await recordLongVideoLink(CLIENT, INPUT, 'a', d)).toMatchObject({ ok: false, status: 404 })
    expect(d.saved).toHaveLength(0)
  })

  it('a link already recorded -> 409, the first record stays', async () => {
    const first = longVideoLinkFrom({ ...INPUT, url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', recordedBy: 'a', recordedAt: STAGED_AT })
    const d = deps({ readStaged: async () => staged({ link: first }) })
    expect(await recordLongVideoLink(CLIENT, INPUT, 'b', d)).toMatchObject({ ok: false, status: 409 })
    expect(d.saved).toHaveLength(0)
  })

  it('someone else saved first (conditional write found a record) -> 409', async () => {
    const d = deps({ save: async () => false })
    expect(await recordLongVideoLink(CLIENT, INPUT, 'b', d)).toMatchObject({ ok: false, status: 409 })
  })

  it('a different episode than the title matches -> 422 naming the right one', async () => {
    const d = deps()
    const r = await recordLongVideoLink(CLIENT, { ...INPUT, episodeKey: 'valley-mist' }, 'a', d)
    expect(r).toMatchObject({ ok: false, status: 422 })
    expect(!r.ok && r.error).toContain('harbour-after-dark')
    expect(d.saved).toHaveLength(0)
  })

  it.each([
    ['the title names no episode place', staged({ title: 'Street food tour' })],
    ['the upload has no title', staged({ title: null })],
  ])('%s -> 422, nothing saved', async (_name, s) => {
    const d = deps({ readStaged: async () => s })
    expect(await recordLongVideoLink(CLIENT, INPUT, 'a', d)).toMatchObject({ ok: false, status: 422 })
    expect(d.saved).toHaveLength(0)
  })

  it('no documentaries configured -> 422', async () => {
    const d = deps({ getDocumentaries: async () => [] })
    expect(await recordLongVideoLink(CLIENT, INPUT, 'a', d)).toMatchObject({ ok: false, status: 422 })
  })

  it('a link time before the private upload -> 422', async () => {
    const d = deps()
    const r = await recordLongVideoLink(CLIENT, { ...INPUT, linkedAt: '2026-12-06T07:00:00.000Z' }, 'a', d)
    expect(r).toEqual({ ok: false, status: 422, error: 'linkedAt is before the private upload' })
  })
})

describe('linkTasks', () => {
  const linked = longVideoLinkFrom({ ...INPUT, url: `https://www.youtube.com/watch?v=${EP_ID}`, recordedBy: 'a', recordedAt: STAGED_AT })

  it('a private upload waiting for its episode is a manual task: what / how / Studio link, listed first', () => {
    const tasks = linkTasks([
      staged({ requestId: 'r-linked', videoId: 'yt_linked01', link: linked }),
      staged({ requestId: 'r-none', videoId: 'yt_nomatch1', title: 'Street food tour' }),
      staged(),
    ], EPISODES)
    expect(tasks.map((t) => t.state)).toEqual(['needs_link', 'no_match', 'linked'])
    const [needs] = tasks
    expect(needs.href).toBe(`https://studio.youtube.com/video/${VIDEO}/edit`)
    expect(needs.episode).toEqual({ key: 'harbour-after-dark', place: 'harbour', url: `https://www.youtube.com/watch?v=${EP_ID}` })
    expect(needs.what).toContain('「Harbour lights at night」')
    expect(needs.what).toContain('harbour-after-dark')
    expect(needs.how).toContain(`https://www.youtube.com/watch?v=${EP_ID}`)
    expect(needs.how).toContain('不点公开')
    expect(tasks[2]).toMatchObject({ state: 'linked', what: null, how: null, linkedBy: INPUT.linkedBy, linkedAt: INPUT.linkedAt })
  })
})

describe('database access', () => {
  it('saveLongVideoLink writes only while the upload has no link yet (first write wins)', async () => {
    db.state.result = { data: [{ request_id: 'req-1' }], error: null }
    const link = longVideoLinkFrom({ ...INPUT, url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', recordedBy: 'a', recordedAt: STAGED_AT })!
    expect(await saveLongVideoLink(CLIENT, staged(), link)).toBe(true)
    expect(db.state.calls).toContainEqual(['from', ['youtube_publish_receipts']])
    expect(db.state.calls).toContainEqual(['update', [{ detail: { title: 'Harbour lights at night', long_video_link: link } }]])
    expect(db.state.calls).toContainEqual(['eq', ['request_id', 'req-1']])
    expect(db.state.calls).toContainEqual(['eq', ['client_id', CLIENT]])
    expect(db.state.calls).toContainEqual(['eq', ['status', 'staged']])
    expect(db.state.calls).toContainEqual(['is', ['detail->long_video_link', null]])
  })

  it('saveLongVideoLink reports false when no row was updated', async () => {
    db.state.result = { data: [], error: null }
    const link = longVideoLinkFrom({ ...INPUT, url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA', recordedBy: 'a', recordedAt: STAGED_AT })!
    expect(await saveLongVideoLink(CLIENT, staged(), link)).toBe(false)
  })

  it('listStagedForLink reads only this client\'s private uploads and drops rows without a video', async () => {
    db.state.result = {
      data: [
        { request_id: 'r1', video_id: VIDEO, work_order_id: WO, detail: { title: 'Harbour lights at night' }, created_at: STAGED_AT },
        { request_id: 'r2', video_id: null, work_order_id: WO, detail: null, created_at: STAGED_AT },
      ],
      error: null,
    }
    const rows = await listStagedForLink(CLIENT)
    expect(rows).toEqual([staged({ requestId: 'r1' })])
    expect(db.state.calls).toContainEqual(['eq', ['client_id', CLIENT]])
    expect(db.state.calls).toContainEqual(['eq', ['stage', 'staging']])
  })

  it('a database error is thrown, never read as "nothing staged"', async () => {
    db.state.result = { data: null, error: new Error('db down') }
    await expect(listStagedForLink(CLIENT)).rejects.toThrow('db down')
  })

  it('getDocumentaryEpisodes reads only the documentary links of that client\'s configuration', async () => {
    db.state.result = { data: { documentary_links: { 'harbour-after-dark': { youtube: `https://youtu.be/${EP_ID}` } } }, error: null }
    expect(await getDocumentaryEpisodes(CLIENT)).toEqual([EPISODES[0]])
    expect(db.state.calls).toContainEqual(['from', ['clients']])
    expect(db.state.calls).toContainEqual(['select', ['documentary_links:factory_config->documentary_links']])
    expect(db.state.calls).toContainEqual(['eq', ['id', CLIENT]])
  })
})
