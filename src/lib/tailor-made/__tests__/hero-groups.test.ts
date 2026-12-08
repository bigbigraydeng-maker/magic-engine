import { describe, expect, it } from 'vitest'
import { HERO_CHOICES } from '../hero-rules'
import { filterHeroChoices, groupHeroChoices, heroGroupOf } from '../hero-groups'

describe('cover picker groups', () => {
  it('takes the part before " · " as the group', () => {
    expect(heroGroupOf('日本 · 京都清水寺（秋景）')).toBe('日本')
    expect(heroGroupOf('没有分隔符')).toBe('没有分隔符')
  })

  it('every real choice lands in exactly one group and counts add up', () => {
    const groups = groupHeroChoices(HERO_CHOICES)
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(HERO_CHOICES.length)
    expect(groups.find((g) => g.key === '日本')?.count).toBe(6)
    expect(groups.find((g) => g.key === '张家界')?.count).toBe(6)
  })

  it('filters by group, and a typed query searches across all groups', () => {
    const jp = filterHeroChoices(HERO_CHOICES, '日本', '')
    expect(jp).toHaveLength(6)
    expect(jp.every((c) => c.label.startsWith('日本'))).toBe(true)
    const hit = filterHeroChoices(HERO_CHOICES, '北京', '清水寺')
    expect(hit.map((c) => c.name)).toEqual(['kyoto'])
    expect(filterHeroChoices(HERO_CHOICES, null, '')).toHaveLength(HERO_CHOICES.length)
    expect(filterHeroChoices(HERO_CHOICES, null, 'osaka').map((c) => c.name)).toEqual(['osaka'])
  })
})
