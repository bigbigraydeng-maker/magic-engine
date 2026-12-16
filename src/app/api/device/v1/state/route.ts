/**
 * GET /api/device/v1/state — what the Magic Engine desk device should show now.
 *
 * Auth: `Authorization: Bearer me_live_…` from client_api_keys whose ONLY scope
 * is `read:device` (see src/lib/desk-device/scope.ts). Any other key → 403, so a
 * device key leaking cannot read anything else, and an MCP key cannot be used
 * on a desk screen. Read-only: no writes besides the shared last_used_at touch.
 *
 * Spec: docs/specs/2026-12-11-desk-device-state-api.md
 */
import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase'
import { extractBearer, verifyApiKey } from '@/lib/auth/api-key-access'
import { isDeskDeviceKey } from '@/lib/desk-device/scope'
import { DeskLoadError, loadDeskInputs } from '@/lib/desk-device/load'
import { buildDeskState } from '@/lib/desk-device/state'
import { allowDeskCall } from '@/lib/desk-device/rate-limit'

export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }

function fail(status: number, code: string): NextResponse {
  return NextResponse.json({ error: code }, { status, headers: NO_STORE })
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const token = extractBearer(request.headers.get('authorization'))
  const verified = await verifyApiKey(token, { expectedKind: 'client' })
  if (!verified.ok) return fail(verified.reason === 'lookup_error' ? 503 : 401, 'invalid_key')
  if (verified.auth.kind !== 'client' || !isDeskDeviceKey(verified.auth.scopes)) return fail(403, 'not_a_device_key')
  if (!allowDeskCall(verified.auth.keyId, Date.now())) return fail(429, 'too_many_requests')

  try {
    const now = new Date()
    const inputs = await loadDeskInputs(supabaseAdmin, verified.auth.clientId, now)
    return NextResponse.json(buildDeskState(inputs), { headers: NO_STORE })
  } catch (error) {
    if (error instanceof DeskLoadError) return fail(503, error.message)
    console.error('[device/state] load failed', { keyId: verified.auth.keyId, error })
    return fail(503, 'unavailable')
  }
}
