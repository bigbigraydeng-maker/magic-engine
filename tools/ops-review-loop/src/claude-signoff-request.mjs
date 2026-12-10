/**
 * Decide whether to post the A-level @claude sign-off request.
 * Pure: the workflow supplies the gate marker the risk gate already computed.
 */

import { parseGateMarkers } from './gate-marker.mjs'

export const GATE_COMMENT_AUTHOR = 'github-actions[bot]'

const SHA = /^[0-9a-f]{40}$/i

/**
 * The sentence people already post by hand (PR #4098). The sha is the full head.
 *
 * @param {string} sha
 * @returns {string}
 */
export function claudeSignoffRequestBody(sha, risk = 'A') {
  const level = risk === 'B' || risk === 'C' ? risk : 'A'
  const line =
    `@claude 请按 CLAUDE.md 做 ${level} 级审查，当前 head ${sha}。没有必须修的问题就回复 SIGNED-OFF: ${sha}；有的话请逐条列出。签字那行请作为不带任何格式的单独一行：不要加粗、不要放进引用或代码格式，行首直接就是 SIGNED-OFF:（合并闸只认这种写法）。`
  return `${line}\n\n<!-- me-claude-signoff-request:${sha} -->`
}

/**
 * @param {unknown} bodies
 * @param {string} sha
 * @returns {boolean}
 */
export function alreadyRequestedSignoff(bodies, sha) {
  const list = Array.isArray(bodies) ? bodies : []
  return list.some(
    (body) =>
      typeof body === 'string' &&
      (body.includes(`me-claude-signoff-request:${sha}`) || body.includes(`当前 head ${sha}`)),
  )
}

/**
 * Last trusted gate comment whose marker head is this sha.
 *
 * @param {Array<{user?: {login?: string}, author?: string, body?: string}>|unknown} comments
 * @param {string} head
 * @returns {{risk: string, body: string}|null}
 */
export function findGateComment(comments, head) {
  if (!Array.isArray(comments)) return null
  let found = null
  for (const comment of comments) {
    if (!comment || typeof comment !== 'object') continue
    const row = /** @type {{user?: {login?: string}, author?: string, body?: string}} */ (comment)
    const author = row.user?.login ?? row.author
    if (author !== GATE_COMMENT_AUTHOR || typeof row.body !== 'string') continue
    const markers = parseGateMarkers([row.body]).filter((marker) => marker.head === head)
    if (markers.length === 0) continue
    found = { risk: markers[markers.length - 1].risk, body: row.body }
  }
  return found
}

/**
 * @param {string} body
 * @returns {string|null}
 */
export function rayHoldEvidence(body) {
  if (typeof body !== 'string') return null
  const line = body.split('\n').find((item) => item.startsWith('- 留给 Ray 亲手合：'))
  if (!line) return null
  const evidence = line.slice('- 留给 Ray 亲手合：'.length).trim()
  return evidence === '' ? null : evidence
}

/**
 * @param {{draft?: unknown, risk?: unknown, sha?: unknown, bodies?: unknown}} input
 * @returns {{action: 'post'|'skip', reason: string, body?: string}}
 */
export function decideClaudeSignoffRequest({ draft, risk, sha, bodies }) {
  if (draft !== false) return { action: 'skip', reason: '草稿不贴' }
  if (typeof sha !== 'string' || !SHA.test(sha)) return { action: 'skip', reason: '提交号不是完整的 40 位' }
  if (risk !== 'A' && risk !== 'B' && risk !== 'C') return { action: 'skip', reason: '合并闸没有给出 A、B 或 C' }
  if (alreadyRequestedSignoff(bodies, sha)) return { action: 'skip', reason: '这个提交号已经请求过' }
  return { action: 'post', reason: '贴审查请求', body: claudeSignoffRequestBody(sha, risk) }
}

/**
 * @param {string} sha
 * @param {{number: number|string, url: string, title: string, evidence: string}} pull
 * @returns {string}
 */
export function rayMergeNoticeBody(sha, pull) {
  const text = [
    '@bigbigraydeng-maker 这张要你亲手合。',
    '',
    `- PR：#${pull.number} ${pull.url}`,
    `- 标题：${pull.title}`,
    `- 依据：${pull.evidence}`,
    '',
    `<!-- me-ray-merge-notice:${sha} -->`,
  ]
  return text.join('\n')
}

/**
 * @param {unknown} bodies
 * @param {string} sha
 * @returns {boolean}
 */
export function rayAutoMergedBody(sha, pull) {
  const text = [
    '@bigbigraydeng-maker 这张已经自动合上。',
    '',
    `- PR：#${pull.number} ${pull.url}`,
    `- 标题：${pull.title}`,
    '',
    `<!-- me-ray-auto-merged:${sha} -->`,
  ]
  return text.join('\n')
}

/**
 * @param {unknown} bodies
 * @param {string} sha
 * @returns {boolean}
 */
export function alreadyToldRayItMerged(bodies, sha) {
  const list = Array.isArray(bodies) ? bodies : []
  return list.some((body) => typeof body === 'string' && body.includes(`me-ray-auto-merged:${sha}`))
}

/**
 * After an automatic merge, tell Ray once. A merge he did himself, or a PR
 * still marked for him, does not get this note.
 *
 * @param {{merged?: unknown, mergedBy?: unknown, labels?: unknown, sha?: unknown, bodies?: unknown, number?: unknown, url?: unknown, title?: unknown}} input
 * @returns {{action: 'post'|'skip', reason: string, body?: string}}
 */
export function decideRayAutoMergedNotice({ merged, mergedBy, labels, sha, bodies, number, url, title }) {
  if (merged !== true) return { action: 'skip', reason: '没有合并' }
  if (mergedBy === 'bigbigraydeng-maker') return { action: 'skip', reason: '是 Ray 自己合的' }
  const names = Array.isArray(labels) ? labels : []
  if (names.includes('needs-ray-merge')) return { action: 'skip', reason: '这张留给 Ray 亲手合' }
  if (typeof sha !== 'string' || !SHA.test(sha)) return { action: 'skip', reason: '提交号不是完整的 40 位' }
  if (alreadyToldRayItMerged(bodies, sha)) return { action: 'skip', reason: '这个提交号已经告知过' }
  return {
    action: 'post',
    reason: '告知 Ray 这张已自动合上',
    body: rayAutoMergedBody(sha, {
      number: number ?? '',
      url: typeof url === 'string' ? url : '',
      title: typeof title === 'string' ? title : '',
    }),
  }
}

export function alreadyNotifiedRay(bodies, sha) {
  const list = Array.isArray(bodies) ? bodies : []
  return list.some((body) => typeof body === 'string' && body.includes(`me-ray-merge-notice:${sha}`))
}

/**
 * @param {{draft?: unknown, sha?: unknown, evidence?: unknown, bodies?: unknown, number?: unknown, url?: unknown, title?: unknown}} input
 * @returns {{action: 'post'|'skip', reason: string, body?: string}}
 */
export function decideRayMergeNotice({ draft, sha, evidence, bodies, number, url, title }) {
  if (draft !== false) return { action: 'skip', reason: '草稿不提醒' }
  if (typeof sha !== 'string' || !SHA.test(sha)) return { action: 'skip', reason: '提交号不是完整的 40 位' }
  if (typeof evidence !== 'string' || evidence === '') return { action: 'skip', reason: '合并闸没有留给 Ray' }
  if (alreadyNotifiedRay(bodies, sha)) return { action: 'skip', reason: '这个提交号已经提醒过' }
  return {
    action: 'post',
    reason: '提醒 Ray 亲手合',
    body: rayMergeNoticeBody(sha, {
      number: number ?? '',
      url: typeof url === 'string' ? url : '',
      title: typeof title === 'string' ? title : '',
      evidence,
    }),
  }
}
