/**
 * Social comment auto-answer — replay of held comments.
 *
 * POST → re-plans this client's comments that are still waiting (nothing sent)
 * under the client's current auto-answer mode:
 *   off      refused (409)
 *   dry_run  stores the intended texts on each row and returns them as a table
 *   live     sends, for comments at most 7 days old the Page has not answered
 *
 * Body: { days?: number }  (default 30, at most 30; a live replay never looks
 * further back than 7 days). At most 40 rows per call.
 * Admin tier only.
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
  // A replay sends (or plans) messages to real customers in bulk: admin tier
  // only, like turning the mode on. Client-tier accounts pass the gate above
  // for other routes, not for this one.
  if (access.tier !== 'admin') {
    return NextResponse.json({ error: '只有 Magic Engine 内部人员可以重算留给人的留言。' }, { status: 403 })
  }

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
