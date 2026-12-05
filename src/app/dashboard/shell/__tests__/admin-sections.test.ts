import { describe, expect, it } from 'vitest'
import { ADMIN_SECTIONS } from '../../admin-sections'
import { allNavItems } from '../nav-active'

describe('admin platform sidebar sections', () => {
  it('uses the phase-1 group titles and keeps all hrefs', () => {
    const titles = ADMIN_SECTIONS.map((s) => s.title).filter(Boolean)
    expect(titles).toEqual(['今天', '等你点头', '客户', '数据与报告', '系统', '其他业务'])
  })

  it('labels ad-engine as 广告经验', () => {
    const adEngine = allNavItems(ADMIN_SECTIONS).find((i) => i.key === 'ad-engine')
    expect(adEngine?.label).toBe('广告经验')
    expect(adEngine?.href).toBe('/dashboard/ad-engine')
  })

  it('marks 系统 and 其他业务 as collapsed by default', () => {
    const system = ADMIN_SECTIONS.find((s) => s.title === '系统')
    const other = ADMIN_SECTIONS.find((s) => s.title === '其他业务')
    expect(system?.collapsed).toBe(true)
    expect(other?.collapsed).toBe(true)
  })

  it('places factory under 今天 and flywheel under 数据与报告', () => {
    const today = ADMIN_SECTIONS.find((s) => s.title === '今天')
    const data = ADMIN_SECTIONS.find((s) => s.title === '数据与报告')
    expect(today?.items.map((i) => i.key)).toEqual(['overview', 'today', 'factory'])
    expect(data?.items.map((i) => i.key)).toContain('flywheel')
    expect(allNavItems(ADMIN_SECTIONS).find((i) => i.key === 'flywheel')?.href).toBe('/dashboard/admin/flywheel')
  })
})