import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { revokeDraft } from '@/lib/reports/monthly-deck-store'

type Ctx = { params: { clientId: string; draftId: string } }

/** POST — FDE withdraws a published link. The link is dead immediately. */
export async function POST(_req: NextRequest, { params }: Ctx) {
  const access = await requireOperatorAccess(params.clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }
  try {
    const ok = await revokeDraft({
      clientId: params.clientId,
      draftId: params.draftId,
      email: access.user.email ?? null,
    })
    if (!ok) {
      return NextResponse.json({ success: false, error: 'Draft not found or not published' }, { status: 409 })
    }
    return NextResponse.json({ success: true })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
