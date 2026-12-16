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
 *
 * Answers are also kept in session storage and concurrent callers share one request, so a
 * full page load right after another shows the right chrome at once and the endpoint is not
 * hit once per component.
 */

import { useEffect, useLayoutEffect, useState } from 'react'
import { afterCrmListReady } from '@/lib/crm/list-ready'

const PROBE_TTL_MS = 5 * 60 * 1000
const PROBE_RETRY_MS = [2000, 5000]
const SESSION_PREFIX = 'me.crm.probe.v1.'

type BookingsEntry = { ok: boolean; at: number }
type TemplatesEntry = { show: boolean; admin: boolean; at: number }
type ProbeOutcome =
  | { kind: 'ok'; entry: TemplatesEntry }
  | { kind: 'final' } // 401/403/404: a definite "no"; nothing cached
  | { kind: 'error' } // 5xx or network failure; worth retrying

const bookingsCache = new Map<string, BookingsEntry>()
const templatesCache = new Map<string, TemplatesEntry>()
/** One request per client at a time, however many components ask. */
const bookingsInflight = new Map<string, Promise<BookingsEntry | 'error'>>()
const templatesInflight = new Map<string, Promise<ProbeOutcome>>()

/** useLayoutEffect on the client (runs before paint), useEffect on the server (avoids the SSR warning). */
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The session key the shell's inline script reads before the page paints (see CrmWorkspaceShell). */
export function crmTemplatesProbeSessionKey(clientId: string): string {
  return `${SESSION_PREFIX}templates.${clientId}`
}
const bookingsSessionKey = (clientId: string) => `${SESSION_PREFIX}bookings.${clientId}`

function sessionRead<T extends { at: number }>(key: string): T | null {
  try {
    const raw = window.sessionStorage.getItem(key)
    if (raw === null) return null
    const parsed = JSON.parse(raw) as T
    return typeof parsed?.at === 'number' ? parsed : null
  } catch {
    return null
  }
}

function sessionWrite(key: string, value: object): void {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage blocked or full: the in-memory cache still works for this page view.
  }
}

/** Test hook: forget every cached probe answer (memory, in-flight requests and session storage). */
export function resetCrmNavProbeCache(): void {
  bookingsCache.clear()
  templatesCache.clear()
  bookingsInflight.clear()
  templatesInflight.clear()
  try {
    const keys: string[] = []
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i)
      if (k !== null && k.startsWith(SESSION_PREFIX)) keys.push(k)
    }
    keys.forEach((k) => window.sessionStorage.removeItem(k))
  } catch {
    // No session storage in this environment.
  }
}

function fresh<T extends { at: number }>(hit: T | undefined | null): T | null {
  return hit !== undefined && hit !== null && Date.now() - hit.at <= PROBE_TTL_MS ? hit : null
}

/** Memory first, then session storage (so a full page load right after another keeps the answer). */
function loadBookings(clientId: string): BookingsEntry | null {
  const mem = fresh(bookingsCache.get(clientId))
  if (mem !== null) return mem
  const stored = fresh(sessionRead<BookingsEntry>(bookingsSessionKey(clientId)))
  if (stored !== null) bookingsCache.set(clientId, stored)
  return stored
}

function loadTemplates(clientId: string): TemplatesEntry | null {
  const mem = fresh(templatesCache.get(clientId))
  if (mem !== null) return mem
  const stored = fresh(sessionRead<TemplatesEntry>(crmTemplatesProbeSessionKey(clientId)))
  if (stored !== null) templatesCache.set(clientId, stored)
  return stored
}

function fetchBookings(clientId: string): Promise<BookingsEntry | 'error'> {
  const running = bookingsInflight.get(clientId)
  if (running !== undefined) return running
  const p = (async (): Promise<BookingsEntry | 'error'> => {
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/bookings/access`)
      if (res.status === 200 || res.status === 403 || res.status === 404) {
        const entry = { ok: res.status === 200, at: Date.now() }
        bookingsCache.set(clientId, entry)
        sessionWrite(bookingsSessionKey(clientId), entry)
        return entry
      }
      // Other statuses: hidden now, not cached.
      return { ok: false, at: 0 }
    } catch {
      return 'error' // Network error: stay hidden and do not cache, so the next page retries.
    } finally {
      bookingsInflight.delete(clientId)
    }
  })()
  bookingsInflight.set(clientId, p)
  return p
}

export function useBookingsAccess(clientId: string): boolean {
  const [allowed, setAllowed] = useState(() => fresh(bookingsCache.get(clientId))?.ok === true)
  useIsoLayoutEffect(() => {
    const hit = loadBookings(clientId)
    if (hit !== null) setAllowed(hit.ok)
  }, [clientId])
  useEffect(() => {
    const cached = loadBookings(clientId)
    setAllowed(cached?.ok === true)
    if (cached !== null) return
    let cancelled = false
    const cancelWait = afterCrmListReady(() => {
      void fetchBookings(clientId).then((entry) => {
        if (entry !== 'error' && !cancelled) setAllowed(entry.ok)
      })
    })
    return () => {
      cancelled = true
      cancelWait()
    }
  }, [clientId])
  return allowed
}

/** `known` is false until a real answer (or a definite failure) is in; the shell paints a neutral bar until then. */
export type TemplatesProbe = { show: boolean; admin: boolean; known: boolean }

function fetchTemplates(clientId: string): Promise<ProbeOutcome> {
  const running = templatesInflight.get(clientId)
  if (running !== undefined) return running
  const p = (async (): Promise<ProbeOutcome> => {
    try {
      const res = await fetch(`/api/clients/${clientId}/crm/email-templates`)
      if (res.ok) {
        const json = (await res.json()) as { featureState?: string; canEditSettings?: boolean }
        const admin = json.canEditSettings === true
        const entry = { show: json.featureState === 'ready' || admin, admin, at: Date.now() }
        templatesCache.set(clientId, entry)
        sessionWrite(crmTemplatesProbeSessionKey(clientId), entry)
        return { kind: 'ok', entry }
      }
      return res.status < 500 ? { kind: 'final' } : { kind: 'error' }
    } catch {
      return { kind: 'error' }
    } finally {
      templatesInflight.delete(clientId)
    }
  })()
  templatesInflight.set(clientId, p)
  return p
}

const UNKNOWN: TemplatesProbe = { show: false, admin: false, known: false }
const NO: TemplatesProbe = { show: false, admin: false, known: true }
const fromEntry = (e: TemplatesEntry): TemplatesProbe => ({ show: e.show, admin: e.admin, known: true })

/**
 * One request answers two questions: may this person see 邮件模板, and are they a Magic Engine
 * global admin (the server's `canEditSettings`: global-admin email AND not limited to one client).
 * `admin` drives UI visibility only (CRM v2 chrome); the APIs keep their own checks.
 *
 * The first render never reads session storage (the server cannot, and the two must agree);
 * a layout effect applies a cached answer before the browser paints, so a second page load
 * shows the right chrome at once. Concurrent callers share one request.
 */
export function useTemplatesProbe(clientId: string): TemplatesProbe {
  const [probe, setProbe] = useState<TemplatesProbe>(() => {
    const hit = fresh(templatesCache.get(clientId))
    return hit === null ? UNKNOWN : fromEntry(hit)
  })
  useIsoLayoutEffect(() => {
    const hit = loadTemplates(clientId)
    if (hit !== null) setProbe(fromEntry(hit))
  }, [clientId])
  useEffect(() => {
    const cached = loadTemplates(clientId)
    if (cached !== null) {
      setProbe(fromEntry(cached))
      return
    }
    let cancelled = false
    let retryTimer: number | undefined
    // One failed or slow answer must not leave an admin on the old nav for the whole visit:
    // retry twice (2s, then 5s later). Answers are only cached when they are real answers.
    const attempt = (n: number) => {
      void fetchTemplates(clientId).then((outcome) => {
        if (cancelled) return
        if (outcome.kind === 'ok') {
          setProbe(fromEntry(outcome.entry))
          return
        }
        setProbe((prev) => (prev.known ? prev : NO))
        if (outcome.kind === 'error' && n < PROBE_RETRY_MS.length) {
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
