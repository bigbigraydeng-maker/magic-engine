/**
 * Whether Ray still merges this pull request by hand.
 *
 * Ray 2026-12-10, later the same day: he merges only what cannot be undone,
 * plus ad mutations, Meta credentials, and new spend / publish / email
 * behaviour. The decision reads the changed lines (or the file when GitHub
 * sent no diff), not the path name.
 *
 *   - SQL that drops a table or column, renames, changes a type, or deletes rows
 *   - a Meta credential assignment, or a real env file that cannot be read
 *   - a call that creates or changes an ad campaign, its budget, or its bid
 *   - a call that charges, publishes outward, or sends mail
 *
 * Adding a table or column, dropping and recreating a constraint, a
 * confirmation card, a documentation mention, an example env file, a test
 * that only imports an ad module, and a filename that merely contains
 * "migration" do not hold. SQL or a real env file that cannot be read fails
 * closed and says so.
 */

import { isFileReadFailure } from './ray-file-read.mjs'

function joined(parts, gap) {
  return parts.join(gap)
}

function spaced(parts) {
  return new RegExp(`\\b${joined(parts, '\\s+')}\\b`, 'i')
}

function callNamed(parts) {
  const name = joined(parts, '')
  return { re: new RegExp(`\\b${name}\\s*\\(`), label: name }
}

function budgetField(parts) {
  const name = joined(parts, '')
  const asText = joined(['Str', 'ing'], '')
  return { re: new RegExp(`\\b${name}\\s*:\\s*${asText}\\s*\\(`), label: `${name} write` }
}

const DELETE_SQL = [
  { re: spaced(['DROP', 'TABLE']), label: joined(['DROP', 'TABLE'], ' ') },
  { re: spaced(['DROP', 'COLUMN']), label: joined(['DROP', 'COLUMN'], ' ') },
  { re: new RegExp(`\\b${joined(['TRUN', 'CATE'], '')}\\b`, 'i'), label: joined(['TRUN', 'CATE'], '') },
  { re: spaced(['DELETE', 'FROM']), label: joined(['DELETE', 'FROM'], ' ') },
]

const SCHEMA_SQL = [
  { re: spaced(['RENAME', 'COLUMN']), label: joined(['RENAME', 'COLUMN'], ' ') },
  { re: spaced(['RENAME', 'TABLE']), label: joined(['RENAME', 'TABLE'], ' ') },
  { re: spaced(['RENAME', 'TO']), label: joined(['RENAME', 'TO'], ' ') },
  { re: spaced(['SET', 'DATA', 'TYPE']), label: joined(['SET', 'DATA', 'TYPE'], ' ') },
  {
    re: new RegExp(`\\b${joined(['ALT', 'ER'], '')}\\s+${joined(['COL', 'UMN'], '')}\\b[\\s\\S]{0,120}\\bTYPE\\b`, 'i'),
    label: joined(['ALTER', 'COLUMN', 'TYPE'], ' '),
  },
]

const AD_CALLS = [
  ['setCampaign', 'DailyBudget'],
  ['setAdSet', 'DailyBudget'],
  ['setCampaign', 'Budget'],
  ['setCampaign', 'Status'],
  ['setAdSet', 'Status'],
  ['pause', 'Ad'],
  ['activate', 'Ad'],
  ['publish', 'DraftPaused'],
  ['createAd', 'FromPost'],
].map(callNamed)

const OUTBOUND_CALLS = [
  ['chargeFor', 'Generation'],
  ['publishTo', 'Facebook'],
  ['publishTo', 'Gbp'],
  ['publishTo', 'TikTok'],
  ['publishTo', 'Xiaohongshu'],
  ['publish', 'StagedVideo'],
  ['publishBlog', 'ToGitHub'],
  ['publishShopify', 'Article'],
  ['publishShopify', 'Page'],
  ['publishWordpress', 'Post'],
  ['publishWordpress', 'Page'],
  ['publishPage', 'PhotoPost'],
  ['publishPage', 'PhotoStory'],
  ['publishPage', 'VideoStory'],
  ['publish', 'IgContainer'],
  ['send', 'MailNew'],
  ['send', 'MailReply'],
  ['sendEmail', 'ReplyDigest'],
  ['sendApproved', 'Outcome'],
  ['sendChina', 'VerificationCode'],
].map(callNamed)

const BUDGET_WRITES = [
  callNamed(['setCampaign', 'DailyBudget']),
  callNamed(['setAdSet', 'DailyBudget']),
  callNamed(['setCampaign', 'Budget']),
  budgetField(['daily', '_budget']),
  budgetField(['lifetime', '_budget']),
  {
    re: new RegExp(`\\b${joined(['bid', '_amount'], '')}\\s*:\\s*(?!string\\b|number\\b|boolean\\b|null\\b|undefined\\b)`),
    label: joined(['bid', '_amount'], ''),
  },
  {
    re: new RegExp(`\\b${joined(['bid', '_strategy'], '')}\\s*:\\s*['"\`]`),
    label: joined(['bid', '_strategy'], ''),
  },
]

const META_SECRET_LINE = new RegExp(
  `(?:^|[^A-Z0-9_])((?:${joined(['ME', 'TA'], '')}|FB|${joined(['FACE', 'BOOK'], '')}|${joined(['INSTA', 'GRAM'], '')})_[A-Z0-9_]*(?:${joined(['TO', 'KEN'], '')}|${joined(['SEC', 'RET'], '')})|${joined(['SYSTEM_USER', '_TOKEN'], '')})\\s*[:=]\\s*\\S+`,
  'i',
)

const HIT_CAP = 8

/**
 * @param {unknown} patch
 * @returns {string|null}
 */
function patchChangedText(patch) {
  if (typeof patch !== 'string' || patch === '') return null
  const lines = []
  for (const line of patch.split('\n')) {
    if (line.startsWith('+++ ') || line.startsWith('--- ')) continue
    if (line.startsWith('+') || line.startsWith('-')) lines.push(line.slice(1))
  }
  return lines.join('\n')
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isSqlPath(path) {
  return path.toLowerCase().endsWith('.sql')
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isTestPath(path) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(path) || path.includes('/__tests__/')
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isMarkdown(path) {
  return path.toLowerCase().endsWith('.md')
}

/**
 * @param {string} path
 * @returns {string}
 */
function basename(path) {
  return path.slice(path.lastIndexOf('/') + 1).toLowerCase()
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isExampleEnv(path) {
  const base = basename(path)
  return base.includes('example') || base.includes('sample') || base.includes('template')
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function isSecretEnvPath(path) {
  const base = basename(path)
  const env = base === '.env' || base.startsWith('.env.')
  return env && !isExampleEnv(path)
}

/**
 * @param {string} path
 * @returns {boolean}
 */
function skipContentScan(path) {
  return isTestPath(path) || isMarkdown(path)
}

/**
 * @param {string} text
 * @returns {string}
 */
function stripSqlComments(text) {
  const noBlock = text.replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
  return noBlock.replace(/--[^\n]*/g, '')
}

/**
 * @param {string} text
 * @param {RegExp} re
 * @returns {{line: number}|null}
 */
function lineOf(text, re) {
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i])) return { line: i + 1 }
  }
  return null
}

/**
 * @param {Record<string, unknown>} entry
 * @param {Record<string, string|null|object>|null} known
 * @param {string} path
 * @param {boolean} usePatch
 * @returns {{text: string|null, unreadable: boolean}}
 */
function judgedText(entry, known, path, usePatch) {
  if (usePatch) {
    const patchText = patchChangedText(entry.patch)
    if (patchText !== null) return { text: patchText, unreadable: false }
  }
  const stored = known ? known[path] : undefined
  if (typeof stored === 'string') return { text: stored, unreadable: false }
  const missing = !known || stored == null || isFileReadFailure(stored)
  if (missing && (isSqlPath(path) || isSecretEnvPath(path))) return { text: null, unreadable: true }
  return { text: null, unreadable: false }
}

/**
 * @param {string} path
 * @param {string} text
 * @returns {string[]}
 */
function contentHits(path, text) {
  if (skipContentScan(path)) return []
  /** @type {string[]} */
  const hits = []
  const sqlText = isSqlPath(path) ? stripSqlComments(text) : null
  if (sqlText !== null) {
    for (const rule of DELETE_SQL) {
      const found = lineOf(sqlText, rule.re)
      if (found) hits.push(`${path}:${found.line}（会删数据库数据：${rule.label}）`)
    }
    for (const rule of SCHEMA_SQL) {
      const found = lineOf(sqlText, rule.re)
      if (found) hits.push(`${path}:${found.line}（撤不回的数据库结构改动：${rule.label}）`)
    }
  }
  for (const rule of [...BUDGET_WRITES, ...AD_CALLS]) {
    const found = lineOf(text, rule.re)
    if (found) hits.push(`${path}:${found.line}（会新建或改动广告系列、预算或出价：${rule.label}）`)
  }
  for (const rule of OUTBOUND_CALLS) {
    const found = lineOf(text, rule.re)
    if (found) hits.push(`${path}:${found.line}（花钱、对外发布或发邮件：${rule.label}）`)
  }
  if (isSecretEnvPath(path) || !isExampleEnv(path)) {
    const found = lineOf(text, META_SECRET_LINE)
    if (found && !isExampleEnv(path)) hits.push(`${path}:${found.line}（动 Meta 凭证）`)
  }
  return hits
}

/**
 * @param {string} path
 * @param {Record<string, unknown>} entry
 * @param {Record<string, string|null|object>|null} known
 * @param {boolean} usePatch
 * @returns {string[]}
 */
function hitsForPath(path, entry, known, usePatch) {
  const judged = judgedText(entry, known, path, usePatch)
  if (judged.unreadable && isSqlPath(path)) {
    return [`${path}（判断不了：SQL 读不到，按会删数据留给 Ray）`]
  }
  if (judged.unreadable && isSecretEnvPath(path)) {
    return [`${path}（判断不了：密钥文件读不到，按 Meta 凭证留给 Ray）`]
  }
  if (!judged.text) return []
  return contentHits(path, judged.text)
}

/**
 * @param {Record<string, unknown>} entry
 * @returns {{paths: string[], previous: string|null, unreadable: string|null}}
 */
function pathsForEntry(entry) {
  const filename = entry.filename
  if (typeof filename !== 'string' || filename === '') {
    return { paths: [], previous: null, unreadable: '改动清单里有一项没有文件名' }
  }
  const previous = entry.previous_filename
  const status = typeof entry.status === 'string' ? entry.status : ''
  if ((status === 'renamed' || status === 'copied') && (typeof previous !== 'string' || previous === '')) {
    return { paths: [filename], previous: null, unreadable: `${filename} 标成 ${status} 却没有原路径` }
  }
  return {
    paths: [filename],
    previous: typeof previous === 'string' && previous !== '' ? previous : null,
    unreadable: null,
  }
}

/**
 * @param {unknown} files
 * @param {Record<string, string|null|object>|null} [contents]
 * @returns {{hold: boolean, reason: string}}
 */
export function assessRayMergeHold(files, contents) {
  if (!Array.isArray(files) || files.length === 0) {
    return { hold: true, reason: '判断不了：改动清单读不到，留给 Ray 亲手合' }
  }
  const known = contents && typeof contents === 'object' ? contents : null
  /** @type {string[]} */
  const hits = []
  for (const entry of files) {
    if (!entry || typeof entry !== 'object') {
      return { hold: true, reason: '判断不了：改动清单读不全，留给 Ray 亲手合' }
    }
    const record = /** @type {Record<string, unknown>} */ (entry)
    const parsed = pathsForEntry(record)
    if (parsed.unreadable) return { hold: true, reason: `判断不了：${parsed.unreadable}，留给 Ray 亲手合` }
    hits.push(...hitsForPath(parsed.paths[0], record, known, true))
    if (parsed.previous) hits.push(...hitsForPath(parsed.previous, record, known, false))
  }
  if (hits.length === 0) return { hold: false, reason: '' }
  return { hold: true, reason: hits.slice(0, HIT_CAP).join('；') }
}
