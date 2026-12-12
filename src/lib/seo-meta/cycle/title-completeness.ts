/**
 * Is this generated title a finished phrase? (2026-12-11)
 *
 * 2026-W50 CTS: "Liziba Station Chongqing: China's Most Photographed" — no noun.
 * The fact checks compare facts, so a draft like that could pass them and go
 * live. Separately, an over-long draft used to be cut at the limit, mid-word,
 * before anything looked at it. Both are now blocked here: no model call,
 * and a block only costs a rewrite or a manual item, never a bad page.
 */

export const MAX_TITLE_LENGTH = 60

export interface TitleCompleteness {
  complete: boolean
  reason: string
}

/** A title cannot end on one of these. */
const DANGLING_LAST_WORD = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'of', 'to', 'in', 'on', 'at', 'for', 'from', 'with', 'by', 'vs',
  'your', 'our', 'their', 'its', 'best', 'top', 'ultimate', 'famous', 'complete',
])

const incomplete = (reason: string): TitleCompleteness => ({ complete: false, reason })

export function checkTitleComplete(title: string): TitleCompleteness {
  const text = title.trim()
  if (!text) return incomplete('the title is empty')
  if (text.length > MAX_TITLE_LENGTH) {
    return incomplete(`the title is ${text.length} characters, over the ${MAX_TITLE_LENGTH} limit`)
  }
  if (/[:\-–—|&,(/]$/.test(text)) return incomplete('the title ends on a joining mark')
  if (text.split('(').length !== text.split(')').length) return incomplete('the title has an unclosed bracket')

  // Judge the phrase itself, not a "| Brand" suffix after it.
  const phrase = text.split('|')[0].trim()
  if (/[?!]$/.test(phrase)) return { complete: true, reason: '' }
  const last = (phrase.split(/\s+/).pop() ?? '').toLowerCase().replace(/[.)"']+$/, '')
  if (DANGLING_LAST_WORD.has(last)) return incomplete(`the title stops at "${last}"`)
  if (/['’]s$/.test(last)) return incomplete(`the title stops at the possessive "${last}"`)
  if (/\b(most|least)\s+[\w-]+$/i.test(phrase)) {
    return incomplete('the title stops after "most/least …" without saying what')
  }
  return { complete: true, reason: '' }
}
