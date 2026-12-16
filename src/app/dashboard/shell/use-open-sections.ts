'use client'

/**
 * Which collapsible sidebar sections are open, remembered per browser tab in sessionStorage.
 *
 * The first render must match the server HTML, so it never reads storage: it uses the
 * defaults (non-collapsible sections open, collapsible ones open only when they hold the
 * active item). The remembered choice is applied in a layout effect right after hydration,
 * before paint. Reading storage inside the useState initializer (what the sidebars did
 * before) made the browser's first render differ from the server's whenever someone had
 * toggled a section, which is a hydration error; on CRM pages that error could end in
 * React #329 and a page that never became interactive.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { allNavItems, type NavSection } from './nav-active'

type OpenMap = Record<string, boolean>

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

export function sectionHasActiveItem(section: NavSection, activeKey: string): boolean {
  if (!activeKey) return false
  return allNavItems([section]).some((item) => item.key === activeKey)
}

export function sectionKeysOf(sections: NavSection[]): string[] {
  return sections.map((s, i) => s.title?.trim() || `section-${i}`)
}

/** Pure: the open map for `sections`, honouring `stored` choices for collapsible sections. */
export function computeOpenSections(
  sections: NavSection[],
  keys: string[],
  activeKey: string,
  stored: OpenMap,
): OpenMap {
  const initial: OpenMap = {}
  sections.forEach((section, i) => {
    const key = keys[i]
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
}

function readStored(storageKey: string): OpenMap {
  try {
    const raw = window.sessionStorage.getItem(storageKey)
    return raw ? (JSON.parse(raw) as OpenMap) : {}
  } catch {
    return {}
  }
}

function writeStored(storageKey: string, open: OpenMap): void {
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(open))
  } catch {
    /* ignore quota / blocked storage */
  }
}

export function useOpenSections(storageKey: string, sections: NavSection[], activeKey: string) {
  const sectionKeys = useMemo(() => sectionKeysOf(sections), [sections])
  const [openSections, setOpenSections] = useState<OpenMap>(() =>
    computeOpenSections(sections, sectionKeys, activeKey, {}),
  )

  // After hydration: apply what this tab remembered. Mount only, on purpose.
  useIsoLayoutEffect(() => {
    const stored = readStored(storageKey)
    if (Object.keys(stored).length === 0) return
    setOpenSections(computeOpenSections(sections, sectionKeys, activeKey, stored))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Navigating into a collapsed section opens it.
  useEffect(() => {
    setOpenSections((prev) => {
      let changed = false
      const next = { ...prev }
      sections.forEach((section, i) => {
        const key = sectionKeys[i]
        if (section.collapsed && sectionHasActiveItem(section, activeKey) && !next[key]) {
          next[key] = true
          changed = true
        }
      })
      return changed ? next : prev
    })
  }, [activeKey, sectionKeys, sections])

  useEffect(() => {
    writeStored(storageKey, openSections)
  }, [storageKey, openSections])

  const toggleSection = useCallback((key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }))
  }, [])

  return { sectionKeys, openSections, toggleSection }
}
