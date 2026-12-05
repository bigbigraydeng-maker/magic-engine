import { describe, expect, it } from 'vitest'
import { remotionMusicChoices, remotionMusicClearance } from './remotion-music-options.mjs'

// founders-at-dawn is human-cleared for its first 27 seconds. This data card runs 24.2 s without a card.
const props = {
  bgColor: '#101418', textColor: '#ffffff', brandColor: '#7fd0ff', logoFile: null, musicFile: 'founders-at-dawn.mp3',
  hook: { lines: ['EXAMPLE'] }, hookSec: 4,
  rows: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ label: `ROW ${n}`, value: `${n}`, sublabel: null, bar: null })),
  rowSec: 2.1, holdSec: 5.5, barMode: 'none', disclaimer: 'Example only.',
}
const opener = { image: 'cards/a.png', seconds: 4, lines: ['EXAMPLE'] }

describe('music clearance counts the opener card', () => {
  it('passes without a card and refuses when the card pushes past the cleared window', () => {
    expect(remotionMusicClearance({ template: 'datacard', props }).verdict).toBe('pass')
    expect(remotionMusicClearance({ template: 'datacard', props, opener }).verdict).toBe('fail')
    const without = remotionMusicChoices({ template: 'datacard', props }).length
    expect(remotionMusicChoices({ template: 'datacard', props, opener }).length).toBeLessThanOrEqual(without)
  })

  it('refuses an unreadable card', () => {
    expect(remotionMusicClearance({ template: 'datacard', props, opener: { seconds: 4 } }).verdict).toBe('unreadable')
  })
})
