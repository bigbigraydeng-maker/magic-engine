// Opener card gate: the words declared on the work order must match the words painted on the card.
// The declared lines are what the server's red-line scan reads, so a card may not show wording that was not
// declared, nor declare wording (for example a price condition) that is not on the picture. Fail closed.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1920
// Text shorter than this share of the card height (about 15px of 1920) is unreadable. It is ignored as
// background detail, and it also does not count as showing a declared line.
export const READABLE_HEIGHT_RATIO = 0.008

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

// One spelling for dashes, and no spaces around a separator that sits between two figures.
function foldCardText(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/(\d)\s*([.,/:+-])\s*(?=\d)/g, '$1$2')
}

// Keep letters, digits, the signs that change a claim's meaning, and separators in front of a figure
// ($29.99 and $2,999 are different prices); drop spacing, accents and other punctuation.
export function normalizeCardText(value) {
  return foldCardText(value).replace(/(?![.,/:+-]\d)[^\p{L}\p{N}$%€£¥]/gu, '')
}

// Every figure with its separators, so each one must match as a whole.
function figuresIn(texts) {
  return new Set(texts.flatMap((t) => foldCardText(t).match(/\d+(?:[.,/:+-]\d+)*%?/g) ?? []))
}

// A logo mark is often read as one stray letter in front of the name; single letters carry no claim.
function readableWords(observed) {
  return observed.split(/\s+/).filter((word) => /\p{N}|[$%€£¥]|\p{Script=Han}/u.test(word) || normalizeCardText(word).length > 1)
}

export function compareCardText(lines, observations) {
  const readable = observations.filter((o) => o.heightRatio >= READABLE_HEIGHT_RATIO)
  const declared = lines.map(normalizeCardText)
  const declaredAll = declared.join('')
  const declaredFigures = figuresIn(lines)
  const seen = readable.map((o) => normalizeCardText(readableWords(o.text).join(' ')))
  const seenAll = seen.join('')
  const seenFigures = figuresIn(readable.map((o) => o.text))
  const undeclared = readable
    .filter((o, i) => seen[i] !== '' && (!declaredAll.includes(seen[i]) || [...figuresIn([o.text])].some((f) => !declaredFigures.has(f))))
    .map((o) => o.text)
  const notOnCard = lines.filter(
    (line, i) => declared[i] === '' || !seenAll.includes(declared[i]) || [...figuresIn([line])].some((f) => !seenFigures.has(f)),
  )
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
