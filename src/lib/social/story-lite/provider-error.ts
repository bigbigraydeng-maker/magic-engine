/**
 * What Facebook said when a story was not sent, in a shape that is safe to keep in the run log.
 *
 * Reads the thrown value structurally (no import of the publish error class). Every string is scrubbed again
 * here even though the adapter already redacts: the run log is permanent, so a token must not depend on one
 * caller having remembered it.
 */
import { sanitizeError } from '@/lib/ads-tracking-preflight/sanitize'

export interface ProviderErrorDetail {
  /** upload / publish (photo) or start / upload / finish (video); null when the failure was not tagged. */
  step: string | null
  http_status: number | null
  graph_code: number | null
  graph_subcode: number | null
  message: string
}

/** Room for Facebook's sentence plus our own label and the "what was left behind" suffix. */
const MAX_MESSAGE_CHARS = 600

/** Meta tokens shorter than the generic long-run rule still start with "EA"; `OAuth x` is the upload header. */
const TOKEN_SHAPES: Array<[RegExp, string]> = [
  [/\bEA[A-Za-z0-9]{15,}/g, '[hidden]'],
  [/\bOAuth\s+[^\s"',;]+/gi, 'OAuth [hidden]'],
  // JSON-quoted key, app-id|secret, and a password inside a URL
  [/(access_token|client_secret|appsecret_proof)(["']\s*:\s*["'])[^"']+/gi, '$1$2[hidden]'],
  [/\b\d{10,}\|[A-Za-z0-9_-]{16,}/g, '[hidden]'],
  [/(https?:\/\/)[^\s/@"']+:[^\s/@"']+@/g, '$1[hidden]@'],
  // query strings can carry signatures or keys; the path is enough to recognise the request
  [/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/g, '$1?[hidden]'],
]

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function providerErrorDetail(error: unknown, secrets: readonly string[]): ProviderErrorDetail {
  // never throws: it runs between a send and its settle, where a throw would strand the item
  try {
    return readDetail(error, secrets)
  } catch {
    return { step: null, http_status: null, graph_code: null, graph_subcode: null, message: 'unreadable error' }
  }
}

function readDetail(error: unknown, secrets: readonly string[]): ProviderErrorDetail {
  const fields = typeof error === 'object' && error !== null ? (error as Record<string, unknown>) : {}
  const raw = error instanceof Error ? error.message : String(error)
  // the URI-encoded form of a token is what appears inside a URL
  const known = secrets.flatMap((secret) => [secret, encodeURIComponent(secret)])
  // shapes and known values first, truncation (inside sanitizeError) last
  let text = raw
  for (const secret of known) if (secret.length >= 6) text = text.split(secret).join('[hidden]')
  for (const [shape, replacement] of TOKEN_SHAPES) text = text.replace(shape, replacement)
  return {
    step: typeof fields.step === 'string' ? fields.step : null,
    http_status: numberOrNull(fields.httpStatus),
    graph_code: numberOrNull(fields.graphCode),
    graph_subcode: numberOrNull(fields.graphSubcode),
    message: sanitizeError(text, known, MAX_MESSAGE_CHARS),
  }
}
