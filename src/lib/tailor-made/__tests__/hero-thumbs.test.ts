import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { HERO_CHOICES, matchHeroName, pickHeroName } from '../hero-rules'

const HERO_DIR = path.join(process.cwd(), 'templates', 'tailor-made-itinerary', 'heroes')

describe('cover picker images', () => {
  it('every choice has a full-size cover and a thumbnail', () => {
    for (const c of HERO_CHOICES) {
      expect(existsSync(path.join(HERO_DIR, `${c.name}.jpg`)), `${c.name}.jpg`).toBe(true)
      expect(existsSync(path.join(HERO_DIR, 'thumbs', `${c.name}.jpg`)), `thumbs/${c.name}.jpg`).toBe(true)
    }
  })
})

describe('Shanghai Disneyland cover', () => {
  it('a Disney day gets its own cover, not the Disney + Universal composite', () => {
    expect(matchHeroName('Full day at Shanghai Disneyland')).toBe('shanghai-disneyland')
    expect(matchHeroName('上海迪士尼乐园一日游')).toBe('shanghai-disneyland')
    expect(pickHeroName({ title: 'Family fun', route: ['Shanghai Disneyland', 'Beijing'] })).toBe('shanghai-disneyland')
  })

  it('Universal Beijing still uses the family theme-park composite', () => {
    expect(matchHeroName('Universal Beijing Resort')).toBe('family-theme-parks')
  })
})

describe('Taiwan covers', () => {
  it.each([
    ['【野柳風景區】', 'yehliu'],
    ['【十分瀑布公園】', 'shifen-waterfall'],
    ['【九份老街】', 'jiufen'],
    ['【臺北故宮博物院】', 'taipei-palace-museum'],
    ['National Palace Museum', 'taipei-palace-museum'],
    ['【龍山寺】', 'longshan-temple'],
    ['【安平古堡】', 'anping-fort'],
    ['日月潭行船', 'sun-moon-lake'],
    ['台北 101', 'taipei-101'],
    ['台南', 'anping-fort'],
    ['Taipei', 'taipei-101'],
  ])('%s picks %s', (text, hero) => {
    expect(matchHeroName(text)).toBe(hero)
  })

  it('a Taiwan trip no longer falls back to a Beijing cover', () => {
    expect(pickHeroName({ title: '台灣西線九日', route: ['台北', '台南', '日月潭'] })).toBe('taipei-101')
  })

  it('Beijing Forbidden City and the everyday word 十分 are unaffected', () => {
    expect(matchHeroName('北京故宫博物院')).toBe('forbidden-city')
    expect(matchHeroName('长城十分壮观')).toBe('great-wall')
  })
})
