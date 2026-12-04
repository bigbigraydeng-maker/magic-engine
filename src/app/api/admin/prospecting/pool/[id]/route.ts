/**
 * PATCH /api/admin/prospecting/pool/[id]   body { action: 'keep' | 'remove' | 'contacted' | 'refused', note?: string }
 *
 * Marks one pool row. "refused" also writes the append-only do-not-contact list (cannot be undone).
 * Global admins only. Marking "contacted" records that a human reached out; it sends nothing.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { applyHumanAction } from '@/lib/prospecting/pool/admin'
import type { HumanVerdict } from '@/lib/prospecting/pool/types'

const ACTIONS: HumanVerdict[] = ['keep', 'remove', 'contacted', 'refused']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })

  const { id } = await ctx.params
  if (!UUID.test(id)) return NextResponse.json({ error: 'id 不对' }, { status: 400 })

  let body: { action?: unknown; note?: unknown }
  try {
    body = (await req.json()) as { action?: unknown; note?: unknown }
  } catch {
    return NextResponse.json({ error: '请求内容不是有效的 JSON' }, { status: 400 })
  }
  const action = ACTIONS.find((a) => a === body.action)
  if (!action) return NextResponse.json({ error: 'action 必须是 keep / remove / contacted / refused' }, { status: 400 })

  const note = typeof body.note === 'string' ? body.note : undefined
  const result = await applyHumanAction(id, action, admin.user.email ?? 'admin', note)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.error === 'not found' ? 404 : 500 })
  return NextResponse.json({ ok: true })
}
