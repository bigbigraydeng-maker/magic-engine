'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cx } from '@/components/ui/me-theme'

const RAIL = [
  {
    href: '/dashboard',
    icon: '⌂',
    label: '首页',
    match: (p: string) => p === '/dashboard' || /^\/dashboard\/clients\/[^/]+$/.test(p),
  },
  { href: '/dashboard/today', icon: '☰', label: '今日待办', match: (p: string) => p.startsWith('/dashboard/today') },
  { href: '/dashboard/clients', icon: '◎', label: '客户', match: (p: string) => p.startsWith('/dashboard/clients') },
  {
    href: '/dashboard/kernel-approvals',
    icon: '✓',
    label: '审批',
    match: (p: string) => p.includes('approval') || p.includes('launch-signoff'),
  },
  { href: '/dashboard/factory', icon: '▶', label: '视频工厂', match: (p: string) => p.startsWith('/dashboard/factory') },
  {
    href: '/dashboard/workflows-health',
    icon: '⚙',
    label: '系统健康',
    match: (p: string) =>
      p.startsWith('/dashboard/admin') || p.startsWith('/dashboard/workflows') || p.startsWith('/dashboard/me2'),
  },
] as const

export function GlobalPlatformRail({ clientHomeHref }: { clientHomeHref?: string | null }) {
  const pathname = usePathname() ?? ''
  return (
    <aside
      data-me-global-sidebar
      className="sticky top-0 flex h-screen w-[62px] shrink-0 flex-col items-center gap-0.5 border-r border-black/8 bg-[#F3EFE8] py-2"
    >
      {RAIL.map((item, i) => {
        const href = i === 0 && clientHomeHref ? clientHomeHref : item.href
        const active = item.match(pathname)
        return (
          <Link
            key={item.href}
            href={href}
            title={item.label}
            className={cx(
              'flex w-full flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-center transition',
              active ? 'bg-me-ochre/18 text-me-ochre' : 'text-me-charcoal/45 hover:bg-white/80',
            )}
          >
            <span className="text-[15px] font-bold leading-none">{item.icon}</span>
            <span className="max-w-full truncate text-[9px] font-bold leading-tight">{item.label}</span>
          </Link>
        )
      })}
    </aside>
  )
}