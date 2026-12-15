import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  parseMontageReelProps,
  collectMontageAssetFiles,
  computeMontageTiming,
  buildMontageSegments,
  montageFrameOf,
  maxFlashesPerSecond,
  isNarrated,
  narrationDuckIntervals,
} from '../src/montage.ts'

import { loadTemplate } from '../src/templates.ts'

// Build a fresh valid narrated fixture for every test.
const narrated = () => {
  const beats = []
  for (let i = 0; i < 100; i++) {
    beats.push(Math.round((0.07 + i * 0.488) * 1000) / 1000)
  }

  const tags = ['shanghai', 'shanghai', 'bund', 'street-a', 'city-a', 'shanghai', 'city-b']
  const kinds = ['aerial', 'street', 'detail']
  const letters = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
  const clips = letters.map((letter, i) => ({
    file: `stock/${letter}.mp4`,
    tag: tags[i],
    kind: kinds[i % 3],
    source: 'stock',
    lenFrames: 300,
  }))

  const shots = [
    { clip: 0, beats: 8 },
    { clip: 1, beats: 12 },
    { clip: 2, beats: 8 },
    { clip: 3, beats: 12 },
    { clip: 4, beats: 8 },
    { clip: 5, beats: 8 },
    { clip: 6, beats: 8 },
    { clip: 0, beats: 8, startSec: 4 },
  ]

  const words = [
    { at: 0, beats: 8, text: 'Shanghai at night', bg: 'black', rot: 0, clipTag: 'shanghai' },
    { at: 8, beats: 12, text: 'Best of China ends here', bg: 'black', rot: 0 },
    { at: 20, beats: 8, text: 'The Bund', bg: 'black', rot: 0, clipTag: 'bund' },
    { at: 28, beats: 12, text: 'Nanjing Road', bg: 'black', rot: 0 },
    { at: 64, beats: 8, text: 'Talk to us: 0800 287 888', bg: 'black', rot: 0 },
  ]

  return {
    brandColor: '#C8102E',
    logoFile: 'logo.png',
    musicFile: 'music/track.mp3',
    beats,
    totalBeats: 72,
    fastBars: [],
    placeTerms: ['shanghai', 'bund'],
    words,
    clips,
    logoMode: 'always',
    voiceover: { file: 'vo/shanghai.mp3', gain: 1, duckMusicTo: 0.25 },
    shots,
  }
}

describe('narrated montage', () => {
  test('fixture parses and is narrated', () => {
    const parsed = parseMontageReelProps(narrated())
    assert.equal(isNarrated(parsed), true)
    assert.equal(parsed.totalBeats, 72)
    assert.equal(parsed.shots.length, 8)
    assert.equal(parsed.clips.length, 7)
    const duration = parsed.beats[72]
    assert.ok(Math.abs(duration - 35.2) < 0.05, `expected ~35.2s, got ${duration}`)
    assert.ok(duration > 20)
  })

  test('logoMode always starts the logo at frame 0', () => {
    const parsed = parseMontageReelProps(narrated())
    assert.equal(computeMontageTiming(parsed).logoFrom, 0)

    const raw = narrated()
    delete raw.logoMode
    const noAlways = parseMontageReelProps(raw)
    assert.notEqual(computeMontageTiming(noAlways).logoFrom, 0)
  })

  test('collectMontageAssetFiles includes the voiceover file', () => {
    const parsed = parseMontageReelProps(narrated())
    const files = collectMontageAssetFiles(parsed)
    assert.ok(files.includes('vo/shanghai.mp3'))
    assert.ok(files.includes('logo.png'))
    assert.ok(files.includes('music/track.mp3'))
    assert.ok(files.includes('stock/a.mp4'))
    assert.ok(files.includes('stock/g.mp4'))
  })

  test('buildMontageSegments follows the shots', () => {
    const parsed = parseMontageReelProps(narrated())
    const segs = buildMontageSegments(parsed)
    assert.equal(segs.length, 8)
    assert.equal(segs[0].from, 0)

    let beat = 0
    for (let k = 0; k < segs.length; k++) {
      assert.equal(segs[k].from, montageFrameOf(parsed.beats, beat))
      beat += parsed.shots[k].beats
    }

    assert.equal(segs[7].start, 120)
    for (const seg of segs) {
      assert.equal(seg.bw, false)
      assert.equal(seg.down, false)
    }
    assert.equal(maxFlashesPerSecond(segs), 0)
  })

  test('rejects shots whose beats do not sum to totalBeats', () => {
    const raw = narrated()
    raw.shots[0].beats = 9
    assert.throws(() => parseMontageReelProps(raw), /必须等于总拍数/)
  })

  test('rejects adjacent shots using the same clip', () => {
    const raw = narrated()
    raw.shots[1].clip = 0
    assert.throws(() => parseMontageReelProps(raw), /同一条素材/)
  })

  test('rejects a shot clip index outside the pool', () => {
    const raw = narrated()
    raw.shots[0].clip = 9
    assert.throws(() => parseMontageReelProps(raw), /超出镜头池/)
  })

  test('rejects a narrated montage without shots', () => {
    const raw = narrated()
    delete raw.shots
    assert.throws(() => parseMontageReelProps(raw), /必须写 shots/)
  })

  test('rejects fastBars in a narrated montage', () => {
    const raw = narrated()
    raw.fastBars = [3]
    assert.throws(() => parseMontageReelProps(raw), /fastBars 必须是空数组/)
  })

  test('rejects a first word that does not start at beat 0', () => {
    const raw = narrated()
    raw.words[0].at = 2
    assert.throws(() => parseMontageReelProps(raw), /第 0 拍/)
  })

  test('rejects a tagged word covering a shot with a different tag', () => {
    const raw = narrated()
    raw.shots[2].clip = 5
    assert.throws(() => parseMontageReelProps(raw), /不是这个标签的素材/)
  })

  test('rejects a narrated montage longer than 45 seconds', () => {
    const raw = narrated()
    const beats = []
    for (let i = 0; i < 100; i++) {
      beats.push(Math.round((0.07 + i * 0.7) * 1000) / 1000)
    }
    raw.beats = beats
    assert.throws(() => parseMontageReelProps(raw), /不能超过 45 秒/)
  })

  test('rejects a place word without a clipTag', () => {
    const raw = narrated()
    raw.words[1].text = 'Shanghai skyline'
    assert.throws(() => parseMontageReelProps(raw), /必须绑定镜头标签/)
  })

  test('buildMontageSegments throws when a shot starts too late for any fallback', () => {
    const parsed = parseMontageReelProps(narrated())
    const raw = narrated()
    raw.shots[7].startSec = 9
    for (const c of raw.clips) {
      c.lenFrames = 40
    }
    const late = parseMontageReelProps(raw)
    assert.throws(() => buildMontageSegments(late), /定格最多|素材不够长/)
    assert.doesNotThrow(() => buildMontageSegments(parsed))
  })

  test('non-narrated regression still enforces the old caption limit', () => {
    const raw = narrated()
    delete raw.voiceover
    delete raw.shots
    raw.fastBars = [3]
    assert.throws(() => parseMontageReelProps(raw), /最多 12 个字符/)
  })

  test('non-narrated with shots but no voiceover is rejected', () => {
    const raw = narrated()
    delete raw.voiceover
    assert.throws(() => parseMontageReelProps(raw), /shots 只能和 voiceover 一起用/)
  })

  test('loadTemplate accepts the narrated fixture', () => {
    const result = loadTemplate('montage', narrated())
    assert.ok(result !== undefined)
    assert.ok(result.assetFiles.includes('vo/shanghai.mp3'))
  })
})

describe('narrationDuckIntervals', () => {
  test('one interval per caption, the last held to the end of the reel', () => {
    const raw = narrated()
    raw.words[raw.words.length - 1].beats = 4 // voice ends 4 beats before the reel does
    const parsed = parseMontageReelProps(raw)
    const total = computeMontageTiming(parsed).totalFrames
    const iv = narrationDuckIntervals(parsed, total)
    assert.equal(iv.length, parsed.words.length)
    assert.deepEqual(iv[0], [montageFrameOf(parsed.beats, 0), montageFrameOf(parsed.beats, 8)])
    const lastWord = parsed.words[parsed.words.length - 1]
    assert.ok(montageFrameOf(parsed.beats, lastWord.at + lastWord.beats) < total, 'fixture has a music-only tail')
    assert.deepEqual(iv[iv.length - 1], [montageFrameOf(parsed.beats, lastWord.at), total])
  })

  test('no captions means no ducking', () => {
    const parsed = parseMontageReelProps(narrated())
    assert.deepEqual(narrationDuckIntervals({ ...parsed, words: [] }, 100), [])
  })
})
