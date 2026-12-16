// Worker narration (../../../narration.mjs) must produce montage props the real schema accepts.
// The network is a stub; no key is used.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applyNarrationToProps, generateNarration, parseNarrationBrief } from '../../../narration.mjs'
import { parsePolicy } from '../../../tools/elevenlabs-voiceover.mjs'
import { MontageReelPropsSchema, collectMontageAssetFiles } from '../src/montage.ts'

const PROFILE = { narration: { language: 'en', voice_id: 'voice_1', model_id: 'eleven_multilingual_v2', banned_terms: ['japan'], forbid_prices: true, min_caption_sec: 2.5, logo_mode: 'always' } }
const LINES = [
  { text: 'Ten days. Five places. One route from Auckland.', shots: [{ clip: 0 }] },
  { text: 'First, Suzhou, and a classical garden.', clipTag: 'suzhou', shots: [{ clip: 1 }] },
  { text: 'Then West Lake in Hangzhou, by boat.', clipTag: 'west-lake', shots: [{ clip: 2 }, { clip: 3 }] },
  { text: 'And the Bund in Shanghai.', clipTag: 'bund', shots: [{ clip: 4 }] },
  { text: 'Return flights, an English-speaking guide, and hotels included.', shots: [{ clip: 0, startSec: 3 }] },
  { text: 'Shanghai and Beyond. Next departure, March 2027.', clipTag: 'bund', shots: [{ clip: 4, startSec: 14 }] },
  { text: 'Call 0800 CTS 888.', shots: [{ clip: 0, startSec: 8 }] },
]
const BEATS = Array.from({ length: 60 }, (_, i) => Math.round((0.224 + (i * 60) / 105.03) * 1000) / 1000)
const BASE = {
  brandColor: '#B61E2E', logoFile: 'logo.png', musicFile: 'river-pandas-peaks.mp3', musicGain: 1, beats: BEATS,
  totalBeats: 40, fastBars: [], placeTerms: ['suzhou', 'west lake', 'hangzhou', 'bund', 'shanghai'], words: [],
  clips: [
    { file: 'clips/atm2.mp4', tag: 'shanghai', kind: 'aerial', source: 'stock', lenFrames: 429 },
    { file: 'clips/suzhou.mp4', tag: 'suzhou', kind: 'detail', source: 'stock', lenFrames: 150 },
    { file: 'clips/wl-pavilion.mp4', tag: 'west-lake', kind: 'detail', source: 'stock', lenFrames: 135 },
    { file: 'clips/wl-boats.mp4', tag: 'west-lake', kind: 'street', source: 'stock', lenFrames: 135 },
    { file: 'clips/atm1.mp4', tag: 'bund', kind: 'aerial', source: 'stock', lenFrames: 900 },
  ],
  logoMode: 'always',
}

function fakeAlignment(texts) {
  const characters = []; const starts = []; const ends = []
  let t = 0
  texts.forEach((line, li) => {
    if (li > 0) { characters.push(' '); starts.push(t); ends.push(t + 0.4); t += 0.4 }
    for (const ch of line) { characters.push(ch); starts.push(t); ends.push(t + 0.06); t += 0.06 }
  })
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends }
}

test('worker narration output passes the real montage schema and stages the voice file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'narration-props-'))
  try {
    const plan = parseNarrationBrief({ lines: LINES }, parsePolicy(PROFILE))
    const fetchFn = async () => ({
      ok: true, status: 200, headers: { get: () => null },
      json: async () => ({ audio_base64: Buffer.from('MP3').toString('base64'), alignment: fakeAlignment(plan.texts) }),
    })
    const gen = await generateNarration({ plan, workOrderId: 'wo-1', cacheDir: dir, env: { ELEVENLABS_API_KEY: 'stub' }, fetchFn })
    const props = applyNarrationToProps({ props: BASE, plan, captions: gen.captions })
    const r = MontageReelPropsSchema.safeParse(props)
    assert.equal(r.success ? 'ok' : JSON.stringify(r.error.issues), 'ok')
    assert.ok(collectMontageAssetFiles(r.data).includes('vo/narration.mp3'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
