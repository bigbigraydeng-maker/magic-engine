/**
 * POST /api/clients/[id]/crm/fixed-copy/preview — parse a pasted list and match each row to this client's contacts.
 * Read-only: nothing is sent. A person still ticks and releases from the page.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { parseFixedCopyImport } from '@/lib/crm/fixed-copy/parse'
import { createFixedCopyLookup } from '@/lib/crm/fixed-copy/lookup-prod'
import { resolveFixedCopyRows } from '@/lib/crm/fixed-copy/resolve'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  const payload = (await req.json().catch(() => null)) as { text?: unknown } | null
  const parsed = parseFixedCopyImport(payload?.text)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, reason: 'invalid_input' }, { status: 400 })

  try {
    const rows = await resolveFixedCopyRows(createFixedCopyLookup(supabaseAdmin), params.id, parsed.rows)
    return NextResponse.json({ rows, ready: rows.filter((r) => r.ok).length, blocked: rows.filter((r) => !r.ok).length })
  } catch (err) {
    console.error('[crm/fixed-copy/preview] 匹配联系人失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到联系人，请稍后再试。' }, { status: 503 })
  }
}
