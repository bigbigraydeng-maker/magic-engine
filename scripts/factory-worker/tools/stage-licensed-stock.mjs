// stage-licensed-stock.mjs
// The only door for licensed stock VIDEO (Pexels/Pixabay/etc.) into a client's
// render asset folder (<client>/remotion-assets/). It COPIES the original
// (never moves or renames it), writes a provenance sidecar next to the copy,
// and prints a montage clip entry.
//
// Stock footage is atmosphere only: it can never back a real price claim.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SOURCES = ['pexels', 'pixabay', 'unsplash', 'mixkit', 'other'];
const KINDS = ['aerial', 'street', 'person', 'detail'];
const ALLOWED_EXTS = ['.mp4', '.mov', '.webm'];
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,60}$/;
const TAG_RE = /^[a-z0-9-]{1,24}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------------------------------------------------------------------------
// Pure functions
// ---------------------------------------------------------------------------

/**
 * Validate and normalize a provenance record.
 * Throws a Chinese error naming the offending field on any problem.
 */
export function validateProvenance(p) {
  if (!p || typeof p !== 'object') {
    throw new Error('provenance 必须是对象');
  }

  if (!SOURCES.includes(p.source)) {
    throw new Error(`source 非法：${String(p.source)}（应为 ${SOURCES.join(' / ')}）`);
  }

  if (typeof p.source_id !== 'string' || p.source_id.length === 0) {
    throw new Error('source_id 必须是非空字符串');
  }
  if (p.source_id.length > 64) {
    throw new Error('source_id 长度不能超过 64');
  }

  if (typeof p.source_url !== 'string' || !p.source_url.startsWith('https://')) {
    throw new Error('source_url 必须以 https:// 开头');
  }
  if (typeof p.license_url !== 'string' || !p.license_url.startsWith('https://')) {
    throw new Error('license_url 必须以 https:// 开头');
  }

  if (typeof p.author !== 'string' || p.author.length === 0) {
    throw new Error('author 必须是非空字符串');
  }
  if (p.author.length > 120) {
    throw new Error('author 长度不能超过 120');
  }

  if (typeof p.license !== 'string' || p.license.length === 0) {
    throw new Error('license 必须是非空字符串');
  }
  if (p.license.length > 80) {
    throw new Error('license 长度不能超过 80');
  }
  if (/\bBY-SA\b|share ?alike/i.test(p.license)) {
    throw new Error('署名-相同方式共享（BY-SA）授权会传染到成片，不收');
  }
  if (/\bNC\b|non-?commercial/i.test(p.license)) {
    throw new Error('非商用授权不能用于客户广告和社媒，不收');
  }

  if (typeof p.license_checked_at !== 'string' || !DATE_RE.test(p.license_checked_at)) {
    throw new Error('license_checked_at 必须是 YYYY-MM-DD 格式的日期字符串');
  }
  // Reject impossible dates like 2024-13-40.
  const [y, m, d] = p.license_checked_at.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    throw new Error('license_checked_at 不是合法日期');
  }

  if (typeof p.attribution_required !== 'boolean') {
    throw new Error('attribution_required 必须是布尔值');
  }
  if (typeof p.place_verified !== 'boolean') {
    throw new Error('place_verified 必须是布尔值');
  }

  return {
    source: p.source,
    source_id: p.source_id,
    source_url: p.source_url,
    license_url: p.license_url,
    author: p.author,
    license: p.license,
    license_checked_at: p.license_checked_at,
    attribution_required: p.attribution_required,
    place_verified: p.place_verified,
    track: 'licensed_stock',
    price_endorsement: false,
  };
}

/**
 * Compute destination paths for a staged stock clip.
 * The extension is taken from srcPath and must be .mp4/.mov/.webm.
 */
export function planStage({ srcPath, assetLibDir, name }) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    throw new Error(
      'name 必须匹配 /^[a-z0-9][a-z0-9_-]{0,60}$/（小写字母、数字、下划线、连字符）',
    );
  }
  if (typeof srcPath !== 'string' || srcPath.length === 0) {
    throw new Error('srcPath 必须是非空字符串');
  }
  if (typeof assetLibDir !== 'string' || assetLibDir.length === 0) {
    throw new Error('assetLibDir 必须是非空字符串');
  }

  const ext = extname(srcPath).toLowerCase();
  if (!ALLOWED_EXTS.includes(ext)) {
    throw new Error(`不支持的扩展名：${ext || '(无)'}（只收 ${ALLOWED_EXTS.join(' / ')}）`);
  }

  const destRel = 'stock/' + name + ext;
  const destAbs = join(assetLibDir, 'stock', name + ext);
  const sidecarAbs = destAbs + '.provenance.json';

  return { destRel, destAbs, sidecarAbs };
}

/**
 * Convert a duration in seconds to a frame count at the given fps.
 * Clamped to a maximum of 900 frames; throws if shorter than 30 frames.
 */
export function lenFramesFrom(durationSec, fps = 30) {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('durationSec 必须是正数');
  }
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    throw new Error('fps 必须是正数');
  }
  const raw = Math.floor(durationSec * fps);
  if (raw < 30) {
    throw new Error(`素材太短：${raw} 帧（至少 30 帧）`);
  }
  return Math.min(raw, 900);
}

/**
 * Build a montage clip entry for the staged stock clip.
 */
export function clipEntry({ destRel, tag, kind, lenFrames }) {
  if (typeof destRel !== 'string' || destRel.length === 0) {
    throw new Error('destRel 必须是非空字符串');
  }
  if (typeof tag !== 'string' || !TAG_RE.test(tag)) {
    throw new Error('tag 必须匹配 /^[a-z0-9-]{1,24}$/');
  }
  if (!KINDS.includes(kind)) {
    throw new Error(`kind 非法：${String(kind)}（应为 ${KINDS.join(' / ')}）`);
  }
  if (typeof lenFrames !== 'number' || !Number.isInteger(lenFrames) || lenFrames <= 0) {
    throw new Error('lenFrames 必须是正整数');
  }
  return { file: destRel, tag, kind, source: 'stock', lenFrames };
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) {
      throw new Error(`无法识别的参数：${a}`);
    }
    const key = a.slice(2);
    const val = argv[i + 1];
    if (val === undefined || val.startsWith('--')) {
      throw new Error(`参数 --${key} 缺少值`);
    }
    out[key] = val;
    i++;
  }
  return out;
}

function requireArg(args, key) {
  const v = args[key];
  if (typeof v !== 'string' || v.length === 0) {
    throw new Error(`缺少参数 --${key}`);
  }
  return v;
}

function sha256File(path) {
  const buf = readFileSync(path);
  return createHash('sha256').update(buf).digest('hex');
}

function tildePath(absPath) {
  const home = process.env.HOME;
  if (home && absPath.startsWith(home)) {
    return '~' + absPath.slice(home.length);
  }
  return absPath;
}

function probeDurationSec(src) {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src],
    { encoding: 'utf8' },
  ).trim();
  const n = Number(out);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`ffprobe 无法读取时长：${out}`);
  }
  return n;
}

function main() {
  const args = parseArgs(process.argv.slice(2));

  const srcArg = requireArg(args, 'src');
  const assetLibArg = requireArg(args, 'asset-lib');
  const name = requireArg(args, 'name');
  const tag = requireArg(args, 'tag');
  const kind = requireArg(args, 'kind');
  const provArg = requireArg(args, 'provenance');

  const srcPath = isAbsolute(srcArg) ? srcArg : resolve(process.cwd(), srcArg);
  const assetLibDir = isAbsolute(assetLibArg) ? assetLibArg : resolve(process.cwd(), assetLibArg);
  const provPath = isAbsolute(provArg) ? provArg : resolve(process.cwd(), provArg);

  if (!existsSync(assetLibDir) || !statSync(assetLibDir).isDirectory()) {
    console.error(`--asset-lib 目录不存在：${assetLibDir}`);
    process.exit(2);
  }
  if (!existsSync(srcPath) || !statSync(srcPath).isFile()) {
    console.error(`--src 不是文件：${srcPath}`);
    process.exit(2);
  }

  const rawProv = JSON.parse(readFileSync(provPath, 'utf8'));
  const provenance = validateProvenance(rawProv);

  const { destRel, destAbs, sidecarAbs } = planStage({ srcPath, assetLibDir, name });

  if (existsSync(destAbs)) {
    console.error(`目标已存在，拒绝覆盖：${destAbs}`);
    process.exit(2);
  }
  if (existsSync(sidecarAbs)) {
    console.error(`sidecar 已存在，拒绝覆盖：${sidecarAbs}`);
    process.exit(2);
  }

  const durationSec = probeDurationSec(srcPath);
  const lenFrames = lenFramesFrom(durationSec);
  // Validate tag/kind before touching the asset folder.
  const entry = clipEntry({ destRel, tag, kind, lenFrames });

  mkdirSync(dirname(destAbs), { recursive: true });
  copyFileSync(srcPath, destAbs, constants.COPYFILE_EXCL);

  const sha256 = sha256File(destAbs);

  const sidecar = {
    ...provenance,
    origin_path: tildePath(srcPath),
    sha256,
    staged_at: new Date().toISOString(),
    file: destRel,
  };
  writeFileSync(sidecarAbs, JSON.stringify(sidecar, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(entry));
  console.log('提醒：图库画面只当氛围，不给真实价格背书；place_verified=false 时不要配具体地名字幕');
}

// Only run the CLI when invoked directly.
const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  try {
    main();
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  }
}
