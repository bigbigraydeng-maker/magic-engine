/**
 * GET /api/clients/[id]/youtube/outlet → { connected: boolean }
 *
 * Whether this client's YouTube Shorts outlet is truly connected (bound target channel + a live authorization
 * for exactly that channel), so the week card only says "Facebook + YouTube Shorts" when a click would really
 * reach YouTube. Read-only, configuration only; no channel id or authorization detail leaves the server.
 * Internal admins only, like the go-public it describes.
 */
import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { readYouTubeOutlet } from '@/lib/youtube-publish/outlet'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  try {
    const outlet = await readYouTubeOutlet(params.id)
    return NextResponse.json({ connected: outlet.connected })
  } catch {
    return NextResponse.json({ error: 'Could not read the YouTube outlet' }, { status: 502 })
  }
}
