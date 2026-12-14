/**
 * GET /api/clients/[id]/youtube/outlet → { connected: boolean, long_video_record_ready: boolean }
 *
 * Whether this client's YouTube Shorts outlet is truly connected (bound target channel + a live authorization
 * for exactly that channel), and whether anything records the long video linked in YouTube Studio yet (without it
 * that gate never passes, so no Short can go public). The week card names YouTube on its button only when both are
 * true. Read-only, configuration only; no channel id or authorization detail leaves the server.
 * Internal admins only, like the go-public it describes.
 */
import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { readYouTubeOutlet } from '@/lib/youtube-publish/outlet'
import { longVideoRecordReady } from '@/lib/youtube-publish/gates-loader'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  try {
    const outlet = await readYouTubeOutlet(params.id)
    return NextResponse.json({ connected: outlet.connected, long_video_record_ready: longVideoRecordReady() })
  } catch {
    return NextResponse.json({ error: 'Could not read the YouTube outlet' }, { status: 502 })
  }
}
