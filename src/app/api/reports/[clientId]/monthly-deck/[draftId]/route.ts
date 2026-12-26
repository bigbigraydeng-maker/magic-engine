import { NextRequest, NextResponse } from 'next/server'
import { requireOperatorAccess } from '@/lib/auth/client-access'
import { getDraft, saveOverrides } from '@/lib/reports/monthly-deck-store'
import { normalizeOverrides } from '@/lib/reports/monthly-deck-share'
import { buildDeckExportHtml } from '@/app/dashboard/reports/[clientId]/monthly/_components/exportDeckHtml'

type Ctx = { params: { clientId: string; draftId: string } }

/** GET — one draft with a rendered preview (previewHtml is for the FDE iframe only). */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const access = await requireOperatorAccess(params.clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }
  try {
    const draft = await getDraft(params.clientId, params.draftId)
    if (!draft) return NextResponse.json({ success: false, error: 'Draft not found' }, { status: 404 })
    const { report_snapshot, ...rest } = draft
    const previewHtml = buildDeckExportHtml(report_snapshot, normalizeOverrides(draft.overrides))
    return NextResponse.json({ success: true, draft: rest, previewHtml })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}

/** PATCH { overrides } — FDE edits while the draft is still a draft. */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  const access = await requireOperatorAccess(params.clientId)
  if (!access.ok) {
    return NextResponse.json({ success: false, error: access.error }, { status: access.status })
  }
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 })
  }
  const raw = (body as { overrides?: unknown } | null)?.overrides
  if (raw == null || typeof raw !== 'object') {
    return NextResponse.json({ success: false, error: 'overrides required' }, { status: 400 })
  }
  const overrides = normalizeOverrides(raw)
  try {
    const saved = await saveOverrides({
      clientId: params.clientId,
      draftId: params.draftId,
      overrides: overrides as Record<string, unknown>,
      email: access.user.email ?? null,
    })
    if (!saved) {
      return NextResponse.json(
        { success: false, error: 'Draft not found or no longer editable' },
        { status: 409 },
      )
    }
    return NextResponse.json({ success: true, overrides })
  } catch (err) {
    return NextResponse.json(
      { success: false, error: err instanceof Error ? err.message : 'Unknown error' },
      { status: 500 },
    )
  }
}
