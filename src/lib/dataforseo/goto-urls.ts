/**
 * DataForSEO Goto URL Converter — turns Google `/goto?url=…` redirect links back
 * into the real destination.
 *
 * Google wraps SERP links in encrypted redirects that cannot be decoded locally.
 * Live SERP requests only return part of them resolved (Google throttles per
 * results page), so AI Overview references often arrive as `google.co.nz/goto`.
 *
 * Endpoint: POST /v3/appendix/goto_url_converter — up to 100 links per task,
 * $0.001 per task. `url: null` means the link could not be resolved (e.g. expired).
 * Docs: https://docs.dataforseo.com/v3/appendix/goto_url_converter/
 */

import { validateEnvVar } from '@/lib/validation-utils'

const CONVERTER_URL = 'https://api.dataforseo.com/v3/appendix/goto_url_converter'
export const GOTO_URLS_PER_TASK = 100
export const GOTO_COST_PER_TASK_USD = 0.001
const REQUEST_TIMEOUT_MS = 180_000

const GOOGLE_HOST_RE = /^(?:www\.)?google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/i

/** True for a Google redirect link whose real destination is hidden. */
export function isGoogleGotoUrl(input: string): boolean {
  try {
    const parsed = new URL(input)
    return GOOGLE_HOST_RE.test(parsed.hostname) && parsed.pathname === '/goto'
  } catch {
    return false
  }
}

export interface GotoResolution {
  /** goto link → real URL. Links that could not be resolved are absent. */
  resolved: Map<string, string>
  tasksSent: number
  /** One message per failed batch; the links in it stay unresolved. */
  errors: string[]
}

interface ConverterResponse {
  tasks?: Array<{
    status_code?: number
    status_message?: string
    result?: Array<{ goto?: string | null; url?: string | null }> | null
  }>
}

async function convertBatch(urls: string[], auth: string): Promise<Array<[string, string]>> {
  const res = await fetch(CONVERTER_URL, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ goto_urls: urls }]),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`DataForSEO goto converter error: ${res.status}`)

  const json = await res.json() as ConverterResponse
  const task = json.tasks?.[0]
  if (task?.status_code !== 20000) {
    throw new Error(
      `DataForSEO goto converter task ${task?.status_code ?? 'missing'}: ${task?.status_message ?? 'unknown'}`,
    )
  }

  return (task.result ?? []).flatMap((r): Array<[string, string]> =>
    r.goto && r.url && !isGoogleGotoUrl(r.url) ? [[r.goto, r.url]] : [],
  )
}

/** Resolve goto links in batches of 100. A failed batch is reported, never thrown. */
export async function resolveGotoUrls(urls: string[]): Promise<GotoResolution> {
  const unique = Array.from(new Set(urls.filter(isGoogleGotoUrl)))
  const out: GotoResolution = { resolved: new Map(), tasksSent: 0, errors: [] }
  if (unique.length === 0) return out

  const login = validateEnvVar('DATAFORSEO_LOGIN')
  const password = validateEnvVar('DATAFORSEO_PASSWORD')
  const auth = `Basic ${Buffer.from(`${login}:${password}`).toString('base64')}`

  const batches: string[][] = []
  for (let i = 0; i < unique.length; i += GOTO_URLS_PER_TASK) {
    batches.push(unique.slice(i, i + GOTO_URLS_PER_TASK))
  }
  out.tasksSent = batches.length

  const settled = await Promise.allSettled(batches.map(b => convertBatch(b, auth)))
  for (const s of settled) {
    if (s.status === 'fulfilled') {
      for (const [goto, url] of s.value) out.resolved.set(goto, url)
    } else {
      out.errors.push(s.reason instanceof Error ? s.reason.message : String(s.reason))
    }
  }
  return out
}
