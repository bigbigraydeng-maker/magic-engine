import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { listPendingDrafts } from '@/lib/reports/monthly-deck-store'

/** GET /api/reports/monthly-decks — Magic Lab admins: every draft waiting for FDE review. */
export async function GET() {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) {
    return NextResponse.json({ success: false, error: admin.error }, { status: admin.status })
  }
  try {
    const drafts = await listPendingDrafts()
    return NextResponse.json({ success: true, drafts })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
