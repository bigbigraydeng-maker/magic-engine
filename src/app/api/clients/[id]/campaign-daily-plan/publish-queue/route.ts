/**
 * POST /api/clients/[id]/campaign-daily-plan/publish-queue
 *
 * Creates a no-publish handoff receipt for the reviewed Daily Plan Facebook
 * Posts and emits an Inngest event for the next workflow stage. This route
 * never creates legacy content board rows, schedules, publishes, or calls a
 * publishing provider. The checks and the write live in
 * `@/lib/campaign/daily-plan-publish-queue` (shared with the system's standing
 * authorisation, so both write the same receipt).
 */
import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { CampaignDailyPublishQueueCommandSchema } from '@/lib/campaign/daily-plan'
import { writePublishQueueReceipt } from '@/lib/campaign/daily-plan-publish-queue'

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : JSON.stringify(error)
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const clientId = params.id
  const access = await requirePaidClientAccess(clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }

  const parsed = CampaignDailyPublishQueueCommandSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: 'INVALID_PUBLISH_QUEUE_COMMAND', details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  try {
    const outcome = await writePublishQueueReceipt({ clientId, command: parsed.data, createdByUserId: access.user.id })
    if (outcome.ok) return NextResponse.json({ success: true, changed: outcome.changed, receipt: outcome.receipt })
    return NextResponse.json(
      { success: false, error: outcome.error, ...(outcome.not_ready ? { not_ready: outcome.not_ready } : {}) },
      { status: outcome.status }
    )
  } catch (error: unknown) {
    return NextResponse.json({ success: false, error: errorMessage(error) }, { status: 500 })
  }
}
