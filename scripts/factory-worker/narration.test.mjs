// Vitest for narration.mjs. The network is always a stub; no real key is ever used.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  HARD_MAX_CHARS, NARRATION_FILE, NarrationError, applyNarrationToProps, buildNarratedMontage, estimateCaptions,
  generateNarration, loadClientPolicy, parseNarrationBrief,
} from './narration.mjs'
import { parsePolicy } from './tools/elevenlabs-voiceover.mjs'

const roots = []
afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }) })
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'narration-test-')); roots.push(d); return d }

const PROFILE = {
  narration: {
    language: 'en', voice_id: 'voice_1', model_id: 'eleven_multilingual_v2', banned_terms: ['japan'],
    forbid_prices: true, min_caption_sec: 2.5, logo_mode: 'always',
  },
}
const POLICY = parsePolicy(PROFILE)
const LINES = [
  { text: 'Ten days. Five places. One route from Auckland.', shots: [{ clip: 0 }] },
  { text: 'First, Suzhou, and a classical garden.', clipTag: 'suzhou', shots: [{ clip: 1 }] },
  { text: 'Then West Lake in Hangzhou, by boat.', clipTag: 'west-lake', shots: [{ clip: 2 }, { clip: 3 }] },
  { text: 'And the Bund in Shanghai.', clipTag: 'bund', shots: [{ clip: 4 }] },
  { text: 'Return flights, an English-speaking guide, and hotels included.', shots: [{ clip: 0, startSec: 3 }] },
  { text: 'Shanghai and Beyond. Next departure, March 2027.', clipTag: 'bund', shots: [{ clip: 4, startSec: 14 }] },
  { text: 'Call 0800 CTS 888.', shots: [{ clip: 0, startSec: 8 }] },
]
const brief = (over = {}) => ({ lines: LINES, ...over })
const plan = (over = {}) => parseNarrationBrief(brief(over), POLICY)
const BEATS = Array.from({ length: 60 }, (_, i) => Math.round((0.224 + (i * 60) / 105.03) * 1000) / 1000)

// A fake ElevenLabs alignment: each character 0.06 s, 0.4 s pause between lines.
function fakeAlignment(texts) {
  const characters = []; const starts = []; const ends = []
  let t = 0
  texts.forEach((line, li) => {
    if (li > 0) { characters.push(' '); starts.push(t); ends.push(t + 0.4); t += 0.4 }
    for (const ch of line) { characters.push(ch); starts.push(t); ends.push(t + 0.06); t += 0.06 }
  })
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends }
}
const okFetch = (texts, alignment = fakeAlignment(texts)) => vi.fn(async () => ({
  ok: true, status: 200,
  headers: { get: (k) => (k === 'request-id' ? 'req-1' : null) },
  json: async () => ({ audio_base64: Buffer.from('MP3-BYTES').toString('base64'), alignment }),
}))
const gen = (p, over = {}) => generateNarration({
  plan: p, workOrderId: 'wo-1', cacheDir: tmp(), env: { ELEVENLABS_API_KEY: 'test-key-not-real' }, ...over,
})

const MONTAGE_BASE = { beats: BEATS, totalBeats: 40, words: [] }

describe('client policy and script checks (no spend)', () => {
  it('reads the narration policy from the brand kit', () => {
    const kit = tmp()
    writeFileSync(join(kit, 'factory_profile.json'), JSON.stringify(PROFILE))
    expect(loadClientPolicy(kit).voiceId).toBe('voice_1')
    expect(() => loadClientPolicy(tmp())).toThrow(NarrationError)
  })
  it('refuses a work order that brings its own policy', () => {
    expect(() => plan({ profile: { narration: { forbid_prices: false } } })).toThrow(/不能自带口播规则/)
  })
  it('accepts the Shanghai route script and counts characters', () => {
    const p = plan()
    expect(p.texts).toHaveLength(7)
    expect(p.characters).toBe(p.texts.join(' ').length)
    expect(p.maxChars).toBe(600)
  })
  it('refuses a script over the per-order character cap', () => {
    expect(() => plan({ maxChars: 50 })).toThrow(/超过这单上限 50/)
    expect(() => plan({ maxChars: HARD_MAX_CHARS + 1 })).toThrow(NarrationError)
  })
  it('refuses prices, banned terms and adjacent repeated clips', () => {
    const priced = [...LINES.slice(0, 6), { text: 'From NZD 2699 per person.', shots: [{ clip: 1 }] }]
    expect(() => plan({ lines: priced })).toThrow(/价格/)
    expect(() => plan({ lines: [{ text: 'See Japan too.', shots: [{ clip: 0 }] }] })).toThrow(/禁用词/)
    const dup = [{ text: 'One.', shots: [{ clip: 0 }] }, { text: 'Two.', shots: [{ clip: 0 }] }]
    expect(() => plan({ lines: dup })).toThrow(/相邻镜头不能重复/)
  })
})

describe('generateNarration', () => {
  it('fails loudly with 缺配音密钥 and never calls the network when the key is missing', async () => {
    const fetchFn = vi.fn()
    const err = await gen(plan(), { env: {}, fetchFn }).catch((e) => e)
    expect(err).toBeInstanceOf(NarrationError)
    expect(err.message).toMatch(/缺配音密钥/)
    expect(fetchFn).not.toHaveBeenCalled()
  })
  it('writes the mp3 and a receipt with the character count and no key, then reuses it', async () => {
    const p = plan()
    const cacheDir = tmp()
    const fetchFn = okFetch(p.texts)
    const first = await gen(p, { cacheDir, fetchFn })
    expect(readFileSync(first.mp3Path, 'utf8')).toBe('MP3-BYTES')
    expect(first.receipt.characters).toBe(p.characters)
    expect(first.receipt.request_id).toBe('req-1')
    expect(JSON.stringify(first.receipt)).not.toContain('test-key-not-real')
    const metaDir = join(cacheDir, 'wo-1', readdirSync(join(cacheDir, 'wo-1'))[0])
    expect(readFileSync(join(metaDir, 'narration.json'), 'utf8')).not.toContain('test-key-not-real')
    expect(fetchFn.mock.calls[0][1].headers['xi-api-key']).toBe('test-key-not-real')
    expect(fetchFn.mock.calls[0][1].signal).toBeDefined()
    const again = await gen(p, { cacheDir, fetchFn, env: {} })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(again.receipt.reused_from_cache).toBe(true)
  })
  it('401 is a non-retryable narration error; 429 and 5xx stay retryable', async () => {
    const status = (s) => vi.fn(async () => ({ ok: false, status: s, text: async () => 'nope' }))
    expect(await gen(plan(), { fetchFn: status(401) }).catch((e) => e)).toBeInstanceOf(NarrationError)
    expect(await gen(plan(), { fetchFn: status(429) }).catch((e) => e)).not.toBeInstanceOf(NarrationError)
    expect(await gen(plan(), { fetchFn: status(503) }).catch((e) => e)).not.toBeInstanceOf(NarrationError)
  })
  it('a timeout is non-retryable (the charge is unknown)', async () => {
    const fetchFn = vi.fn(async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e })
    const err = await gen(plan(), { fetchFn }).catch((e) => e)
    expect(err).toBeInstanceOf(NarrationError)
    expect(err.message).toMatch(/不自动重试/)
  })
  it('a paid voice whose alignment does not match is kept and never paid for again', async () => {
    const p = plan()
    const cacheDir = tmp()
    const bad = { characters: ['x'], character_start_times_seconds: [0], character_end_times_seconds: [0.1] }
    const fetchFn = okFetch(p.texts, bad)
    const err = await gen(p, { cacheDir, fetchFn }).catch((e) => e)
    expect(err).toBeInstanceOf(NarrationError)
    expect(err.message).toMatch(/已用 \d+ 个字符/)
    const again = await gen(p, { cacheDir, fetchFn }).catch((e) => e)
    expect(again).toBeInstanceOf(NarrationError)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})

describe('applyNarrationToProps / buildNarratedMontage', () => {
  it('builds words and shots that cover every beat (real schema check lives in the engine suite)', async () => {
    const p = plan()
    const g = await gen(p, { fetchFn: okFetch(p.texts) })
    const props = applyNarrationToProps({ props: MONTAGE_BASE, plan: p, captions: g.captions })
    expect(props.voiceover).toEqual({ file: NARRATION_FILE, gain: 1.8, duckMusicTo: 0.1 })
    expect(props.shots.reduce((s, x) => s + x.beats, 0)).toBe(props.totalBeats)
    expect(props.words.map((w) => w.clipTag ?? null)).toEqual([null, 'suzhou', 'west-lake', 'bund', null, 'bund', null])
    expect(MONTAGE_BASE.words).toEqual([])
  })
  it('estimated captions also produce a full layout (used for the pre-spend check)', () => {
    const p = plan()
    const props = applyNarrationToProps({ props: MONTAGE_BASE, plan: p, captions: estimateCaptions(p.texts) })
    expect(props.shots.reduce((s, x) => s + x.beats, 0)).toBe(props.totalBeats)
  })
  it('refuses a line too short for its planned shots instead of dropping one', () => {
    const p = parseNarrationBrief({ lines: [{ text: 'Hi.', shots: [{ clip: 0 }, { clip: 1 }] }, { text: 'Go now please.', shots: [{ clip: 0 }] }] }, { ...POLICY, minCaptionSec: 0.5 })
    const captions = [{ text: 'Hi.', startSec: 0, endSec: 0.2 }, { text: 'Go now please.', startSec: 0.6, endSec: 1.4 }]
    expect(() => buildNarratedMontage({ plan: p, captions, beats: BEATS })).toThrow(NarrationError)
  })
  it('refuses a single shot that would run past 16 beats', () => {
    const p = parseNarrationBrief({ lines: [LINES[0], { text: 'x', shots: [{ clip: 1 }] }] }, POLICY)
    const long = [{ text: p.texts[0], startSec: 0, endSec: 12 }, { text: 'x', startSec: 12.2, endSec: 12.5 }]
    expect(() => buildNarratedMontage({ plan: p, captions: long, beats: BEATS })).toThrow(/最多 16 拍/)
  })
})
