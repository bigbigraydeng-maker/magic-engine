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

describe('Zhangjiajie attraction covers', () => {
  it('Tianmen days get the gate or the glass walkway, Bailong days get the lift', () => {
    expect(matchHeroName('Tianmen Cave, also known as Heaven\'s Gate')).toBe('tianmen-gate')
    expect(matchHeroName('Walk the Tianmen Glass Walkway (shoe covers provided)')).toBe('tianmen-glass-walkway')
    expect(matchHeroName('Ride the Bailong Elevator up the cliff')).toBe('bailong-elevator')
  })

  it('a glass bridge is not the Tianmen walkway, and a Zhangjiajie trip still opens on the peaks', () => {
    expect(matchHeroName('Zhangjiajie Grand Canyon Glass Bridge')).toBe('zhangjiajie')
    expect(pickHeroName({ title: 'Avita Mountains Discovery', route: ['Zhangjiajie'] })).toBe('zhangjiajie')
  })
})

describe('Japan covers', () => {
  it('each region gets its own cover, and Kyoto is not mistaken for Tokyo', () => {
    expect(matchHeroName('Arrival in Tokyo')).toBe('tokyo')
    expect(matchHeroName('Kyoto temples')).toBe('kyoto')
    expect(matchHeroName('Osaka Castle')).toBe('osaka')
    expect(matchHeroName('Kenrokuen Garden, Kanazawa')).toBe('kanazawa')
    expect(matchHeroName('Shirakawa-go gassho-zukuri village')).toBe('shirakawa-go')
    expect(matchHeroName('Takayama old town')).toBe('takayama')
    expect(matchHeroName('Hida beef dinner')).toBe('takayama')
  })

  it('ordinary words do not pull in a Japan image', () => {
    expect(matchHeroName('A hidden gem in the old quarter')).toBeNull()
    expect(matchHeroName('云南高山草甸徒步')).toBe('yunnan')
  })

  it('a Tokyo Disneyland day does not get the Shanghai castle', () => {
    expect(matchHeroName('Full day at Tokyo Disneyland')).toBe('tokyo')
    expect(matchHeroName('Full day at Shanghai Disneyland')).toBe('shanghai-disneyland')
  })

  it('a Japan trip opens on its first stop instead of falling back to Beijing', () => {
    expect(pickHeroName({ title: 'Japan Independent Travel Itinerary', route: ['Tokyo', 'Kanazawa', 'Kyoto'] })).toBe('tokyo')
  })
})
