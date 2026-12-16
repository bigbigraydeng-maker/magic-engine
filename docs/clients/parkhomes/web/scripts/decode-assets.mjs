// Restores binary assets (images, short videos) that are stored in git as base64 text
// under web/assets-b64/. Each file <path>.b64 (or <path>.b64.001, .002 ... chunks) decodes
// to public/<path>. Runs automatically before `npm run build` / `npm run dev`.
// Why: these assets were added through a text-only commit path (no git binary push was
// available). Safe to replace by real binaries in public/ later; real files win and this
// script then simply overwrites them with identical bytes or is a no-op if the folder is gone.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'assets-b64');
if (!existsSync(src)) process.exit(0);

const groups = new Map();
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) { walk(full); continue; }
    const m = name.match(/^(.*)\.b64(?:\.(\d{3}))?$/);
    if (!m) continue;
    const key = join(dirname(full), m[1]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ full, part: m[2] ? Number(m[2]) : 0 });
  }
})(src);

let n = 0;
for (const [key, parts] of groups) {
  parts.sort((a, b) => a.part - b.part);
  const b64 = parts.map((p) => readFileSync(p.full, 'utf8').replace(/\s+/g, '')).join('');
  const out = join(root, 'public', relative(src, key));
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(b64, 'base64'));
  n++;
}
console.log(`decode-assets: restored ${n} file(s) from assets-b64/`);
