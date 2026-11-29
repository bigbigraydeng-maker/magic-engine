/**
 * Social comment auto-answer — replay of held comments.
 *
 * POST → re-plans this client's comments that are still waiting (nothing sent)
 * under the client's current auto-answer mode:
 *   off      refused (409)
 *   dry_run  stores the intended texts on each row and returns them as a table
 *   live     sends, for comments at most 7 days old the Page has not answered
 *
 * Body: { days?: number }  (default 30, at most 30). At most 40 rows per call.
 * Same access gate as the other comment auto-reply routes.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireDashboardClientAccess } from '@/lib/auth/client-access'
import { reprocessHeldComments, REPLAY_MAX_DAYS } from '@/lib/social/comment-auto-answer-replay'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: clientId } = await params
  const access = await requireDashboardClientAccess(clientId)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  // An empty body means "the default window".
  let body: { days?: unknown } = {}
  const raw = await req.text()
  if (raw.trim().length > 0) {
    try {
      body = JSON.parse(raw) as { days?: unknown }
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    }
  }

  const days = body?.days
  if (days !== undefined && (typeof days !== 'number' || !Number.isFinite(days) || days < 1 || days > REPLAY_MAX_DAYS)) {
    return NextResponse.json({ error: `days must be a number from 1 to ${REPLAY_MAX_DAYS}` }, { status: 400 })
  }

  const result = await reprocessHeldComments(clientId, { days })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  return NextResponse.json(result)
}
