/**
 * /api/clients/[id]/youtube/title — give one film its own YouTube title, leaving its Facebook caption alone.
 *
 * POST { workOrderId, title, note, dryRun? }
 *   -> runs the same pre-upload checks the staging job runs, on the new title (title words seen or heard in the
 *      footage, no price, best frame, website evidence, a matching documentary episode). Only if all pass, and the
 *      film has no copy on YouTube yet, is the title stored in the work order with who set it, when, why and what it
 *      replaced. `dryRun: true` runs the checks and saves nothing. The session's admin is stored as the setter.
 *
 * Internal admins only. Touches nothing on YouTube and never makes anything public: the next private upload uses
 * the stored title, and going public still needs all seven gates.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { parseTitleInput, recordYouTubeTitle } from '@/lib/youtube-publish/youtube-title'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  const parsed = parseTitleInput(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  try {
    const result = await recordYouTubeTitle(params.id, parsed.input, admin.user.email ?? 'admin')
    if (!result.ok) {
      return NextResponse.json({ error: result.error, ...(result.checks ? { checks: result.checks } : {}), noPublish: true }, { status: result.status })
    }
    return NextResponse.json({ ...result, noPublish: true })
  } catch {
    return NextResponse.json({ error: 'Could not check or store the title' }, { status: 502 })
  }
}
