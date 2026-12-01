import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { viewerFacts } from '@/lib/auth/home-entries'
import { buildClientFdeSections } from '../client-fde-nav'
import { activeNavKey, allNavItems } from '../nav-active'

const APP_ROOT = join(__dirname, '..', '..', '..')
const CLIENT = 'c0000000-0000-0000-0000-000000000099'

describe('client FDE sidebar routes', () => {
  it('every href maps to a real page', () => {
    const facts = viewerFacts('admin', null, true)
    const sections = buildClientFdeSections(CLIENT, 'travel tour', facts, `/dashboard/clients/${CLIENT}/goal/new`)
    for (const item of allNavItems(sections)) {
      if (!item.href) continue
      const pathOnly = item.href.split('?')[0]
      const segments = pathOnly.split('/').filter(Boolean)
      const page = join(APP_ROOT, ...segments, 'page.tsx')
      const altClientPage = join(APP_ROOT, 'dashboard', 'clients', '[id]', ...segments.slice(3), 'page.tsx')
      const ok = existsSync(page) || existsSync(altClientPage)
      expect(ok, `${item.key} -> ${item.href}`).toBe(true)
    }
  })

  it('does not link to global ad-approval from the client sidebar', () => {
    const facts = viewerFacts('admin', null, true)
    const sections = buildClientFdeSections(CLIENT, 'travel', facts, '/x')
    const items = allNavItems(sections)
    expect(items.some((i) => i.key === 'ad-approval')).toBe(false)
    expect(items.some((i) => i.href === '/dashboard/ad-approval')).toBe(false)
  })

  it('every client gets the document library entry under 更多, whatever the industry', () => {
    const facts = viewerFacts('admin', null, false)
    for (const industry of ['travel', 'real estate', null]) {
      const sections = buildClientFdeSections(CLIENT, industry, facts, '/x')
      const entry = allNavItems(sections).find((i) => i.key === 'documents')
      expect(entry?.href, String(industry)).toBe(`/dashboard/clients/${CLIENT}/documents`)
      const more = sections.find((s) => s.title === '更多')
      expect(more?.collapsed, String(industry)).toBe(true)
      expect(activeNavKey(`/dashboard/clients/${CLIENT}/documents`, sections), String(industry)).toBe('documents')
    }
  })

  it('行程确认单 sits right under 定制行程 for travel clients only', () => {
    const facts = viewerFacts('admin', null, false)
    const travelSections = buildClientFdeSections(CLIENT, 'travel', facts, '/x')
    const keys = allNavItems(travelSections).map((i) => i.key)
    expect(keys.indexOf('confirmation')).toBe(keys.indexOf('tailor-made') + 1)
    const confirmation = allNavItems(travelSections).find((i) => i.key === 'confirmation')
    expect(confirmation?.label).toBe('行程确认单')
    const other = buildClientFdeSections(CLIENT, 'real estate', facts, '/x')
    expect(allNavItems(other).map((i) => i.key)).not.toContain('confirmation')
    expect(activeNavKey(`/dashboard/clients/${CLIENT}/confirmation`, travelSections)).toBe('confirmation')
  })

  it('广告 section has 计划 subgroup with promo and strategy entries', () => {
    const facts = viewerFacts('admin', null, false)
    const sections = buildClientFdeSections(CLIENT, 'travel', facts, `/dashboard/clients/${CLIENT}/goal/new`)
    const ads = sections.find((s) => s.title === '广告')
    expect(ads).toBeDefined()
    const planKeys = ads?.subsections?.find((s) => s.title === '计划')?.items.map((i) => i.key)
    expect(planKeys).toEqual(['promo-plan', 'goals', 'prescription', 'marketing-plan', 'strategy'])
  })

  it('travel industry gets tour catalog entry', () => {
    const facts = viewerFacts('admin', null, false)
    const items = allNavItems(buildClientFdeSections(CLIENT, 'travel', facts, '/x'))
    expect(items.some((i) => i.key === 'tour-catalog')).toBe(true)
    expect(items.some((i) => i.key === 'listings')).toBe(false)
  })
})