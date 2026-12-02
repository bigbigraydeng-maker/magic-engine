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
 * compete with it for the server. Concurrent callers for the same client share one in-flight
 * request (the follow-up progress page mounts a GroupLink per group, each asking at once).
 */

import { useEffect, useState } from 'react'
import { afterCrmListReady } from '@/lib/crm/list-ready'

const PROBE_TTL_MS = 5 * 60 * 1000
const bookingsCache = new Map<string, { ok: boolean; at: number }>()
const templatesCache = new Map<string, { show: boolean; admin: boolean; at: number }>()
const bookingsInflight = new Map<string, Promise<boolean | null>>()
const templatesInflight = new Map<string, Promise<TemplatesProbe | null>>()

/** Test hook: forget every cached probe answer and in-flight request. */
export function resetCrmNavProbeCache(): void {
  bookingsCache.clear()
  templatesCache.clear()
  bookingsInflight.clear()
  templatesInflight.clear()
}

/** One shared request per key while it is in flight; the slot frees itself when it settles. */
function shared<T>(inflight: Map<string, Promise<T>>, key: string, run: () => Promise<T>): Promise<T> {
  const pending = inflight.get(key)
  if (pending !== undefined) return pending
  const p = run().finally(() => {
    if (inflight.get(key) === p) inflight.delete(key)
  })
  inflight.set(key, p)
  return p
}

/** null = network error (not cached, so the next page retries). */
function fetchBookingsAccess(clientId: string): Promise<boolean | null> {
  return shared(bookingsInflight, clientId, async () => {
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/bookings/access`)
      if (res.status === 200 || res.status === 403 || res.status === 404) {
        bookingsCache.set(clientId, { ok: res.status === 200, at: Date.now() })
      }
      return res.status === 200
    } catch {
      return null
    }
  })
}

/** null = not readable (non-2xx or error): hide, and do not cache. */
function fetchTemplatesProbe(clientId: string): Promise<TemplatesProbe | null> {
  return shared(templatesInflight, clientId, async () => {
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/email-templates`)
      if (!res.ok) return null
      const json = (await res.json()) as { featureState?: string; canEditSettings?: boolean }
      const admin = json.canEditSettings === true
      const show = json.featureState === 'ready' || admin
      templatesCache.set(clientId, { show, admin, at: Date.now() })
      return { show, admin }
    } catch {
      return null
    }
  })
}

function fresh<T extends { at: number }>(hit: T | undefined): T | null {
  return hit !== undefined && Date.now() - hit.at <= PROBE_TTL_MS ? hit : null
}

export type TemplatesProbe = { show: boolean; admin: boolean }

export function useBookingsAccess(clientId: string): boolean {
  const [allowed, setAllowed] = useState(() => fresh(bookingsCache.get(clientId))?.ok === true)
  useEffect(() => {
    const cached = fresh(bookingsCache.get(clientId))
    setAllowed(cached?.ok === true)
    if (cached !== null) return
    let cancelled = false
    const cancelWait = afterCrmListReady(() => {
      void fetchBookingsAccess(clientId).then((ok) => {
        if (ok !== null && !cancelled) setAllowed(ok)
      })
    })
    return () => {
      cancelled = true
      cancelWait()
    }
  }, [clientId])
  return allowed
}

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
    const cancelWait = afterCrmListReady(() => {
      void fetchTemplatesProbe(clientId).then((probe) => {
        if (probe !== null && !cancelled) setProbe(probe)
      })
    })
    return () => {
      cancelled = true
      cancelWait()
    }
  }, [clientId])
  return probe
}

export function useTemplatesAccess(clientId: string): boolean {
  return useTemplatesProbe(clientId).show
}
