import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { publishDraft } from '@/lib/reports/monthly-deck-store'
import { clampShareDays, generateShareToken } from '@/lib/reports/monthly-deck-share'
import { getPublicOrigin } from '@/lib/auth/public-origin'

type Ctx = { params: { clientId: string; draftId: string } }

/**
 * POST { expiresInDays? } — FDE confirms publish. Creates the private link.
 * The full link is returned ONCE; only the token hash is stored. Nothing is sent to the client.
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  const access = await requireOperatorAccess(params.clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }
  let days: unknown
  try {
    days = ((await req.json()) as { expiresInDays?: unknown } | null)?.expiresInDays
  } catch {
    days = undefined
  }
  const expiresAt = new Date(Date.now() + clampShareDays(days) * 24 * 60 * 60 * 1000)
  const { token, hash } = generateShareToken()
  try {
    const ok = await publishDraft({
      clientId: params.clientId,
      draftId: params.draftId,
      tokenHash: hash,
      expiresAt,
      email: access.user.email ?? null,
    })
    if (!ok) {
      return NextResponse.json(
        { success: false, error: 'Draft not found or already published' },
        { status: 409 },
      )
    }
    const shareUrl = `${getPublicOrigin(req)}/deck/${token}`
    return NextResponse.json({ success: true, shareUrl, expiresAt: expiresAt.toISOString() })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
