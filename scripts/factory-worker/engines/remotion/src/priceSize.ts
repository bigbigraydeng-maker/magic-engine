/** Price font size (px) for the price card. Long price strings shrink so the box stays inside the safe width. */
export function priceFontSizeFor(currencyPrefix: string, amount: number, fit: boolean): number {
  // 9 chars or fewer keep the base size (legacy); with `fit` (list reels) 8 chars already shrink slightly so the
  // padded box stays within 900px (an 8-character price at 170px measured ~945px wide).
  const priceChars = currencyPrefix.length + amount.toLocaleString('en-US').length
  const full = (fit ? 7.5 : 9) / priceChars
  return Math.floor((amount >= 10000 ? 146 : 170) * Math.min(1, full))
}

/**
 * Departure-date line: shrink just enough to stay on one row. Widths are per-character estimates (bold capitals);
 * short lines keep the base size, so existing films are unchanged.
 */
export function dateLineFontSizeFor(dateLine: string, base: number, width: number): number {
  const widthAtOnePx = Array.from(dateLine).reduce((sum, ch) => sum + (ch === ' ' ? 0.3 : 0.7), 0)
  return Math.min(base, Math.floor(width / widthAtOnePx))
}

/**
 * Narrated captions: a short line that only just overflows (a phone call to action) shrinks to one row;
 * longer sentences keep the base size and wrap.
 */
export function captionFontSizeFor(text: string, base: number, width: number): number {
  const oneRow = dateLineFontSizeFor(text, base, width - base)
  return oneRow >= base * 0.8 ? oneRow : base
}

/**
 * Price-card footnote: one row, shrinking down to a readable floor; anything longer keeps the base size and wraps.
 */
export function footnoteFontSizeFor(text: string, base: number, width: number): { fontSize: number; oneRow: boolean } {
  const fit = dateLineFontSizeFor(text, base, width - text.length)
  return fit >= 28 ? { fontSize: fit, oneRow: true } : { fontSize: base, oneRow: false }
}
