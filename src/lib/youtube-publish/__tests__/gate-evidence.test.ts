import { describe, expect, it } from 'vitest'
import { buildGateResults, titleKeywords, type GateFacts, type LongVideoLink } from '../gate-evidence'
import type { DocumentaryMatch } from '../documentary'
import { gateFactsFromOrder } from '../gate-facts'
import { evaluatePublishGates } from '../gates'
import { shortsDescription, shortsTitle } from '../shorts-copy'
import { reviewedOrderForUpload } from '../store'

const NOW = new Date('2026-12-06T00:00:00Z')
const PASS = (key: string, source_ref: string | null = null) => ({ key, outcome: 'PASS', source_ref })
const EPISODE_URL = 'https://www.youtube.com/watch?v=harbourDocA'
const MATCH: DocumentaryMatch = { kind: 'match', episode: { key: 'harbour-after-dark', place: 'harbour', url: EPISODE_URL, videoId: 'harbourDocA' } }
const LINK: LongVideoLink = {
  episodeKey: 'harbour-after-dark',
  url: EPISODE_URL,
  linkedBy: 'window-164 for pm@example.com',
  linkedAt: '2026-12-05T20:00:00.000Z',
  recordedBy: 'pm@example.com',
  recordedAt: '2026-12-05T20:02:00.000Z',
  readback: { method: 'studio_reload', observedText: 'Related video: Harbour After Dark', observedAt: '2026-12-05T20:01:00.000Z' },
}

function facts(over: Partial<GateFacts> = {}): GateFacts {
  return {
    videoId: 'v1',
    title: 'Harbour At Dusk',
    autoChecks: [PASS('resolution_aspect_ratio_correct'), PASS('cover_frame_not_blank_or_placeholder')],
    humanChecks: [
      PASS('viral_recipe_hook_matched'),
      PASS('factual_claims_have_source', 'https://www.example.com/tours/harbour'),
      PASS('factual_claims_source_verified', 'https://www.example.com/tours/harbour'),
    ],
    shots: [
      { t_start: 0, t_end: 3, shown: 'Harbour skyline at dusk', text_seen: 'HARBOUR\nAT DUSK' },
      { t_start: 3, t_end: 6, shown: 'Old town street', text_seen: '10 DAYS' },
    ],
    transcript: null,
    musicPresent: true,
    overlayText: 'HARBOUR AT DUSK · 10 DAYS',
    musicId: 'music/track_a.mp3',
    recentMusic: [],
    thumbnailUrl: 'https://i.ytimg.com/vi/v1/hq.jpg',
    clientDomain: 'example.com',
    longVideo: LINK,
    documentary: MATCH,
    now: NOW,
    ...over,
  }
}

const statusOf = (f: GateFacts) => Object.fromEntries(buildGateResults(f).map((g) => [g.id, g.status]))

describe('buildGateResults', () => {
  it('all seven pass with evidence when every fact is present, and the verdict allows going public', () => {
    const gates = buildGateResults(facts())
    expect(gates.map((g) => g.status)).toEqual(Array(7).fill('pass'))
    expect(gates.every((g) => typeof g.evidence === 'string' && g.evidence.length > 0)).toBe(true)
    expect(evaluatePublishGates(gates, 'v1').canGoPublic).toBe(true)
  })

  it('no long-video record keeps that gate unknown and blocks going public', () => {
    const gates = buildGateResults(facts({ longVideo: null }))
    expect(gates.find((g) => g.id === 'linked_long_video_saved')).toMatchObject({ status: 'unknown' })
    expect(gates.find((g) => g.id === 'linked_long_video_saved')?.note).toContain(EPISODE_URL)
    expect(evaluatePublishGates(gates, 'v1').blocking).toEqual([{ id: 'linked_long_video_saved', reason: 'unknown' }])
  })

  it('the long-video evidence names the episode, who set it, the read-back and who recorded it', () => {
    const gate = buildGateResults(facts()).find((g) => g.id === 'linked_long_video_saved')!
    expect(gate.status).toBe('pass')
    for (const part of [EPISODE_URL, 'harbour-after-dark', 'window-164', 'studio_reload', 'Related video: Harbour After Dark', 'pm@example.com']) {
      expect(gate.evidence).toContain(part)
    }
  })

  it('a link to another episode than the title matches fails; so does a title matching no episode', () => {
    const other = { ...LINK, episodeKey: 'harbour-old', url: 'https://www.youtube.com/watch?v=otherEpisod' }
    expect(statusOf(facts({ longVideo: other })).linked_long_video_saved).toBe('fail')
    const none: DocumentaryMatch = { kind: 'none', reason: 'no_place_in_title', places: ['harbour'] }
    expect(statusOf(facts({ documentary: none })).linked_long_video_saved).toBe('fail')
    expect(statusOf(facts({ documentary: { ...none, reason: 'ambiguous_place' } })).linked_long_video_saved).toBe('fail')
  })

  it('unreadable episodes or a record without a read-back never pass', () => {
    expect(statusOf(facts({ documentary: null })).linked_long_video_saved).toBe('unknown')
    const noBack = { ...LINK, readback: { ...LINK.readback, observedText: '   ' } }
    expect(statusOf(facts({ longVideo: noBack })).linked_long_video_saved).toBe('unknown')
  })

  it('no shot-by-shot review leaves title, first second and price unknown (never pass)', () => {
    expect(statusOf(facts({ shots: null }))).toMatchObject({
      title_matches_footage: 'unknown', best_frame_in_first_second: 'unknown', no_price_on_screen: 'unknown',
    })
  })

  it('a title word that is neither seen nor heard fails the title gate', () => {
    expect(statusOf(facts({ title: 'Harbour Fireworks' })).title_matches_footage).toBe('fail')
  })

  it('a title word heard in the transcript counts as matching the footage', () => {
    const g = buildGateResults(facts({ title: 'Harbour Ferry Ride', transcript: 'We took the ferry ride across.' }))
    expect(g.find((x) => x.id === 'title_matches_footage')).toMatchObject({ status: 'pass' })
  })

  it.each([
    ['NZD $2,699 per person', 'shot text'],
    ['FROM $1999', 'shot text'],
    ['¥8800', 'shot text'],
  ])('price-like on-screen text "%s" fails the price gate', (text) => {
    const shots = [{ t_start: 0, t_end: 3, shown: 'x', text_seen: text }]
    expect(statusOf(facts({ shots })).no_price_on_screen).toBe('fail')
  })

  it('a price only in the overlay text also fails', () => {
    expect(statusOf(facts({ overlayText: 'FROM NZD 2699' })).no_price_on_screen).toBe('fail')
  })

  it('day counts are not prices', () => {
    expect(statusOf(facts({ overlayText: '27 DAYS FLIGHTS INCLUDED' })).no_price_on_screen).toBe('pass')
  })

  it('the same track on another YouTube video within 7 days fails; older or own video does not', () => {
    const clash = [{ videoId: 'v0', musicId: 'music/track_a.mp3', publishedAt: '2026-12-02T00:00:00Z' }]
    expect(statusOf(facts({ recentMusic: clash })).bgm_not_repeated_in_7_days).toBe('fail')
    const old = [{ videoId: 'v0', musicId: 'music/track_a.mp3', publishedAt: '2026-11-20T00:00:00Z' }]
    expect(statusOf(facts({ recentMusic: old })).bgm_not_repeated_in_7_days).toBe('pass')
    const self = [{ videoId: 'v1', musicId: 'music/track_a.mp3', publishedAt: '2026-12-05T00:00:00Z' }]
    expect(statusOf(facts({ recentMusic: self })).bgm_not_repeated_in_7_days).toBe('pass')
  })

  it('no music at all passes the music gate; music with no recorded track is unknown', () => {
    expect(statusOf(facts({ musicPresent: false, musicId: null })).bgm_not_repeated_in_7_days).toBe('pass')
    expect(statusOf(facts({ musicPresent: true, musicId: null })).bgm_not_repeated_in_7_days).toBe('unknown')
  })

  it('a fact source off the client website fails; a subdomain of it passes', () => {
    const off = [PASS('viral_recipe_hook_matched'), PASS('factual_claims_have_source', 'https://wikipedia.org/x'), PASS('factual_claims_source_verified', 'https://wikipedia.org/x')]
    expect(statusOf(facts({ humanChecks: off })).facts_have_website_evidence).toBe('fail')
    const sub = [PASS('viral_recipe_hook_matched'), PASS('factual_claims_have_source', 'https://shop.example.com/a'), PASS('factual_claims_source_verified', 'https://shop.example.com/a')]
    expect(statusOf(facts({ humanChecks: sub })).facts_have_website_evidence).toBe('pass')
  })

  it('no YouTube thumbnail keeps the 9:16 cover gate unknown', () => {
    expect(statusOf(facts({ thumbnailUrl: null })).thumbnail_9x16_verified).toBe('unknown')
  })

  it('the first reviewed shot must start at 0s', () => {
    const shots = [{ t_start: 1.2, t_end: 3, shown: 'Harbour at dusk', text_seen: 'HARBOUR AT DUSK' }]
    expect(statusOf(facts({ shots })).best_frame_in_first_second).toBe('fail')
  })

  it('title keywords skip short words and stopwords', () => {
    expect(titleKeywords('10 Days In The Harbour With Shorts')).toEqual(['days', 'harbour'])
  })
})

describe('gateFactsFromOrder', () => {
  const ctx = { videoId: 'v1', title: 'T', thumbnailUrl: null, clientDomain: null, recentMusic: [], longVideo: null, documentary: null, now: NOW }
  const output = (videoUrl: string) => ({
    video_path: 'renders/c/w1.mp4',
    caption: 'HARBOUR',
    quality_checklist_auto: [{ key: 'resolution_aspect_ratio_correct', outcome: 'PASS' }],
    maliang_check: {
      video_url: videoUrl,
      shots: [{ t_start: 0, t_end: 2, shown: 'harbour', text_seen: 'HARBOUR', logo_visible: true }],
      audio: { music_present: false, transcript: 'hello harbour' },
    },
  })

  it('uses the shot review only when it was taken of this exact file', () => {
    const same = gateFactsFromOrder({ output: output('https://h/storage/v1/object/public/content-factory/renders/c/w1.mp4'), review_ref: null, brief: null }, ctx)
    expect(same.shots).toHaveLength(1)
    expect(same.musicPresent).toBe(false)
    expect(same.transcript).toBe('hello harbour')
    const other = gateFactsFromOrder({ output: output('https://h/storage/v1/object/public/content-factory/renders/c/OLD.mp4'), review_ref: null, brief: null }, ctx)
    expect(other).toMatchObject({ shots: null, musicPresent: null, transcript: null })
  })

  it('reads the reviewer ticks and the background track', () => {
    const f = gateFactsFromOrder({
      output: null,
      review_ref: { checklist_human: [{ key: 'viral_recipe_hook_matched', outcome: 'PASS' }, { bad: true }] },
      brief: { remotion: { props: { musicFile: 'music/x.mp3' } } },
    }, ctx)
    expect(f.humanChecks).toEqual([{ key: 'viral_recipe_hook_matched', outcome: 'PASS', source_ref: null }])
    expect(f.musicId).toBe('music/x.mp3')
  })
})

describe('shortsTitle / shortsDescription', () => {
  it('builds the title from on-screen hook lines, badges first, in title case', () => {
    expect(shortsTitle({ remotion: { props: { hook: { lines: ['HARBOUR', 'AT DUSK'] } } } })).toBe('Harbour At Dusk')
    expect(shortsTitle({ remotion: { props: { hook: { lines: [{ text: 'DAYS', badge: '10' }, { text: 'HARBOUR' }, { text: '+3 CITIES', badge: null }] } } } }))
      .toBe('10 Days Harbour +3 Cities')
  })

  it('falls back to the first caption sentence that does not point at comments', () => {
    expect(shortsTitle({ copy: { caption: 'Full itinerary in the first comment. Ten days by the sea.' } })).toBe('Ten days by the sea.')
  })

  it('never uses the internal angle note; no hook and no caption means no title', () => {
    expect(shortsTitle({ angle: 'internal note v2' })).toBeNull()
  })

  it('drops sentences about comments from the description (YouTube has no first comment here)', () => {
    const d = shortsDescription({ copy: { caption: 'Ten days by the sea.\n\nThe enquiry form is in the comments. Flights included.' } })
    expect(d).toBe('Ten days by the sea.\n\nFlights included.')
  })

  it('keeps titles within 100 characters', () => {
    const long = Array(30).fill('HARBOUR').join(' ')
    expect(shortsTitle({ remotion: { props: { hook: { lines: [long] } } } })!.length).toBeLessThanOrEqual(100)
  })
})

describe('reviewedOrderForUpload', () => {
  const base = { id: 'w1', output: { video_path: 'renders/c/w1.mp4' }, brief: { remotion: { props: { hook: { lines: ['HARBOUR'] } } } } }

  it.each(['approved', 'published'])('accepts a %s order and builds the factory storage URL', (status) => {
    expect(reviewedOrderForUpload({ ...base, status }, 'https://proj.supabase.co')).toEqual({
      id: 'w1',
      videoUrl: 'https://proj.supabase.co/storage/v1/object/public/content-factory/renders/c/w1.mp4',
      title: 'Harbour',
      description: '',
    })
  })

  it('accepts an uploaded film stored under the client folder, titled from its caption', () => {
    const r = reviewedOrderForUpload({ id: 'w2', status: 'published', output: { video_path: 'c/external/clip.mp4' }, brief: { copy: { caption: 'Rainbow hills? Yes.\n\nMore below.' } } }, 'https://proj.supabase.co')
    expect(r).toMatchObject({ title: 'Rainbow hills?', videoUrl: 'https://proj.supabase.co/storage/v1/object/public/content-factory/c/external/clip.mp4' })
  })

  it.each(['in_review', 'review_rejected', 'superseded', 'publishing'])('refuses a %s order', (status) => {
    expect(reviewedOrderForUpload({ ...base, status }, 'https://proj.supabase.co')).toBeNull()
  })

  it.each(['../secret.mp4', '/etc/x', 'file:///x', ''])('refuses a suspicious path %j', (video_path) => {
    expect(reviewedOrderForUpload({ ...base, status: 'published', output: { video_path } }, 'https://proj.supabase.co')).toBeNull()
  })

  it('refuses without a storage base URL or a derivable title', () => {
    expect(reviewedOrderForUpload({ ...base, status: 'published' }, undefined)).toBeNull()
    expect(reviewedOrderForUpload({ ...base, status: 'published', brief: {} }, 'https://proj.supabase.co')).toBeNull()
  })
})
