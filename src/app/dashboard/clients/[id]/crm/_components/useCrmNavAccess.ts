'use client'

/**
 * Which gated entries the CRM top nav may show. Moved here unchanged from CrmTabs
 * (付款总览 / 销售进度 / 邮件模板 used to be tabs there); the rules are the same:
 *
 *  - 付款总览 / 销售进度 / 到期日历: only when the bookings-access probe answers 200.
 *    403 / 404 / error / not back yet => hidden (we do not reveal that the feature exists).
 *    Answers 200/403/404 are cached per client for 5 minutes; errors are never cached.
 *  - 邮件模板: only when the feature is ready, or I am an admin who can configure it.
 *
 * Both probes wait for the customer list to load first (afterCrmListReady), so they never
 * compete with it for the server.
 */

import { useEffect, useState } from 'react'
import { afterCrmListReady } from '@/lib/crm/list-ready'

const PROBE_TTL_MS = 5 * 60 * 1000
const PROBE_RETRY_MS = [2000, 5000]
const bookingsCache = new Map<string, { ok: boolean; at: number }>()
const templatesCache = new Map<string, { show: boolean; admin: boolean; at: number }>()

/** Test hook: forget every cached probe answer. */
export function resetCrmNavProbeCache(): void {
  bookingsCache.clear()
  templatesCache.clear()
}

function fresh<T extends { at: number }>(hit: T | undefined): T | null {
  return hit !== undefined && Date.now() - hit.at <= PROBE_TTL_MS ? hit : null
}

export function useBookingsAccess(clientId: string): boolean {
  const [allowed, setAllowed] = useState(() => fresh(bookingsCache.get(clientId))?.ok === true)
  useEffect(() => {
    const cached = fresh(bookingsCache.get(clientId))
    setAllowed(cached?.ok === true)
    if (cached !== null) return
    let cancelled = false
    const cancelWait = afterCrmListReady(() => {
      void (async () => {
        try {
          const res = await fetch(`/api/clients/${clientId}/crm/bookings/access`)
          if (res.status === 200 || res.status === 403 || res.status === 404) {
            bookingsCache.set(clientId, { ok: res.status === 200, at: Date.now() })
          }
          if (!cancelled) setAllowed(res.status === 200)
        } catch {
          // Network error: stay hidden and do not cache, so the next page retries.
        }
      })()
    })
    return () => {
      cancelled = true
      cancelWait()
    }
  }, [clientId])
  return allowed
}

export type TemplatesProbe = { show: boolean; admin: boolean }

/**
 * One request answers two questions: may this person see 邮件模板, and are they a Magic Engine
 * global admin (the server's `canEditSettings`: global-admin email AND not limited to one client).
 * `admin` drives UI visibility only (CRM v2 chrome); the APIs keep their own checks.
 */
export function useTemplatesProbe(clientId: string): TemplatesProbe {
  const [probe, setProbe] = useState<TemplatesProbe>(() => {
    const hit = fresh(templatesCache.get(clientId))
    return { show: hit?.show === true, admin: hit?.admin === true }
  })
  useEffect(() => {
    const cached = fresh(templatesCache.get(clientId))
    if (cached !== null) {
      setProbe({ show: cached.show, admin: cached.admin })
      return
    }
    let cancelled = false
    let retryTimer: number | undefined
    // One failed or slow answer must not leave an admin on the old nav for the whole visit:
    // retry twice (2s, then 5s later). Answers are only cached when they are real answers.
    const attempt = (n: number) => {
      void (async () => {
        let ok = false
        try {
          const res = await fetch(`/api/clients/${clientId}/crm/email-templates`)
          if (res.ok) {
            const json = (await res.json()) as { featureState?: string; canEditSettings?: boolean }
            const admin = json.canEditSettings === true
            const show = json.featureState === 'ready' || admin
            templatesCache.set(clientId, { show, admin, at: Date.now() })
            if (!cancelled) setProbe({ show, admin })
            ok = true
          } else if (res.status < 500) {
            ok = true // 401/403/404 are definitive answers: no retry, nothing cached
          }
        } catch {
          // Cannot read it: hide, and do not cache.
        }
        if (!ok && !cancelled && n < PROBE_RETRY_MS.length) {
          retryTimer = window.setTimeout(() => attempt(n + 1), PROBE_RETRY_MS[n])
        }
      })()
    }
    const cancelWait = afterCrmListReady(() => attempt(0))
    return () => {
      cancelled = true
      cancelWait()
      window.clearTimeout(retryTimer)
    }
  }, [clientId])
  return probe
}

export function useTemplatesAccess(clientId: string): boolean {
  return useTemplatesProbe(clientId).show
}
