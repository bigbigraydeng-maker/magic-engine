import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

import { openerFrames, openerMusicPlan, parseOpener } from '../src/opener.ts'

const good = () => ({ image: 'cards/offer.png', seconds: 1.5, lines: ['EXAMPLE OFFER', 'Conditions apply.'] })

describe('opener props', () => {
  test('a card with image, duration and declared wording parses', () => {
    assert.equal(openerFrames(parseOpener(good())), 45)
  })

  test('wording is mandatory, paths are safe, duration is bounded, unknown fields are refused', () => {
    for (const bad of [
      { ...good(), lines: [] },
      { ...good(), lines: undefined },
      { ...good(), lines: ['  '] },
      { ...good(), image: '../card.png' },
      { ...good(), image: 'https://example.com/card.png' },
      { ...good(), image: 'card.mp4' },
      { ...good(), seconds: 0.2 },
      { ...good(), seconds: 9 },
      { ...good(), caption: 'x' },
    ]) {
      assert.throws(() => parseOpener(bad), /开场卡校验失败/)
    }
  })
})

describe('music around the card', () => {
  test('a late enough music start keeps every template frame on the same music', () => {
    assert.deepEqual(openerMusicPlan('montage', 45, 10), { fromFrame: 0, trackStartFrame: 255 })
  })

  test('a beat-synced template that starts at the top of the track stays in sync', () => {
    assert.deepEqual(openerMusicPlan('montage', 45, undefined), { fromFrame: 45, trackStartFrame: 0 })
    assert.deepEqual(openerMusicPlan('list', 45, 0.5), { fromFrame: 30, trackStartFrame: 0 })
  })

  test('other templates start the music with the card', () => {
    assert.deepEqual(openerMusicPlan('datacard', 45, undefined), { fromFrame: 0, trackStartFrame: 0 })
  })
})

test('every template plays its music through TemplateAudio so the wrapper can own it', () => {
  for (const name of ['ListReel', 'MontageReel', 'DataCardReel', 'PostcardReel', 'AtmosphereReel']) {
    const source = fs.readFileSync(new URL(`../src/${name}.tsx`, import.meta.url), 'utf8')
    assert.ok(source.includes('<TemplateAudio '), name)
    assert.ok(!source.includes('<Audio '), name)
    const root = fs.readFileSync(new URL('../src/Root.tsx', import.meta.url), 'utf8')
    assert.ok(root.includes(`component={${name.replace('Reel', '')}WithOpener}`), name)
  }
})
