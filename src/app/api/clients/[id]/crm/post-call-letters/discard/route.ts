/**
 * POST /api/clients/[id]/crm/post-call-letters/discard — a person decides one after-call draft will not be sent.
 * Body: { letterId }. The row stays (the AI's text is kept for tracking); it no longer shows and cannot be released.
 * 200 { ok } / 400 / 401 / 403 / 409 (already released or discarded) / 503
 */

import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { discardPostCallLetter } from '@/lib/crm/post-call/board'

export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const actorEmail = access.user.email?.toLowerCase().trim()
  if (!actorEmail) return NextResponse.json({ error: '无法确认操作人身份' }, { status: 403 })
  const payload = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const letterId = typeof payload?.letterId === 'string' ? payload.letterId : ''
  if (!UUID_RE.test(letterId)) return NextResponse.json({ error: '请求格式不对。', reason: 'invalid_input' }, { status: 400 })
  try {
    const done = await discardPostCallLetter(supabaseAdmin, { clientId: params.id, letterId, actorEmail, now: new Date() })
    if (!done) return NextResponse.json({ error: '这封信已经发出、正在发，或已经点过「不发了」。刚点过放行的请过十分钟再试。', reason: 'not_free' }, { status: 409 })
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[crm/post-call-letters/discard] 失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '没记上，稍后再点一次。' }, { status: 503 })
  }
}
