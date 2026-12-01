// Opener card gate: the words declared on the work order must match the words painted on the card.
// The declared lines are what the server's red-line scan reads, so a card may not show wording that was not
// declared, nor declare wording (for example a price condition) that is not on the picture. Fail closed.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1920
// Text shorter than this share of the card height (about 23px of 1920) is unreadable background detail.
export const READABLE_HEIGHT_RATIO = 0.012

export class OpenerCardGateError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'OpenerCardGateError'
    this.code = code
  }
}

export function readCardText(path, execFn = execFileSync) {
  const script = join(import.meta.dirname, 'tools', 'ocr-card.swift')
  return JSON.parse(execFn('swift', [script, path], { encoding: 'utf8', timeout: 120000 }))
}

// Keep letters, digits and the signs that change a claim's meaning; drop spacing, accents and punctuation.
export function normalizeCardText(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}$%€£¥]/gu, '')
}

// A logo mark is often read as one stray letter in front of the name; single letters carry no claim.
function readableWords(observed) {
  return observed.split(/\s+/).filter((word) => /\p{N}|[$%€£¥]|\p{Script=Han}/u.test(word) || normalizeCardText(word).length > 1)
}

export function compareCardText(lines, observations) {
  const declared = lines.map(normalizeCardText)
  const declaredAll = declared.join('')
  const seen = observations.map((o) => normalizeCardText(readableWords(o.text).join(' ')))
  const seenAll = seen.join('')
  const undeclared = observations
    .filter((o, i) => o.heightRatio >= READABLE_HEIGHT_RATIO && seen[i] !== '' && !declaredAll.includes(seen[i]))
    .map((o) => o.text)
  const notOnCard = lines.filter((_, i) => declared[i] === '' || !seenAll.includes(declared[i]))
  return { undeclared, notOnCard }
}

export function assertOpenerCardMatches({ imagePath, lines, readFn = readCardText }) {
  let read
  try {
    read = readFn(imagePath)
  } catch (e) {
    throw new OpenerCardGateError('CARD_UNREADABLE', `读不出开场卡上的文字（需要 macOS 自带的文字识别和 Xcode 命令行工具）：${String(e?.message ?? e).slice(0, 200)}`)
  }
  if (read?.width !== CARD_WIDTH || read?.height !== CARD_HEIGHT || !Array.isArray(read?.observations)) {
    throw new OpenerCardGateError('CARD_SIZE', `开场卡必须是 ${CARD_WIDTH}×${CARD_HEIGHT} 的图片，实际 ${read?.width}×${read?.height}`)
  }
  const { undeclared, notOnCard } = compareCardText(lines, read.observations)
  if (undeclared.length > 0 || notOnCard.length > 0) {
    const parts = []
    if (undeclared.length > 0) parts.push(`图上有、工单里没写的字：${undeclared.join(' / ')}`)
    if (notOnCard.length > 0) parts.push(`工单里写了、图上认不出的字：${notOnCard.join(' / ')}`)
    throw new OpenerCardGateError('CARD_TEXT_MISMATCH', parts.join('；'))
  }
  return { verdict: 'pass', observed: read.observations.map((o) => o.text) }
}
