import { test } from 'node:test'
import assert from 'node:assert/strict'
import { captionFontSizeFor, dateLineFontSizeFor, footnoteFontSizeFor, priceFontSizeFor, priceFontSizeForWidth } from '../src/priceSize.ts'

test('legacy (non-fit) sizing is unchanged: 9 chars or fewer keep the base size', () => {
  assert.equal(priceFontSizeFor('AB$', 3480, false), 170)
  assert.equal(priceFontSizeFor('$', 4999, false), 170)
  assert.equal(priceFontSizeFor('AB$', 10899, false), 146)
  assert.equal(priceFontSizeFor('AB$', 1234567, false), Math.floor(146 * (9 / 12)))
})

test('side-sky band fits NZ$2,699 inside a 210px rail', () => {
  const px = priceFontSizeForWidth('NZ$', 2699, 210)
  assert.ok(px >= 30 && px < 80, String(px))
  const wide = priceFontSizeForWidth('NZ$', 2699, 420)
  assert.ok(wide > px)
})

test('fit sizing shrinks 8-character prices so the box stays inside the safe width', () => {
  assert.equal(priceFontSizeFor('AB$', 3480, true), Math.floor(170 * (7.5 / 8)))
  assert.ok(priceFontSizeFor('AB$', 2699, true) < 170)
  assert.equal(priceFontSizeFor('$', 999, true), 170)
})

test('date line: short lines keep the base size, long ones shrink to one row', () => {
  assert.equal(dateLineFontSizeFor('DEPARTS 22 MARCH 2027', 62, 860), 62)
  const long = dateLineFontSizeFor('DEPARTURE 11 MARCH 2027', 62, 860)
  assert.ok(long < 62 && long >= 52, String(long))
})

test('caption: a phone call to action fits one row, long sentences keep the base size', () => {
  const cta = captionFontSizeFor('CTS Tours. Call 0800 CTS 888.', 60, 960)
  assert.ok(cta >= 48 && cta < 60, String(cta))
  assert.equal(captionFontSizeFor('Hi, my name is Dave.', 60, 960), 60)
  assert.equal(captionFontSizeFor('and all the fantastic sightseeing and snacks.', 60, 960), 60)
})

test('footnote: the flights line fits one row, a very long one keeps wrapping', () => {
  const flights = footnoteFontSizeFor('RETURN INTERNATIONAL FLIGHTS FROM AUCKLAND', 36, 920)
  assert.equal(flights.oneRow, true)
  assert.ok(flights.fontSize >= 28 && flights.fontSize < 36, String(flights.fontSize))
  assert.deepEqual(footnoteFontSizeFor('SUBJECT TO AVAILABILITY', 36, 920), { fontSize: 36, oneRow: true })
  assert.deepEqual(footnoteFontSizeFor('X'.repeat(80), 36, 920), { fontSize: 36, oneRow: false })
})

test('footnote: an empty footnote keeps the base size', () => {
  assert.deepEqual(footnoteFontSizeFor('', 36, 920), { fontSize: 36, oneRow: true })
})
