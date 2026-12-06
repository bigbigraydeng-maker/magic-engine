/**
 * /api/clients/[id]/youtube/long-video-link — the documentary link step of a private YouTube Short.
 *
 * GET  -> this client's private uploads as manual tasks: which Short, which documentary episode to set as its
 *         related video, the YouTube Studio page to do it (what / how / href), and which are already linked.
 * POST { videoId, episodeKey, linkedBy, linkedAt, readback: { method, observedText, observedAt }, screenshotUrl? }
 *      -> records that the related video was set in Studio and read back. Only the episode the Short's title
 *         matches is accepted, once per upload; the session's admin is stored as the recorder.
 *
 * Internal admins only. Touches nothing on YouTube and never makes anything public: the record is evidence for
 * the long-video gate, which the go-public click still has to pass with the other six.
 */
import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import {
  getDocumentaryEpisodes,
  linkTasks,
  listStagedForLink,
  parseLinkInput,
  recordLongVideoLink,
} from '@/lib/youtube-publish/long-video-link'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  try {
    const [staged, episodes] = await Promise.all([listStagedForLink(params.id), getDocumentaryEpisodes(params.id)])
    return NextResponse.json({ tasks: linkTasks(staged, episodes) })
  } catch {
    return NextResponse.json({ error: 'Could not read the private uploads' }, { status: 502 })
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!UUID.test(params.id)) return NextResponse.json({ error: 'Invalid client id' }, { status: 400 })
  const parsed = parseLinkInput(await req.json().catch(() => null), new Date())
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  try {
    const result = await recordLongVideoLink(params.id, parsed.input, admin.user.email ?? 'admin')
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json({ recorded: true, link: result.link, noPublish: true })
  } catch {
    return NextResponse.json({ error: 'Could not record the link' }, { status: 502 })
  }
}
