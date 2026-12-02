'use client'

/**
 * CRM v2 chrome (stage 1, internal admins only): the new top nav, the shared section tab bar and
 * the shared page header. Mounted by CrmWorkspaceShell only when `isCrmV2Enabled(...)` is true;
 * everyone else never renders any of this.
 *
 * Tokens are scoped to the `data-crm-v2` attribute the shell puts on its root, so nothing leaks
 * to other dashboard pages or to the legacy look.
 */

import Link from 'next/link'
import {
  activeCrmSectionTab,
  activeCrmV2NavKey,
  buildCrmSectionTabs,
  buildCrmV2NavItems,
  crmV2PageMeta,
  type CrmV2NavItem,
} from '@/lib/crm/workspace-shell-v2'
import { isSamePagePath, type CrmNavGate } from '@/lib/crm/workspace-shell'

/**
 * v2 look, scoped under [data-crm-v2]:
 *  - muted text is one colour (#6F6A61, 4.9:1 on the cream background) instead of charcoal at 30-50%;
 *  - gold is never used as text colour;
 *  - the old page-level back links, titles and "更多入口" strip are hidden (the nav is the way back,
 *    the shared header carries the title). Pages mark those elements with data-crm-* attributes.
 */
export const CRM_V2_CSS = String.raw`
[data-crm-v2]{--crm-muted:#6F6A61}
[data-crm-v2] [data-crm-back],[data-crm-v2] [data-crm-legacy-title],[data-crm-v2] [data-crm-legacy-desc],[data-crm-v2] [data-crm-more],[data-crm-v2] [data-crm-waiting-banner]{display:none !important}
[data-crm-v2] .text-me-charcoal\/30,[data-crm-v2] .text-me-charcoal\/40,[data-crm-v2] .text-me-charcoal\/45,[data-crm-v2] .text-me-charcoal\/50,[data-crm-v2] .text-me-charcoal\/60{color:var(--crm-muted)}
[data-crm-v2] .text-me-ochre,[data-crm-v2] .hover\:text-me-ochre:hover{color:#1A1A1A}
`

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-me-charcoal/40'

function isGateOpen(gate: CrmNavGate, bookingsAllowed: boolean, templatesAllowed: boolean): boolean {
  if (gate === 'bookings') return bookingsAllowed
  if (gate === 'templates') return templatesAllowed
  return true
}

function V2NavLink({ item, active, pathname }: { item: CrmV2NavItem; active: boolean; pathname: string }) {
  const className =
    `${FOCUS} rounded-lg px-3.5 py-2 text-[15px] transition ` +
    (active ? 'bg-[#0D0D0D] font-semibold text-white' : 'text-[#4A4640] hover:text-[#1A1A1A]')
  const ariaCurrent = active ? 'page' : undefined
  // Same deliberate full load as the legacy nav: the list page reads ?view= only on first mount.
  if (isSamePagePath(pathname, item.href)) {
    return (
      <a href={item.href} title={item.title} aria-current={ariaCurrent} className={className}>
        {item.label}
      </a>
    )
  }
  return (
    <Link href={item.href} title={item.title} aria-current={ariaCurrent} className={className}>
      {item.label}
    </Link>
  )
}

export function CrmV2TopNav({
  clientId,
  pathname,
  search,
  bookingsAllowed,
  templatesAllowed,
}: {
  clientId: string
  pathname: string
  search: string
  bookingsAllowed: boolean
  templatesAllowed: boolean
}) {
  const activeKey = activeCrmV2NavKey(pathname, search, clientId)
  const items = buildCrmV2NavItems(clientId).filter((item) =>
    isGateOpen(item.gate, bookingsAllowed, templatesAllowed),
  )
  return (
    <nav
      aria-label="客户跟进导航"
      className="flex min-h-[56px] flex-wrap items-center gap-x-1 gap-y-1 bg-white px-6 py-2"
    >
      <Link
        href="/dashboard"
        className={`${FOCUS} mr-3 rounded-lg px-2 py-2 text-sm text-[#6F6A61] hover:text-[#1A1A1A] hover:underline`}
      >
        ME 主菜单
      </Link>
      <span aria-hidden className="mr-2 hidden h-6 w-px bg-[#EAE6DF] md:inline-block" />
      {items
        .filter((item) => item.align === 'left')
        .map((item) => (
          <V2NavLink key={item.key} item={item} active={item.key === activeKey} pathname={pathname} />
        ))}
      <div className="ml-auto flex items-center gap-1">
        {items
          .filter((item) => item.align === 'right')
          .map((item) => (
            <V2NavLink key={item.key} item={item} active={item.key === activeKey} pathname={pathname} />
          ))}
      </div>
    </nav>
  )
}

/** Shared tab bar for the pages inside one nav section. Renders nothing for pages outside a section or a one-tab section. */
export function CrmSectionTabs({
  clientId,
  pathname,
  bookingsAllowed,
  templatesAllowed,
}: {
  clientId: string
  pathname: string
  bookingsAllowed: boolean
  templatesAllowed: boolean
}) {
  const hit = activeCrmSectionTab(pathname, clientId)
  if (hit === null) return null
  const tabs = buildCrmSectionTabs(clientId, hit.section).filter((t) =>
    isGateOpen(t.gate, bookingsAllowed, templatesAllowed),
  )
  if (tabs.length < 2) return null
  return (
    <nav aria-label="本栏目的页面" className="flex flex-wrap gap-1.5 border-b border-[#EAE6DF]">
      {tabs.map((tab) => {
        const active = tab.key === hit.tabKey
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={active ? 'page' : undefined}
            className={
              `${FOCUS} -mb-px border-b-2 px-3.5 py-2.5 text-[15px] ` +
              (active
                ? 'border-[#C4912E] font-semibold text-[#1A1A1A]'
                : 'border-transparent text-[#6F6A61] hover:text-[#1A1A1A]')
            }
          >
            {tab.label}
          </Link>
        )
      })}
    </nav>
  )
}

/** One page header for every CRM page: title 26px + a one-line description. */
export function CrmPageHeader({ title, description }: { title: string; description: string }) {
  return (
    <header>
      <h1 className="text-[26px] font-bold leading-tight tracking-tight text-[#1A1A1A]">{title}</h1>
      <p className="mt-1 text-[15px] text-[#6F6A61]">{description}</p>
    </header>
  )
}

/** Header + section tabs for the current URL (the shell renders this above the page body in v2). */
export function CrmV2PageTop({
  clientId,
  pathname,
  search,
  bookingsAllowed,
  templatesAllowed,
}: {
  clientId: string
  pathname: string
  search: string
  bookingsAllowed: boolean
  templatesAllowed: boolean
}) {
  const meta = crmV2PageMeta(pathname, search, clientId)
  if (meta === null) return null
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 px-6 pt-6">
      <CrmPageHeader title={meta.title} description={meta.description} />
      <CrmSectionTabs
        clientId={clientId}
        pathname={pathname}
        bookingsAllowed={bookingsAllowed}
        templatesAllowed={templatesAllowed}
      />
    </div>
  )
}
