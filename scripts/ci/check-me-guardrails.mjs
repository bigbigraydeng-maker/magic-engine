/**
 * ME guardrails: three hard checks for mistakes AI keeps repeating.
 *
 *   1. old-vi-color    a retired ME brand hex colour in newly added frontend code
 *   2. hidden-geo      a hidden block used to stuff SEO / GEO text
 *   3. prod-identifier a production identifier or secret-shaped token in the diff
 *
 * Offline and cheap: it reads only `git diff --unified=0` for the pull request
 * (added lines), never the whole repository, so history is not re-judged.
 * No network, no install step beyond node itself.
 *
 * This file must never contain a real production value. Banned colours are
 * assembled from fragments so this source does not match its own rule, and
 * secret shapes are regular expressions, not samples.
 *
 * Escape hatch for a deliberate exception: put `me-guardrails-allow: <reason>`
 * on the same added line (comment). Use it sparingly; the reason is reviewed.
 *
 * Usage:
 *   BASE_SHA=<sha> HEAD_SHA=<sha> node scripts/ci/check-me-guardrails.mjs
 *   node scripts/ci/check-me-guardrails.mjs --all     # report-only scan of tracked files
 */

import { appendFileSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

export const ALLOW_MARKER = 'me-guardrails-allow'

/**
 * Retired ME VI colours (the 2026 VI is #F9BE00 / #000000 / #FFFFFF / #F5F6F7).
 * Fragments keep this file from matching itself.
 */
const OLD_VI_HEX = ['FBF8' + 'F3', 'C491' + '2E', 'EBCB' + '8B', 'EAE6' + 'DF']
const OLD_VI_RE = new RegExp(`#(?:${OLD_VI_HEX.join('|')})(?![0-9a-fA-F])`, 'i')

const FRONTEND_EXT = /\.(?:tsx?|jsx?|mjs|cjs|css|scss|html?|vue|mdx)$/i
const TEST_PATH = /(?:^|\/)(?:__tests__|__mocks__|fixtures?)\/|\.(?:test|spec)\.[a-z]+$/i
const SKIP_ALL_PATH =
  /(?:^|\/)(?:node_modules|\.next|\.guard-main|\.from-main|\.from-pr|dist|build)\/|(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$|\.(?:png|jpe?g|gif|webp|avif|ico|pdf|mp4|mov|woff2?|ttf|otf|zip|gz|map)$/i
/** Files that define the old tokens on purpose (the Tailwind palette itself). */
const OLD_VI_DEFINITION_FILES = new Set(['tailwind.config.ts', 'tailwind.config.js'])

const HIDDEN_SIGNALS = [
  /display\s*:\s*["']?none/i,
  /visibility\s*:\s*["']?hidden/i,
  /opacity\s*:\s*0(?![.\d])/i,
  /(?:^|[\s"'`:])opacity-0(?![\w-])/,
  /(?:^|[\s"'`])sr-only(?![\w-])/,
  /(?:left|top|text-indent)\s*:\s*-\d{3,}/i,
  /font-size\s*:\s*0(?![.\d%a-z])/i,
  /<[a-z][^>]*\shidden(?:\s|>|=|$)/i,
]

/** A hidden block counts only when something names it as SEO / GEO text. */
const GEO_NAME_SIGNALS = [
  /(?:class(?:Name)?|id|data-[\w-]+)\s*=\s*\{?\s*["'`](?:[^"'`]*[^a-z0-9"'`])?(?:geo|seo)(?:[^a-z0-9]|$)/i,
  /(?:^|[\s,>])[.#][\w-]*(?:^|[-_])(?:geo|seo)(?:[-_][\w-]*)?\s*[{,]/i,
  /(?:geo|seo)[-_](?:block|text|content|keywords?|hidden|stuff\w*)/i,
  /hidden[-_](?:geo|seo)/i,
  /(?:^|[\s<])data-(?:geo|seo)(?:[-=\s>]|$)/i,
  /\b(?:geo|seo)(?:Block|Text|Content|Keywords?|Hidden)\b/,
]
const GEO_WINDOW = 8

const PLACEHOLDER_WORDS = /x{4,}|your|example|placeholder|dummy|fake|mock|sample|redacted|changeme|test|\*{3}|\.{3}|0{6,}|1234|abcd/i

/** @typedef {{ file: string, line: number, text: string }} AddedLine */
/** @typedef {{ rule: string, file: string, line: number, message: string }} Finding */

function distinctChars(value) {
  return new Set(value.toLowerCase()).size
}

/** Placeholders and masked samples are fine; a realistic value is not. */
export function looksLikePlaceholder(value) {
  return PLACEHOLDER_WORDS.test(value) || distinctChars(value) <= 3
}

/**
 * Parse `git diff --unified=0` output into the added lines only.
 * @param {string} diff
 * @returns {AddedLine[]}
 */
export function parseAddedLines(diff) {
  /** @type {AddedLine[]} */
  const added = []
  let file = ''
  let line = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      const target = raw.slice(4).replace(/^"|"$/g, '')
      file = target === '/dev/null' ? '' : target.replace(/^b\//, '')
      continue
    }
    if (raw.startsWith('--- ') || raw.startsWith('diff --git') || raw.startsWith('index ')) continue
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
    if (hunk) {
      line = Number(hunk[1])
      continue
    }
    if (!file) continue
    if (raw.startsWith('+')) {
      added.push({ file, line, text: raw.slice(1) })
      line += 1
    }
  }
  return added
}

function oldViFindings(lines) {
  /** @type {Finding[]} */
  const out = []
  for (const item of lines) {
    if (!FRONTEND_EXT.test(item.file) || SKIP_ALL_PATH.test(item.file)) continue
    if (OLD_VI_DEFINITION_FILES.has(item.file) || TEST_PATH.test(item.file)) continue
    if (item.file.startsWith('docs/') || item.text.includes(ALLOW_MARKER)) continue
    const hit = OLD_VI_RE.exec(item.text)
    if (!hit) continue
    out.push({
      rule: 'old-vi-color',
      file: item.file,
      line: item.line,
      message: `新增代码用了旧 ME VI 色值 ${hit[0]}。请改用 2026 新 ME VI：#F9BE00 / #000000 / #FFFFFF / #F5F6F7（后台页面用 me-* 色板类名，不写色值）。确有例外时在同一行加注释 ${ALLOW_MARKER}: 原因。`,
    })
  }
  return out
}

function hiddenGeoFindings(lines) {
  /** @type {Finding[]} */
  const out = []
  /** @type {Map<string, AddedLine[]>} */
  const byFile = new Map()
  for (const item of lines) {
    if (!FRONTEND_EXT.test(item.file) || SKIP_ALL_PATH.test(item.file)) continue
    if (item.file.startsWith('docs/') || TEST_PATH.test(item.file)) continue
    if (item.text.includes(ALLOW_MARKER)) continue
    const list = byFile.get(item.file) ?? []
    list.push(item)
    byFile.set(item.file, list)
  }
  for (const [file, list] of byFile) {
    const hidden = list.filter((item) => HIDDEN_SIGNALS.some((re) => re.test(item.text)))
    const named = list.filter((item) => GEO_NAME_SIGNALS.some((re) => re.test(item.text)))
    for (const h of hidden) {
      if (!named.some((n) => Math.abs(n.line - h.line) <= GEO_WINDOW)) continue
      out.push({
        rule: 'hidden-geo',
        file,
        line: h.line,
        message:
          '新增代码里有被隐藏的 SEO/GEO 文字块（隐藏样式旁边出现 geo/seo 命名）。堆隐形关键词会被搜索引擎降权，AI 可见度要靠页面上看得见的内容。正常的折叠组件和无障碍文字（sr-only 读屏文案）不受影响；确有例外时加注释 ' +
          `${ALLOW_MARKER}: 原因。`,
      })
    }
  }
  return out
}

const SUPABASE_REF_RES = [
  /(?<![a-z0-9])(?:db\.)?([a-z0-9]{20})\.supabase\.(?:co|in)\b/gi,
  /project[_-]?ref["']?\s*[=:]\s*["']?([a-z0-9]{20})(?![a-z0-9])/gi,
]
const ACT_ID_RE = /\bact_(\d{8,})\b/g
const SECRET_SHAPES = [
  { name: 'me_live_ 密钥', re: /(?<![A-Za-z0-9_])me_live_([A-Za-z0-9]{8,})/g, mixed: false },
  { name: 'GitHub ghp_ 令牌', re: /(?<![A-Za-z0-9_])ghp_([A-Za-z0-9]{30,})/g, mixed: false },
  { name: 'Supabase sbp_ 令牌', re: /(?<![A-Za-z0-9_])sbp_([A-Za-z0-9]{20,})/g, mixed: false },
  { name: 'sk- 开头的 API 密钥', re: /(?<![A-Za-z0-9_-])sk-((?:proj-|ant-)?[A-Za-z0-9_-]{20,})/g, mixed: true },
]

function isSequentialDigits(digits) {
  return '01234567890123456789'.includes(digits) || '98765432109876543210'.includes(digits)
}

function identifierFindings(lines) {
  /** @type {Finding[]} */
  const out = []
  const push = (item, what) =>
    out.push({
      rule: 'prod-identifier',
      file: item.file,
      line: item.line,
      message: `新增内容里有疑似真实的${what}。公开仓库不放生产编号和密钥：改成占位符（如 XXXX 或 your-...），真实值放环境变量。确有例外时加注释 ${ALLOW_MARKER}: 原因。`,
    })
  for (const item of lines) {
    if (SKIP_ALL_PATH.test(item.file) || item.text.includes(ALLOW_MARKER)) continue
    for (const re of SUPABASE_REF_RES) {
      for (const m of item.text.matchAll(re)) {
        if (!looksLikePlaceholder(m[1])) push(item, 'Supabase 生产项目编号')
      }
    }
    for (const m of item.text.matchAll(ACT_ID_RE)) {
      if (distinctChars(m[1]) > 2 && !isSequentialDigits(m[1])) push(item, 'Meta 广告账户编号（act_ 开头）')
    }
    for (const shape of SECRET_SHAPES) {
      for (const m of item.text.matchAll(shape.re)) {
        const body = m[1]
        if (looksLikePlaceholder(body)) continue
        if (shape.mixed && !(/\d/.test(body) && /[A-Za-z]/.test(body))) continue
        push(item, shape.name)
      }
    }
  }
  return out
}

/**
 * @param {AddedLine[]} lines
 * @returns {Finding[]}
 */
export function scanAddedLines(lines) {
  return [...oldViFindings(lines), ...hiddenGeoFindings(lines), ...identifierFindings(lines)]
}

function git(args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

function readDiffLines(env) {
  const base = env.BASE_SHA ?? ''
  const head = env.HEAD_SHA ?? ''
  if (!/^[0-9a-f]{7,40}$/i.test(base) || !/^[0-9a-f]{7,40}$/i.test(head)) {
    throw new Error('BASE_SHA and HEAD_SHA are required (hex commit ids)')
  }
  return parseAddedLines(git(['diff', '--unified=0', '--no-color', '--no-ext-diff', '--diff-filter=AMR', `${base}...${head}`]))
}

function readAllLines() {
  const files = git(['ls-files']).split('\n').filter(Boolean)
  /** @type {AddedLine[]} */
  const lines = []
  for (const file of files) {
    if (SKIP_ALL_PATH.test(file)) continue
    let text
    try {
      text = readFileSync(file, 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    text.split('\n').forEach((line, i) => lines.push({ file, line: i + 1, text: line }))
  }
  return lines
}

function writeSummary(findings) {
  const path = process.env.GITHUB_STEP_SUMMARY
  if (!path) return
  const rows = ['## ME guardrails', '']
  if (findings.length === 0) rows.push('新增代码里没有发现违规。')
  for (const f of findings) rows.push(`- [${f.rule}] ${f.file}:${f.line} — ${f.message}`)
  appendFileSync(path, `${rows.join('\n')}\n`)
}

function main() {
  const all = process.argv.includes('--all')
  const lines = all ? readAllLines() : readDiffLines(process.env)
  const findings = scanAddedLines(lines)
  for (const f of findings) {
    const text = `[${f.rule}] ${f.message}`
    console.log(all ? `${f.file}:${f.line} ${text}` : `::error file=${f.file},line=${f.line}::${text}`)
  }
  const counts = findings.reduce((acc, f) => ({ ...acc, [f.rule]: (acc[f.rule] ?? 0) + 1 }), {})
  console.log(`scanned ${lines.length} ${all ? 'tracked' : 'added'} lines, ${findings.length} finding(s) ${JSON.stringify(counts)}`)
  if (!all) writeSummary(findings)
  if (all) return
  if (findings.length > 0) process.exitCode = 1
}

if (import.meta.url === `file://${process.argv[1]}`) main()
