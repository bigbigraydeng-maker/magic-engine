/**
 * GET /auth/callback?code=<code>&next=<path>
 *
 * Server-side OAuth callback handler. Exchanges the PKCE authorization code
 * entirely on the server so the code verifier is read from the incoming
 * request cookies (set by /api/auth/google-login) — no client-side
 * createBrowserClient needed, no localStorage/cookie mismatch.
 *
 * All redirects use APP_URL (via getPublicOrigin) instead of request.url
 * because on Render, request.url is the internal localhost:PORT address.
 */

import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPermissions } from '@/lib/auth/whitelist'
import { getPublicOrigin } from '@/lib/auth/public-origin'
import { safeInternalPath } from '@/lib/auth/safe-internal-path'
import { grantSignupBonus } from '@/lib/mtc/grant-signup-bonus'
import { resolveSelfServeLanding } from '@/lib/auth/self-serve-routing'
import { ensureSelfServeClientForEmail } from '@/lib/auth/self-serve-client'

function stringMetadata(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

export async function GET(request: NextRequest) {
  const origin = getPublicOrigin(request)
  const { searchParams } = new URL(request.url)
  const code = searchParams.get('code')
  const next = searchParams.get('next') ?? '/dashboard'
  const safePath = safeInternalPath(next, '/dashboard')
  const selfServeIntent = searchParams.get('intent') === 'self_serve'
  const loginPath = selfServeIntent
    ? '/portal/register'
    : safePath.startsWith('/portal') || safePath === '/prospect' ? '/portal/login' : '/login'
  const failedUrl = `${origin}${loginPath}?error=auth_failed&next=${encodeURIComponent(safePath)}`

  if (!code) {
    return NextResponse.redirect(failedUrl)
  }

  const cookieStore = cookies()
  const pendingCookies: Array<{ name: string; value: string; options?: Record<string, unknown> }> = []

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() { return cookieStore.getAll() },
        setAll(list) {
          list.forEach(({ name, value, options }) => {
            pendingCookies.push({ name, value, options: options as Record<string, unknown> })
          })
        },
      },
    },
  )

  const { error } = await supabase.auth.exchangeCodeForSession(code)

  if (error) {
    console.error('[auth/callback] exchangeCodeForSession:', error.message)
    return NextResponse.redirect(failedUrl)
  }

  // Determine redirect destination based on user type
  const { data: { user } } = await supabase.auth.getUser()
  let destination = safePath

  if (user?.email) {
    const email = user.email.toLowerCase()
    const adminPerms = getUserPermissions(email)

    if (adminPerms?.role === 'admin') {
      destination = safePath.startsWith('/dashboard') ? safePath : '/dashboard'
    } else {
      // Fetch all access rows for this email in one query
      const { data: accessRows } = await supabaseAdmin
        .from('client_portal_users')
        .select('client_id, access_type')
        .eq('email', email)

      // Portal users (access_type = 'portal' | 'both' | 'self_serve') → /portal/[clientId]
      let selfServeRow = accessRows?.find(r => r.access_type === 'self_serve')
      const portalRow = accessRows?.find(r => r.access_type === 'portal' || r.access_type === 'both')
      // Dashboard/FDE users (access_type = 'dashboard' | 'fde' | 'both') → /dashboard/clients/[clientId]
      const dashboardRow = accessRows?.find(r =>
        r.access_type === 'dashboard' || r.access_type === 'fde' || r.access_type === 'both'
      )
      let selfServeRegistrationFailed = false

      if (!selfServeRow?.client_id && !portalRow && !dashboardRow && selfServeIntent) {
        try {
          const displayName =
            stringMetadata(user.user_metadata?.full_name) ??
            stringMetadata(user.user_metadata?.name)
          const ensured = await ensureSelfServeClientForEmail({ email, displayName })
          selfServeRow = { client_id: ensured.clientId, access_type: 'self_serve' }
        } catch (err) {
          console.error('[auth/callback] self-serve Google registration failed:', err)
          selfServeRegistrationFailed = true
          destination = `/portal/register?error=auth_failed&next=${encodeURIComponent(safePath)}`
        }
      }

      if (selfServeRegistrationFailed) {
        // Keep the failure destination set above.
      } else if (selfServeRow?.client_id) {
        // Grant 500 MTC welcome bonus on first login for self_serve clients
        const bonusGranted = await grantSignupBonus(selfServeRow.client_id).catch(() => false)
        destination = await resolveSelfServeLanding(selfServeRow.client_id, safePath, bonusGranted)
      } else if (portalRow?.client_id) {
        destination = `/portal/${portalRow.client_id}`
      } else if (dashboardRow?.client_id) {
        destination = `/dashboard/clients/${dashboardRow.client_id}`
      } else if (safePath === '/prospect') {
        destination = '/prospect'
      } else {
        const { data: scanJob } = await supabaseAdmin
          .from('public_scan_jobs')
          .select('id')
          .eq('email', email)
          .limit(1)
          .maybeSingle()
        if (scanJob?.id) destination = '/prospect'
      }
    }
  }

  const response = NextResponse.redirect(`${origin}${destination}`)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  pendingCookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options as any))
  return response
}
