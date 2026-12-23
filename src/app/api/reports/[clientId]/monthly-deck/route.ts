import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { listDraftsForClient } from '@/lib/reports/monthly-deck-store'

/** GET /api/reports/[clientId]/monthly-deck — FDE only: drafts and links for one client. */
export async function GET(_req: NextRequest, { params }: { params: { clientId: string } }) {
  const access = await requireOperatorAccess(params.clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }
  try {
    const drafts = await listDraftsForClient(params.clientId)
    return NextResponse.json({ success: true, drafts })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
