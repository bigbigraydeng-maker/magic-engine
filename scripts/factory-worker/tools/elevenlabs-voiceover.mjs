// ElevenLabs voice-over tool for the video factory.
// Reads a narration script, checks it against the client's narration policy,
// and (only with --confirm-spend) calls the ElevenLabs text-to-speech API
// "with timestamps", writes <name>.mp3 + <name>.alignment.json, and turns the
// character alignment into caption timings. Optionally snaps captions onto
// music beats to produce montage `words`.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const CJK_RE = /[\u3400-\u9FFF\uF900-\uFAFF]/;
const VOICE_SETTING_KEYS = ['stability', 'similarity_boost', 'style', 'use_speaker_boost', 'speed'];
const PRICE_RE = /(\$|NZD|AUD|USD|\bpp\b|per person|\bfrom\s+\d)/i;

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Validate the client's narration policy and return a normalized object.
export function parsePolicy(json) {
  if (!json || typeof json !== 'object' || !json.narration || typeof json.narration !== 'object') {
    throw new Error('客户配置缺少 narration 段');
  }
  const n = json.narration;

  if (typeof n.language !== 'string' || n.language.length === 0) {
    throw new Error('narration.language 必须是非空字符串');
  }
  if (typeof n.voice_id !== 'string' || !ID_RE.test(n.voice_id)) {
    throw new Error('narration.voice_id 格式不对（只允许字母、数字、下划线、连字符，1-64 位）');
  }
  if (typeof n.model_id !== 'string' || !ID_RE.test(n.model_id)) {
    throw new Error('narration.model_id 格式不对（只允许字母、数字、下划线、连字符，1-64 位）');
  }
  if (!Array.isArray(n.banned_terms) || !n.banned_terms.every((t) => typeof t === 'string' && t.length > 0)) {
    throw new Error('narration.banned_terms 必须是非空字符串数组');
  }
  if (typeof n.forbid_prices !== 'boolean') {
    throw new Error('narration.forbid_prices 必须是布尔值');
  }
  if (typeof n.min_caption_sec !== 'number' || !(n.min_caption_sec >= 0.5 && n.min_caption_sec <= 10)) {
    throw new Error('narration.min_caption_sec 必须是 0.5 到 10 之间的数字');
  }
  if (n.logo_mode !== 'always' && n.logo_mode !== 'last_beats') {
    throw new Error("narration.logo_mode 只能是 'always' 或 'last_beats'");
  }
  const voiceSettings = n.voice_settings === undefined ? null : n.voice_settings;
  if (voiceSettings !== null) {
    const okSettings =
      typeof voiceSettings === 'object' &&
      !Array.isArray(voiceSettings) &&
      Object.entries(voiceSettings).every(
        ([k, v]) => VOICE_SETTING_KEYS.includes(k) && (typeof v === 'number' || typeof v === 'boolean'),
      );
    if (!okSettings) {
      throw new Error(`narration.voice_settings 只能包含 ${VOICE_SETTING_KEYS.join('/')}，值是数字或布尔`);
    }
  }

  return {
    language: n.language,
    voiceId: n.voice_id,
    modelId: n.model_id,
    bannedTerms: n.banned_terms.slice(),
    forbidPrices: n.forbid_prices,
    minCaptionSec: n.min_caption_sec,
    logoMode: n.logo_mode,
    voiceSettings,
  };
}

// Split the narration script into trimmed non-empty lines.
export function readScript(text) {
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    throw new Error('配音稿是空的');
  }
  lines.forEach((line, i) => {
    if (line.length > 64) {
      throw new Error(`第 ${i + 1} 行超过 64 个字符`);
    }
  });
  return lines;
}

// Check the script against the policy. Returns an array of Chinese problems.
export function checkScript(policy, lines) {
  const problems = [];
  lines.forEach((line, i) => {
    const n = i + 1;
    if (policy.language === 'en' && CJK_RE.test(line)) {
      problems.push(`第 ${n} 行有中文，但这位客户的配音是英文`);
    }
    for (const term of policy.bannedTerms) {
      const re = new RegExp('\\b' + escapeRegExp(term) + '\\b', 'i');
      if (re.test(line)) {
        problems.push(`第 ${n} 行出现禁用词「${term}」`);
      }
    }
    if (policy.forbidPrices && PRICE_RE.test(line)) {
      problems.push(`第 ${n} 行像是在报价格（这位客户的视频不写价格）`);
    }
  });
  return problems;
}

// Build the fetch request for the ElevenLabs "with timestamps" endpoint.
export function buildRequest({ apiKey, voiceId, modelId, text, voiceSettings = null }) {
  if (!apiKey) {
    throw new Error('缺少 ElevenLabs API key');
  }
  const url =
    'https://api.elevenlabs.io/v1/text-to-speech/' +
    encodeURIComponent(voiceId) +
    '/with-timestamps?output_format=mp3_44100_128';
  const init = {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(
      voiceSettings === null
        ? { text, model_id: modelId }
        : { text, model_id: modelId, voice_settings: voiceSettings },
    ),
  };
  return { url, init };
}

function round3(x) {
  return Math.round(x * 1000) / 1000;
}

// Turn the character alignment into per-line caption timings.
export function captionsFromAlignment(lines, alignment) {
  const { characters, character_start_times_seconds, character_end_times_seconds } = alignment || {};
  if (
    !Array.isArray(characters) ||
    !Array.isArray(character_start_times_seconds) ||
    !Array.isArray(character_end_times_seconds) ||
    characters.length !== character_start_times_seconds.length ||
    characters.length !== character_end_times_seconds.length
  ) {
    throw new Error('配音时间轴和稿子对不上');
  }
  const joined = lines.join(' ');
  if (characters.join('') !== joined) {
    throw new Error('配音时间轴和稿子对不上');
  }

  const captions = [];
  let offset = 0;
  for (const line of lines) {
    const start = offset;
    const end = offset + line.length; // exclusive
    const startSec = round3(character_start_times_seconds[start]);
    const endSec = round3(character_end_times_seconds[end - 1]);
    captions.push({ text: line, startSec, endSec });
    offset += line.length + 1; // skip the joining space
  }
  return captions;
}

// Snap captions onto music beats to produce montage `words`.
export function snapCaptionsToBeats(captions, beats, { minCaptionSec, totalBeats }) {
  // Natural start beat for each caption: last beat whose time <= startSec (min 0).
  const naturalAt = captions.map((c) => {
    let idx = 0;
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] <= c.startSec) idx = i;
      else break;
    }
    return idx;
  });

  const words = [];
  let prevEnd = 0;
  for (let k = 0; k < captions.length; k++) {
    const c = captions[k];
    const at = k === 0 ? 0 : naturalAt[k];

    // Smallest beat index whose time >= endSec.
    let end = beats.length - 1;
    for (let i = 0; i < beats.length; i++) {
      if (beats[i] >= c.endSec) {
        end = i;
        break;
      }
    }
    // Extend until the caption lasts at least minCaptionSec.
    while (end < beats.length - 1 && beats[end] - beats[at] < minCaptionSec) {
      end += 1;
    }

    // Clip so it never passes the next word's natural `at` nor totalBeats.
    const nextAt = k + 1 < captions.length ? naturalAt[k + 1] : Infinity;
    if (end > nextAt) end = nextAt;
    if (end > totalBeats) end = totalBeats;

    let count = end - at;
    if (count < 1) {
      throw new Error(`第 ${k + 1} 条字幕放不下：和下一条重叠了`);
    }
    if (count > 16) count = 16;

    // Overlap check against the previous word.
    if (at < prevEnd) {
      throw new Error(`第 ${k + 1} 条字幕放不下：和下一条重叠了`);
    }

    words.push({ at, beats: count, text: c.text, bg: 'black', rot: 0 });
    prevEnd = at + count;
  }
  return words;
}

// Cost note for the voice-over step.
export function costLine(lines) {
  const characters = lines.join(' ').length;
  return {
    characters,
    note: `本次配音 ${characters} 个字符，按订阅额度计，不另收费`,
  };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--confirm-spend') {
      out.confirmSpend = true;
    } else if (a.startsWith('--')) {
      const key = a.slice(2);
      const val = argv[i + 1];
      if (val === undefined || val.startsWith('--')) {
        throw new Error(`参数 ${a} 缺少值`);
      }
      out[key] = val;
      i += 1;
    } else {
      throw new Error(`无法识别的参数：${a}`);
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const scriptPath = args.script;
  const profilePath = args.profile;
  const outDir = args['out-dir'];
  const name = args.name;

  if (!scriptPath || !profilePath || !outDir || !name) {
    console.error('用法：node elevenlabs-voiceover.mjs --script <txt> --profile <factory_profile.json> --out-dir <dir> --name <slug> [--beats <beats.json> --total-beats <n>] [--from-alignment <file>] [--confirm-spend]');
    process.exit(1);
  }
  if (!/^[a-z0-9-]{1,40}$/.test(name)) {
    console.error('--name 只能是小写字母、数字、连字符，1-40 位');
    process.exit(1);
  }

  const profileJson = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
  const policy = parsePolicy(profileJson);

  const scriptText = fs.readFileSync(scriptPath, 'utf8');
  const lines = readScript(scriptText);

  const problems = checkScript(policy, lines);
  if (problems.length > 0) {
    for (const p of problems) console.error(p);
    process.exit(3);
  }

  if (args['from-alignment']) {
    // Re-snap captions from an earlier, already paid voice-over. No network, no spend.
    const saved = JSON.parse(fs.readFileSync(args['from-alignment'], 'utf8'));
    if (!Array.isArray(saved.captions)) {
      console.error('这份时间轴文件里没有 captions');
      process.exit(3);
    }
    printWords(args, saved.captions, policy);
    return;
  }

  const cost = costLine(lines);
  console.log(cost.note);
  console.log(`voice_id: ${policy.voiceId}`);
  console.log(`model_id: ${policy.modelId}`);

  if (!args.confirmSpend) {
    console.log('演练模式：没有调用配音接口，没有花额度。确认要生成，加 --confirm-spend');
    process.exit(0);
  }

  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) {
    console.error('缺少环境变量 ELEVENLABS_API_KEY');
    process.exit(2);
  }

  const mp3Path = path.join(outDir, `${name}.mp3`);
  const alignmentPath = path.join(outDir, `${name}.alignment.json`);
  if (fs.existsSync(mp3Path) || fs.existsSync(alignmentPath)) {
    console.error(`输出文件已存在，拒绝覆盖：${mp3Path} 或 ${alignmentPath}`);
    process.exit(2);
  }

  const text = lines.join(' ');
  const { url, init } = buildRequest({
    apiKey,
    voiceId: policy.voiceId,
    modelId: policy.modelId,
    text,
    voiceSettings: policy.voiceSettings,
  });

  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await response.text();
    console.error(`配音接口返回 ${response.status}：${body.slice(0, 300)}`);
    process.exit(5);
  }

  const json = await response.json();
  const mp3 = Buffer.from(json.audio_base64, 'base64');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(mp3Path, mp3);

  let captions = null;
  let captionError = null;
  try {
    captions = captionsFromAlignment(lines, json.alignment);
  } catch (e) {
    captionError = e.message;
  }

  const receipt = {
    tool: 'elevenlabs-voiceover',
    voice_id: policy.voiceId,
    model_id: policy.modelId,
    characters: cost.characters,
    request_id: response.headers.get('request-id'),
    created_at: new Date().toISOString(),
    no_publish: true,
  };
  // Always keep the raw alignment: the audio is already paid for.
  fs.writeFileSync(
    alignmentPath,
    JSON.stringify({ receipt, captions, caption_error: captionError, alignment: json.alignment }, null, 2),
  );

  console.log(`已写入：${mp3Path}`);
  console.log(`已写入：${alignmentPath}`);
  if (captionError !== null) {
    console.error(`字幕时间轴没算出来：${captionError}（原始时间轴已保存）`);
    process.exit(6);
  }
  printWords(args, captions, policy);
}

// Print montage words when --beats is given.
function printWords(args, captions, policy) {
  if (!args.beats) return;
  const beats = JSON.parse(fs.readFileSync(args.beats, 'utf8'));
  const totalBeats = Number(args['total-beats']);
  if (!Number.isFinite(totalBeats)) {
    console.error('--beats 需要同时提供 --total-beats');
    process.exit(1);
  }
  const words = snapCaptionsToBeats(captions, beats, {
    minCaptionSec: policy.minCaptionSec,
    totalBeats,
  });
  console.log('montage words:');
  console.log(JSON.stringify(words, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
