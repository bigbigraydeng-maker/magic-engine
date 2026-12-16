// Worker-side narration: a montage work order may carry brief.remotion.narration (script lines plus
// a shot plan). The worker generates the English voice-over itself with ElevenLabs, turns the
// alignment into beat-snapped captions, builds words + shots, and fills props.voiceover.
// Without brief.remotion.narration nothing here runs (old path unchanged).
//
// - The narration policy (voice, banned terms, prices) comes only from the client's brand kit
//   (brandkit/factory_profile.json → narration), never from the work order.
// - The API key is read only from the worker's own environment by name (ELEVENLABS_API_KEY);
//   it is never logged, written to a file, or put into the receipt.
// - Every failure after the paid call is non-retryable, and a generated voice is cached per work
//   order so a retry of the same order reuses it instead of paying again.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  buildRequest,
  captionsFromAlignment,
  checkScript,
  costLine,
  parsePolicy,
  readScript,
  snapCaptionsToBeats,
} from './tools/elevenlabs-voiceover.mjs'

export const NARRATION_FILE = 'vo/narration.mp3'
export const DEFAULT_MAX_CHARS = 600
// About 45 s of speech at ~15 characters per second: the narrated montage cap.
export const HARD_MAX_CHARS = 700
export const FETCH_TIMEOUT_MS = 60000
const DEFAULT_TAIL_SEC = 1.5
const MIN_TOTAL_BEATS = 16
const MAX_TOTAL_BEATS = 96
const TAG_RE = /^[a-z0-9-]{1,32}$/
const ID_RE = /^[A-Za-z0-9_-]{1,80}$/

export class NarrationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'NarrationError'
  }
}

function fail(message) {
  throw new NarrationError(message)
}

// Read the client's narration policy from its brand kit. Missing or bad → non-retryable failure.
export function loadClientPolicy(brandkitDir) {
  const file = join(brandkitDir, 'factory_profile.json')
  let json
  try {
    json = JSON.parse(readFileSync(file, 'utf8'))
  } catch (e) {
    fail(`读不到客户口播规则（品牌包 factory_profile.json）：${e.message}`)
  }
  try {
    return parsePolicy(json)
  } catch (e) {
    fail('客户口播规则不合格：' + e.message)
  }
}

function parseShotPlan(raw, n) {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) fail(`配音稿第 ${n} 行的 shots 必须是 1-8 个镜头`)
  return raw.map((s) => {
    if (!s || typeof s !== 'object' || !Number.isInteger(s.clip) || s.clip < 0) fail(`配音稿第 ${n} 行的镜头编号不对`)
    if (s.startSec !== undefined && !(typeof s.startSec === 'number' && s.startSec >= 0)) fail(`配音稿第 ${n} 行的 startSec 不对`)
    return s.startSec === undefined ? { clip: s.clip } : { clip: s.clip, startSec: s.startSec }
  })
}

function assertNoAdjacentRepeat(clips, label) {
  for (let i = 1; i < clips.length; i++) {
    if (clips[i] === clips[i - 1]) fail(`${label}第 ${i} 和第 ${i + 1} 个镜头是同一条素材，相邻镜头不能重复`)
  }
}

// Validate brief.remotion.narration against the client's policy. No network, no spend.
export function parseNarrationBrief(raw, policy) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('brief.remotion.narration 必须是对象')
  if (raw.profile !== undefined) fail('工单不能自带口播规则：规则只认客户品牌包里的 factory_profile.json')
  if (!Array.isArray(raw.lines) || raw.lines.length === 0 || raw.lines.length > 16) fail('narration.lines 必须是 1-16 行')
  const lines = raw.lines.map((l, i) => {
    const n = i + 1
    if (!l || typeof l !== 'object' || typeof l.text !== 'string') fail(`配音稿第 ${n} 行缺少 text`)
    if (l.clipTag !== undefined && !(typeof l.clipTag === 'string' && TAG_RE.test(l.clipTag))) fail(`配音稿第 ${n} 行的 clipTag 不对`)
    return { text: l.text, clipTag: l.clipTag, shots: parseShotPlan(l.shots, n) }
  })
  let texts
  try {
    texts = readScript(lines.map((l) => l.text).join('\n'))
  } catch (e) {
    fail(e.message)
  }
  if (texts.length !== lines.length) fail('配音稿里有空行')
  texts.forEach((t, i) => { lines[i].text = t })

  const problems = checkScript(policy, texts)
  if (problems.length > 0) fail('配音稿没过客户口播规则：' + problems.join('；'))

  const maxChars = raw.maxChars === undefined ? DEFAULT_MAX_CHARS : raw.maxChars
  if (!Number.isInteger(maxChars) || maxChars < 1 || maxChars > HARD_MAX_CHARS) fail(`narration.maxChars 必须是 1-${HARD_MAX_CHARS} 的整数`)
  const cost = costLine(texts)
  if (cost.characters > maxChars) fail(`配音稿 ${cost.characters} 个字符，超过这单上限 ${maxChars}`)

  const tailSec = raw.tailSec === undefined ? DEFAULT_TAIL_SEC : raw.tailSec
  if (!(typeof tailSec === 'number' && tailSec >= 0 && tailSec <= 6)) fail('narration.tailSec 必须是 0-6 秒')
  const gain = raw.gain === undefined ? 1.8 : raw.gain
  const duckMusicTo = raw.duckMusicTo === undefined ? 0.1 : raw.duckMusicTo
  if (!(typeof gain === 'number' && gain >= 0.5 && gain <= 2)) fail('narration.gain 必须是 0.5-2')
  if (!(typeof duckMusicTo === 'number' && duckMusicTo >= 0.05 && duckMusicTo <= 1)) fail('narration.duckMusicTo 必须是 0.05-1')

  assertNoAdjacentRepeat(lines.flatMap((l) => l.shots.map((s) => s.clip)), '镜头排序里')
  return { lines, texts, policy, characters: cost.characters, maxChars, tailSec, gain, duckMusicTo }
}

// Rough captions before any spend (~0.065 s per character, 0.35 s between lines), used only to
// run the real template checks first. The paid voice is checked again after generation.
export function estimateCaptions(texts) {
  const captions = []
  let t = 0
  for (const text of texts) {
    const end = t + text.length * 0.065
    captions.push({ text, startSec: Math.round(t * 1000) / 1000, endSec: Math.round(end * 1000) / 1000 })
    t = end + 0.35
  }
  return captions
}

// Pure: build montage words, shots and totalBeats from captions and the beat grid.
export function buildNarratedMontage({ plan, captions, beats }) {
  if (!Array.isArray(beats) || beats.length < MIN_TOTAL_BEATS + 1) fail('音乐节拍表太短，放不下配音')
  const lastEnd = captions[captions.length - 1].endSec
  let totalBeats = beats.findIndex((t) => t >= lastEnd + plan.tailSec)
  if (totalBeats === -1) fail(`配音 ${lastEnd} 秒，加上结尾留白超出了音乐节拍表`)
  totalBeats = Math.max(totalBeats, MIN_TOTAL_BEATS)
  if (totalBeats > MAX_TOTAL_BEATS) fail(`配音太长：需要 ${totalBeats} 拍，最多 ${MAX_TOTAL_BEATS} 拍`)

  let snapped
  try {
    snapped = snapCaptionsToBeats(captions, beats, { minCaptionSec: plan.policy.minCaptionSec, totalBeats })
  } catch (e) {
    fail('字幕排不进节拍：' + e.message)
  }
  const words = snapped.map((w, i) => (plan.lines[i].clipTag ? { ...w, clipTag: plan.lines[i].clipTag } : w))

  const shots = []
  words.forEach((w, i) => {
    const spanEnd = i + 1 < words.length ? words[i + 1].at : totalBeats
    const span = spanEnd - w.at
    const planned = plan.lines[i].shots
    if (span < planned.length) fail(`第 ${i + 1} 行配音只占 ${span} 拍，排不下计划的 ${planned.length} 个镜头`)
    const base = Math.floor(span / planned.length)
    let rest = span - base * planned.length
    for (const p of planned) {
      const beatsHere = base + (rest > 0 ? 1 : 0)
      if (rest > 0) rest -= 1
      shots.push({ ...p, beats: beatsHere })
    }
  })
  // The montage schema caps one shot at 16 beats; splitting would put the same clip twice in a row.
  shots.forEach((s, i) => {
    if (s.beats > 16) fail(`第 ${i + 1} 个镜头要撑 ${s.beats} 拍（最多 16 拍）：给那一行配音多排一个镜头`)
  })
  return { words, shots, totalBeats }
}

// Fill montage props from captions. Returns new props (input not mutated).
export function applyNarrationToProps({ props, plan, captions }) {
  if (!Array.isArray(props.beats)) fail('带配音稿的工单必须是 montage 模板并带 beats')
  const built = buildNarratedMontage({ plan, captions, beats: props.beats })
  return {
    ...props,
    words: built.words,
    shots: built.shots,
    totalBeats: built.totalBeats,
    fastBars: [],
    voiceover: { file: NARRATION_FILE, gain: plan.gain, duckMusicTo: plan.duckMusicTo },
  }
}

function planKey(plan) {
  const p = plan.policy
  return createHash('sha256').update(JSON.stringify([plan.texts, p.voiceId, p.modelId, p.voiceSettings])).digest('hex').slice(0, 16)
}

function cachePaths(cacheDir, workOrderId, plan) {
  if (!ID_RE.test(String(workOrderId))) fail('工单号格式不对，不能做配音缓存')
  const dir = join(cacheDir, String(workOrderId), planKey(plan))
  return { dir, mp3: join(dir, 'narration.mp3'), meta: join(dir, 'narration.json') }
}

// Reuse a voice already paid for by an earlier attempt of the same order and script.
function readCache(paths) {
  if (!existsSync(paths.mp3) || !existsSync(paths.meta)) return null
  try {
    const meta = JSON.parse(readFileSync(paths.meta, 'utf8'))
    if (meta.caption_error) return { failed: meta.caption_error }
    if (!Array.isArray(meta.captions) || !meta.receipt) return null
    return { mp3Path: paths.mp3, captions: meta.captions, receipt: { ...meta.receipt, reused_from_cache: true } }
  } catch {
    return null
  }
}

// Call ElevenLabs once (or reuse the cached voice). Returns captions and a receipt (no key in it).
export async function generateNarration({ plan, workOrderId, cacheDir, env = process.env, fetchFn = fetch }) {
  const paths = cachePaths(cacheDir, workOrderId, plan)
  const cached = readCache(paths)
  if (cached?.failed) fail('这份配音之前已经付过钱但时间轴算不出字幕，不再重复生成：' + cached.failed)
  if (cached) return cached

  const apiKey = env.ELEVENLABS_API_KEY
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    fail('缺配音密钥：出片机运行环境里没有 ELEVENLABS_API_KEY，配音没生成，这单不出片')
  }
  const { url, init } = buildRequest({
    apiKey,
    voiceId: plan.policy.voiceId,
    modelId: plan.policy.modelId,
    text: plan.texts.join(' '),
    voiceSettings: plan.policy.voiceSettings,
  })
  let response
  try {
    response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  } catch (e) {
    // A timeout leaves the charge unknown: do not let the server retry and pay again.
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') fail(`配音接口 ${FETCH_TIMEOUT_MS / 1000} 秒没响应，是否已扣额度未知，这单不自动重试`)
    throw new Error('配音接口连不上：' + (e?.message ?? e))
  }
  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const msg = `配音接口返回 ${response.status}：${String(body).slice(0, 200)}`
    // 429 / 5xx: nothing was generated, a later retry is safe.
    if (response.status === 429 || response.status >= 500) throw new Error(msg)
    fail(msg)
  }

  const receipt = {
    tool: 'elevenlabs-voiceover',
    voice_id: plan.policy.voiceId,
    model_id: plan.policy.modelId,
    characters: plan.characters,
    max_chars: plan.maxChars,
    request_id: response.headers?.get?.('request-id') ?? null,
    created_at: new Date().toISOString(),
    billing: 'subscription_quota',
    no_publish: true,
  }
  const paid = `（已用 ${receipt.characters} 个字符，request_id ${receipt.request_id ?? '无'}）`
  let json
  try {
    json = await response.json()
  } catch (e) {
    fail('配音接口返回的内容读不了' + paid + '：' + e.message)
  }
  if (typeof json?.audio_base64 !== 'string' || json.audio_base64.length === 0) fail('配音接口没返回声音' + paid)

  mkdirSync(paths.dir, { recursive: true })
  writeFileSync(paths.mp3, Buffer.from(json.audio_base64, 'base64'))
  let captions = null
  let captionError = null
  try {
    captions = captionsFromAlignment(plan.texts, json.alignment)
  } catch (e) {
    captionError = e.message
  }
  // Always keep the raw alignment next to the paid audio.
  writeFileSync(paths.meta, JSON.stringify({ receipt, captions, caption_error: captionError, alignment: json.alignment ?? null }, null, 2))
  if (captionError !== null) fail('配音时间轴算不出字幕' + paid + '：' + captionError)
  return { mp3Path: paths.mp3, captions, receipt }
}
