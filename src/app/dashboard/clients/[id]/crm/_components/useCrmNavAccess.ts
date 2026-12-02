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
const PROBE_RETRY_MS = [2000, 5000]
const bookingsCache = new Map<string, { ok: boolean; at: number }>()
const templatesCache = new Map<string, { show: boolean; admin: boolean; at: number }>()
const bookingsInflight = new Map<string, Promise<boolean | null>>()
const templatesInflight = new Map<string, Promise<TemplatesResult>>()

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

/**
 * answer: cached for the TTL. final: 401/403/404, a definitive "no" (no retry, nothing cached).
 * retry: 5xx or network error (nothing cached; the caller may try again).
 */
type TemplatesResult = { kind: 'answer'; probe: TemplatesProbe } | { kind: 'final' } | { kind: 'retry' }

function fetchTemplatesProbe(clientId: string): Promise<TemplatesResult> {
  return shared(templatesInflight, clientId, async (): Promise<TemplatesResult> => {
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/email-templates`)
      if (res.ok) {
        const json = (await res.json()) as { featureState?: string; canEditSettings?: boolean }
        const admin = json.canEditSettings === true
        const show = json.featureState === 'ready' || admin
        templatesCache.set(clientId, { show, admin, at: Date.now() })
        return { kind: 'answer', probe: { show, admin } }
      }
      return res.status < 500 ? { kind: 'final' } : { kind: 'retry' }
    } catch {
      return { kind: 'retry' }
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
    let retryTimer: number | undefined
    // One failed or slow answer must not leave an admin on the old nav for the whole visit:
    // retry twice (2s, then 5s later). Answers are only cached when they are real answers.
    const attempt = (n: number) => {
      void fetchTemplatesProbe(clientId).then((result) => {
        if (cancelled) return
        if (result.kind === 'answer') setProbe(result.probe)
        if (result.kind === 'retry' && n < PROBE_RETRY_MS.length) {
          retryTimer = window.setTimeout(() => attempt(n + 1), PROBE_RETRY_MS[n])
        }
      })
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
