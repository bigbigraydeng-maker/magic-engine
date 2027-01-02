/**
 * GET /deck/[token] — customer-facing private read-only monthly deck. No login.
 *
 * Security: 256-bit random token, only its sha256 is stored. Unknown, malformed, expired,
 * revoked and unpublished links all return the same 404 page (no reason leaked). Content comes
 * only from the sanitised snapshot stored on the one matching row (no other client's data is
 * ever queried). Never indexed, never cached.
 */
import { NextRequest } from 'next/server'
import { findByTokenHash } from '@/lib/reports/monthly-deck-store'
import {
  hashShareToken,
  isWellFormedShareToken,
  normalizeOverrides,
  sanitizeReportForClient,
  shareLinkState,
} from '@/lib/reports/monthly-deck-share'
import { buildDeckExportHtml } from '@/app/dashboard/reports/[clientId]/monthly/_components/exportDeckHtml'

export const dynamic = 'force-dynamic'

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Type': 'text/html; charset=utf-8',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
}

const UNAVAILABLE_HTML = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>链接不可用</title></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f5f1e8;color:#111"><p style="text-align:center;padding:24px">此链接已失效或不存在。<br>请联系发给你链接的顾问获取新的链接。</p></body></html>`

function unavailable(): Response {
  return new Response(UNAVAILABLE_HTML, { status: 404, headers: SECURITY_HEADERS })
}

export async function GET(_req: NextRequest, { params }: { params: { token: string } }) {
  if (!isWellFormedShareToken(params.token)) return unavailable()
  try {
    const row = await findByTokenHash(hashShareToken(params.token))
    if (!row || shareLinkState(row) !== 'ok') return unavailable()
    // Re-sanitise on read: a snapshot written by any older code path still cannot leak internals.
    const html = buildDeckExportHtml(
      sanitizeReportForClient(row.report_snapshot),
      normalizeOverrides(row.overrides),
    )
    return new Response(html, { status: 200, headers: SECURITY_HEADERS })
  } catch {
    return new Response(UNAVAILABLE_HTML, { status: 503, headers: SECURITY_HEADERS })
  }
}
