/**
 * GET /api/clients/[id]/youtube/status?workOrderIds=<uuid>,<uuid>
 *
 * Newest YouTube Shorts result for each listed factory work order, in plain words, so the person
 * who clicked go-public can see whether YouTube went public and, if not, why. Read-only.
 * Internal admins only (the text can name review gaps).
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { latestYouTubeResults } from '@/lib/youtube-publish/store'
import { receiptText } from '@/lib/youtube-publish/receipt-text'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 50

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  const raw = req.nextUrl.searchParams.get('workOrderIds') ?? ''
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))]
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((id) => UUID.test(id))) {
    return NextResponse.json({ error: `Provide 1-${MAX_IDS} work order uuids` }, { status: 400 })
  }
  try {
    const rows = await latestYouTubeResults(params.id, ids)
    const results = Object.fromEntries(rows.map((r) => [r.workOrderId, {
      status: r.status,
      published: r.status === 'published',
      text: receiptText(r),
      videoId: r.videoId,
      at: r.createdAt,
    }]))
    return NextResponse.json({ results })
  } catch {
    return NextResponse.json({ error: 'Could not read YouTube results' }, { status: 502 })
  }
}
