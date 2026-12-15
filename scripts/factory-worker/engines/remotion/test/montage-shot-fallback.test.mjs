import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  parseMontageReelProps,
  buildMontageSegments,
  montageFrameOf,
  MONTAGE_MAX_HOLD_FRAMES,
  MONTAGE_MIN_SUPPLEMENT_FRAMES,
} from '../src/montage.ts'
import { FPS } from '../src/timing.ts'

import {
  enrichTestimonialMontage,
  isSinglePersonTestimonial,
  pickTestimonialHookLine,
} from '../src/montage-testimonial.ts'
// enrichTestimonialMontage also available via montage.ts re-export

import { computeMontageTiming } from '../src/montage.ts'
import { endCardActive } from '../src/frame.ts'

const narratedBase = () => {
  const beats = []
  for (let i = 0; i < 100; i++) {
    beats.push(Math.round((0.07 + i * 0.488) * 1000) / 1000)
  }
  const clips = [
    { file: 'a.mp4', tag: 'city', kind: 'street', source: 'stock', lenFrames: 140 },
    { file: 'b.mp4', tag: 'city', kind: 'street', source: 'stock', lenFrames: 300 },
    { file: 'c.mp4', tag: 'park', kind: 'detail', source: 'stock', lenFrames: 300 },
    { file: 'd.mp4', tag: 'talk', kind: 'person', source: 'own', lenFrames: 400 },
  ]
  return {
    brandColor: '#C8102E',
    logoFile: 'logo.png',
    musicFile: 'music/track.mp3',
    beats,
    totalBeats: 16,
    fastBars: [],
    placeTerms: [],
    words: [{ at: 0, beats: 16, text: 'Short clip test line for fallback.', bg: 'black', rot: 0 }],
    clips,
    voiceover: { file: 'vo/n.mp3', gain: 1, duckMusicTo: 0.25 },
    shots: [{ clip: 0, beats: 16, startSec: 0 }],
  }
}

describe('narrated shot length fallback', () => {
  test('does not supplement from a different kind; slows down instead', () => {
    const raw = narratedBase()
    raw.clips = [
      { file: 'a.mp4', tag: 'x', kind: 'street', source: 'stock', lenFrames: 200 },
      { file: 'b.mp4', tag: 'y', kind: 'aerial', source: 'stock', lenFrames: 300 },
      { file: 'c.mp4', tag: 'z', kind: 'detail', source: 'stock', lenFrames: 300 },
      { file: 'd.mp4', tag: 'p', kind: 'person', source: 'own', lenFrames: 400 },
    ]
    raw.shots = [{ clip: 0, beats: 16, startSec: 0 }]
    const segs = buildMontageSegments(parseMontageReelProps(raw))
    assert.ok(segs.every((s) => s.clip === 0))
    assert.ok(segs.some((s) => s.playbackRate !== undefined && s.playbackRate < 1))
  })

  test('skips supplement shorter than minimum and uses slowdown instead', () => {
    const raw = narratedBase()
    raw.clips[0].lenFrames = 200
    raw.clips[1].lenFrames = 30
    raw.shots = [{ clip: 0, beats: 16, startSec: 0 }]
    const props = parseMontageReelProps(raw)
    const segs = buildMontageSegments(props)
    assert.ok(segs.every((s) => s.clip === 0))
    assert.ok(!segs.some((s) => s.clip === 1))
    assert.ok(MONTAGE_MIN_SUPPLEMENT_FRAMES >= 15)
  })

  test('allows same-kind supplement longer than hold cap when it fills the shot', () => {
    const raw = narratedBase()
    raw.clips[0].lenFrames = 100
    raw.clips[1].lenFrames = 400
    const props = parseMontageReelProps(raw)
    const segs = buildMontageSegments(props)
    const sup = segs.find((s) => s.clip === 1)
    assert.ok(sup)
    assert.ok(sup.dur > MONTAGE_MAX_HOLD_FRAMES)
    assert.ok(sup.dur >= MONTAGE_MIN_SUPPLEMENT_FRAMES)
  })

  test('extends a slightly short clip with supplement from the same kind', () => {
    const raw = narratedBase()
    raw.clips[0].lenFrames = 200
    const props = parseMontageReelProps(raw)
    const segs = buildMontageSegments(props)
    assert.ok(segs.length >= 2)
    assert.equal(segs[0].clip, 0)
    assert.ok(segs.some((s) => s.clip === 1))
  })

  test('narrated montage defaults the end card on', () => {
    const props = parseMontageReelProps(narratedBase())
    assert.equal(endCardActive('montage', undefined, 'none', props), true)
    const timing = computeMontageTiming(props)
    assert.ok(timing.totalFrames - timing.contentFrames >= 60)
  })
})

describe('testimonial montage enrich', () => {
  test('all-person pool with multiple person shots gets hook without b-roll', () => {
    const raw = narratedBase()
    raw.clips = [
      { file: 'p0.mp4', tag: 'a', kind: 'person', source: 'own', lenFrames: 400 },
      { file: 'p1.mp4', tag: 'b', kind: 'person', source: 'own', lenFrames: 400 },
      { file: 'p2.mp4', tag: 'c', kind: 'person', source: 'own', lenFrames: 400 },
      { file: 'p3.mp4', tag: 'd', kind: 'person', source: 'own', lenFrames: 400 },
    ]
    raw.words = [
      { at: 0, beats: 4, text: "Hi, I'm Helen.", bg: 'black', rot: 0 },
      { at: 4, beats: 12, text: 'I really enjoy my stay here.', bg: 'black', rot: 0 },
    ]
    raw.shots = [
      { clip: 0, beats: 4 },
      { clip: 1, beats: 4 },
      { clip: 2, beats: 4 },
      { clip: 3, beats: 4 },
    ]
    raw.totalBeats = 16
    const props = parseMontageReelProps(raw)
    assert.equal(isSinglePersonTestimonial(props), true)
    const enriched = enrichTestimonialMontage(props)
    assert.equal(enriched.shots.length, 4)
    assert.equal(enriched.frame?.hook?.text, 'I really enjoy my stay here.')
  })

  test('detects single-person layout and adds hook + b-roll shots', () => {
    const raw = narratedBase()
    raw.clips = raw.clips.slice(0, 4)
    raw.totalBeats = 16
    raw.words = [
      { at: 0, beats: 8, text: "Hi, I'm Helen from the desk.", bg: 'black', rot: 0 },
      { at: 8, beats: 8, text: 'I really enjoy my stay here.', bg: 'black', rot: 0 },
    ]
    raw.shots = [{ clip: 3, beats: 16 }]
    const props = parseMontageReelProps(raw)
    assert.equal(isSinglePersonTestimonial(props), true)
    assert.equal(pickTestimonialHookLine(props.words), 'I really enjoy my stay here.')
    const enriched = enrichTestimonialMontage(props)
    assert.ok(enriched.shots.length > 1)
    assert.equal(enriched.frame?.hook?.text, 'I really enjoy my stay here.')
  })
})

describe('narrated shot playback stretch', () => {
  test('slows down toward 0.8x when one clip is slightly short', () => {
    const raw = narratedBase()
    raw.clips[0].lenFrames = 200
    raw.clips[1].lenFrames = 35
    const props = parseMontageReelProps(raw)
    const segs = buildMontageSegments(props)
    assert.ok(segs.some((s) => s.playbackRate !== undefined && s.playbackRate < 1 && s.playbackRate >= 0.8))
  })
})

describe('testimonial person startSec', () => {
  test('keeps advancing source offset across split person chunks', () => {
    const raw = narratedBase()
    raw.totalBeats = 16
    raw.words = [
      { at: 0, beats: 8, text: "Hi, I'm Helen.", bg: 'black', rot: 0 },
      { at: 8, beats: 8, text: 'I really enjoy my stay here.', bg: 'black', rot: 0 },
    ]
    raw.shots = [{ clip: 3, beats: 16, startSec: 2 }]
    const props = parseMontageReelProps(raw)
    const enriched = enrichTestimonialMontage(props)
    const personShots = enriched.shots.filter((s) => s.clip === 3)
    assert.ok(personShots.length >= 2)
    assert.equal(personShots[0].startSec, 2)
    const beatSpan = (beatStart, beatLen) =>
      montageFrameOf(props.beats, beatStart + beatLen) - montageFrameOf(props.beats, beatStart)
    const expectedSecond = 2 + (beatSpan(0, 3) + beatSpan(3, 2)) / FPS
    assert.equal(personShots[1].startSec ?? 0, expectedSecond)
  })
})