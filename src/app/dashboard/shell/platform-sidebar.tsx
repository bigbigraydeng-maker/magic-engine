'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { cx } from '@/components/ui/me-theme'
import { activeNavKey, allNavItems, type NavItem, type NavSection } from './nav-active'

const COLLAPSE_STORAGE_KEY = 'me-platform-sidebar-open-sections'

function PlatformNavLink({ item, active }: { item: NavItem; active: boolean }) {
  const cls = cx(
    'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-semibold transition',
    active ? 'bg-me-ochre/14 text-me-charcoal' : 'text-me-charcoal/70 hover:bg-black/[.04]',
  )
  if (!item.href) return <div className={cls}>{item.label}</div>
  return (
    <Link href={item.href} className={cls}>
      {item.label}
    </Link>
  )
}

function sectionHasActiveItem(section: NavSection, activeKey: string): boolean {
  if (!activeKey) return false
  return allNavItems([section]).some((item) => item.key === activeKey)
}

function readStoredOpenSections(): Record<string, boolean> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = sessionStorage.getItem(COLLAPSE_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}

function writeStoredOpenSections(open: Record<string, boolean>) {
  try {
    sessionStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(open))
  } catch {
    /* ignore quota */
  }
}

export function PlatformSidebar({ pathname, sections }: { pathname: string; sections: NavSection[] }) {
  const activeKey = activeNavKey(pathname, sections)

  const sectionKeys = useMemo(
    () => sections.map((s, i) => s.title?.trim() || `section-${i}`),
    [sections],
  )

  const [openSections, setOpenSections] = useState<Record<string, boolean>>(() => {
    const stored = readStoredOpenSections()
    const initial: Record<string, boolean> = {}
    sections.forEach((section, i) => {
      const key = sectionKeys[i]
      if (!section.collapsed) {
        initial[key] = true
        return
      }
      if (stored[key] !== undefined) {
        initial[key] = stored[key]
        return
      }
      initial[key] = sectionHasActiveItem(section, activeKey)
    })
    return initial
  })

  useEffect(() => {
    setOpenSections((prev) => {
      let changed = false
      const next = { ...prev }
      sections.forEach((section, i) => {
        const key = sectionKeys[i]
        if (section.collapsed && sectionHasActiveItem(section, activeKey)) {
          if (!next[key]) {
            next[key] = true
            changed = true
          }
        }
      })
      return changed ? next : prev
    })
  }, [activeKey, sectionKeys, sections])

  useEffect(() => {
    writeStoredOpenSections(openSections)
  }, [openSections])

  const toggleSection = useCallback((key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  return (
    <aside data-me-sidebar className="flex h-full w-[248px] shrink-0 flex-col border-r border-black/10 bg-me-ivory">
      <div className="border-b border-black/8 px-4 py-3 text-xs font-black uppercase tracking-[0.14em] text-me-charcoal/45">
        总后台
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {sections.map((section, i) => {
          const sectionKey = sectionKeys[i]
          const isOpen = openSections[sectionKey] !== false
          const collapsible = Boolean(section.collapsed)
          return (
            <div key={sectionKey} className="mb-3">
              {section.title && (
                <div className="mb-1 flex items-center gap-1 px-2">
                  {collapsible ? (
                    <button
                      type="button"
                      onClick={() => toggleSection(sectionKey)}
                      className="flex min-w-0 flex-1 items-center gap-1 text-left text-[10px] font-black uppercase text-me-charcoal/40 hover:text-me-charcoal/60"
                      aria-expanded={isOpen}
                    >
                      <span className="w-3 shrink-0 text-[9px]">{isOpen ? '▾' : '▸'}</span>
                      <span className="truncate">{section.title}</span>
                    </button>
                  ) : (
                    <p className="text-[10px] font-black uppercase text-me-charcoal/40">{section.title}</p>
                  )}
                </div>
              )}
              {isOpen &&
                section.items.map((item) => (
                  <PlatformNavLink key={item.key} item={item} active={item.key === activeKey} />
                ))}
            </div>
          )
        })}
      </nav>
    </aside>
  )
}