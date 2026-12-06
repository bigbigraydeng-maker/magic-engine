/**
 * Public title and description for a YouTube Short, built only from text the viewer already sees:
 * the on-screen hook lines (template films) or the reviewed public caption (uploaded films).
 * The work order's `angle` is an internal production note and must never reach YouTube.
 * Pure; nothing client-specific.
 */

const TITLE_MAX = 100
const DESCRIPTION_MAX = 5000

type HookLine = string | { text?: unknown; badge?: unknown }

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function hookLineText(line: HookLine): string {
  if (typeof line === 'string') return line.trim()
  const text = typeof line.text === 'string' ? line.text.trim() : ''
  const badge = typeof line.badge === 'string' || typeof line.badge === 'number' ? String(line.badge).trim() : ''
  return [badge, text].filter(Boolean).join(' ')
}

/** "SHANGHAI AT DUSK" -> "Shanghai At Dusk"; keeps numbers and symbols as they are. */
function titleCase(s: string): string {
  return s.toLowerCase().replace(/(^|[\s(+/-])(\p{L})/gu, (_m, pre: string, ch: string) => pre + ch.toUpperCase())
}

/** YouTube has no first comment here, so sentences pointing at comments would be false. */
const MENTIONS_COMMENTS = /\bcomments?\b/i

function captionOf(brief: unknown): string {
  const copy = asRecord(asRecord(brief)['copy'])
  return typeof copy['caption'] === 'string' ? copy['caption'] : ''
}

function sentences(paragraph: string): string[] {
  return paragraph.match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? []
}

/** Caption paragraphs with every sentence that points at comments removed. */
function cleanParagraphs(caption: string): string[] {
  return caption
    .split(/\n\s*\n/)
    .map((p) => sentences(p.replace(/\s*\n\s*/g, ' ')).filter((s) => !MENTIONS_COMMENTS.test(s)).join(' '))
    .filter((p) => p.length > 0)
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}

export function shortsTitle(brief: unknown): string | null {
  const props = asRecord(asRecord(asRecord(brief)['remotion'])['props'])
  const lines = asRecord(props['hook'])['lines']
  if (Array.isArray(lines)) {
    const text = (lines as HookLine[]).map(hookLineText).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
    if (text) return clip(titleCase(text), TITLE_MAX)
  }
  const first = cleanParagraphs(captionOf(brief))[0]
  const sentence = first ? sentences(first)[0] : undefined
  return sentence ? clip(sentence, TITLE_MAX) : null
}

export function shortsDescription(brief: unknown): string {
  return clip(cleanParagraphs(captionOf(brief)).join('\n\n'), DESCRIPTION_MAX)
}
