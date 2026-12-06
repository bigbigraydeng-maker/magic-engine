/**
 * GET /api/clients/[id]/youtube/status?workOrderIds=<uuid>,<uuid>&recent=1
 *
 * Newest YouTube Shorts result per factory work order, in plain words, so the person who clicked go-public can see
 * whether YouTube went public and, if not, why. `workOrderIds` asks for those films; `recent=1` adds every film of
 * this client with a YouTube result in the last 7 days (with its title), so a result stays visible after the film
 * has left the week card's list. Read-only. Internal admins only (the text can name review gaps).
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { latestYouTubeResults, recentYouTubeResults, type LatestYouTubeResult } from '@/lib/youtube-publish/store'
import { receiptText } from '@/lib/youtube-publish/receipt-text'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_IDS = 50
const RECENT_MS = 7 * 24 * 60 * 60 * 1000

function view(r: LatestYouTubeResult & { title?: string | null }) {
  return {
    status: r.status,
    published: r.status === 'published',
    text: receiptText(r),
    videoId: r.videoId,
    at: r.createdAt,
    ...(r.title !== undefined ? { title: r.title } : {}),
  }
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  const recent = req.nextUrl.searchParams.get('recent') === '1'
  const raw = req.nextUrl.searchParams.get('workOrderIds') ?? ''
  const ids = [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))]
  if ((!recent && ids.length === 0) || ids.length > MAX_IDS || !ids.every((id) => UUID.test(id))) {
    return NextResponse.json({ error: `Provide 1-${MAX_IDS} work order uuids, or recent=1` }, { status: 400 })
  }
  try {
    const [recentRows, idRows] = await Promise.all([
      recent ? recentYouTubeResults(params.id, new Date(Date.now() - RECENT_MS).toISOString()) : Promise.resolve([]),
      ids.length > 0 ? latestYouTubeResults(params.id, ids) : Promise.resolve([]),
    ])
    // A film asked for by id shows its newest result even when that is older than 7 days; the title comes with
    // the recent read when there is one.
    const titleOf = new Map(recentRows.map((r) => [r.workOrderId, r.title]))
    const results = Object.fromEntries([
      ...recentRows.map((r) => [r.workOrderId, view(r)] as const),
      ...idRows.map((r) => [r.workOrderId, view({ ...r, ...(titleOf.has(r.workOrderId) ? { title: titleOf.get(r.workOrderId) } : {}) })] as const),
    ])
    return NextResponse.json({ results })
  } catch {
    return NextResponse.json({ error: 'Could not read YouTube results' }, { status: 502 })
  }
}
