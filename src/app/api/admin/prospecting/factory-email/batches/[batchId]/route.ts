/**
 * GET /api/admin/prospecting/factory-email/batches/[batchId] — one batch and its send records.
 * `?format=csv` returns the records as a CSV keyed by the content-workspace record id.
 */

import { NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { sendRecordsCsv, sendStatusLabel } from '@/lib/prospecting/factory-email/export'
import { createFactoryEmailStore } from '@/lib/prospecting/factory-email/store'
import { supabaseAdmin } from '@/lib/supabase'
import { isUuid } from '@/lib/validation-utils'

export const dynamic = 'force-dynamic'

export async function GET(req: Request, { params }: { params: { batchId: string } }): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })
  if (!isUuid(params.batchId)) return NextResponse.json({ error: '找不到这一批。' }, { status: 404 })
  try {
    const loaded = await createFactoryEmailStore(supabaseAdmin).loadBatch(params.batchId.toLowerCase())
    if (!loaded) return NextResponse.json({ error: '找不到这一批。' }, { status: 404 })
    if (new URL(req.url).searchParams.get('format') === 'csv') {
      return new NextResponse(`﻿${sendRecordsCsv(loaded.items)}`, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="factory-email-${loaded.batch.id.slice(0, 8)}.csv"`,
        },
      })
    }
    return NextResponse.json({
      batch: loaded.batch,
      items: loaded.items.map((i) => ({
        id: i.id, rowIndex: i.rowIndex, factoryName: i.factoryName, email: i.email, status: i.status,
        statusLabel: sendStatusLabel(i.status), note: i.note, attemptedAt: i.attemptedAt,
      })),
    })
  } catch (err) {
    console.error('[factory-email/batch] 读取失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '暂时读不到这一批，请稍后再试。' }, { status: 503 })
  }
}
