/**
 * GET  /api/admin/prospecting/pool?verdict=&human=   — the pool list, counts and last-24h spend
 * POST /api/admin/prospecting/pool                   — body { lines: string[] } import companies already contacted by hand
 *
 * Global admins only (guardAdmin would also let single-client demo accounts in).
 * Read-mostly: nothing here sends mail or contacts anyone.
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireGlobalAdmin } from '@/lib/auth/require-admin'
import { importContacted, listPool } from '@/lib/prospecting/pool/admin'

export async function GET(req: NextRequest): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })

  const params = req.nextUrl.searchParams
  try {
    const result = await listPool({ verdict: params.get('verdict') ?? undefined, human: params.get('human') ?? undefined })
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : '读取失败' }, { status: 500 })
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const admin = await requireGlobalAdmin()
  if (!admin.ok) return NextResponse.json({ error: admin.error }, { status: admin.status })

  let body: { lines?: unknown }
  try {
    body = (await req.json()) as { lines?: unknown }
  } catch {
    return NextResponse.json({ error: '请求内容不是有效的 JSON' }, { status: 400 })
  }
  if (!Array.isArray(body.lines) || body.lines.some((l) => typeof l !== 'string')) {
    return NextResponse.json({ error: 'lines 必须是字符串数组' }, { status: 400 })
  }
  try {
    const result = await importContacted(body.lines as string[], admin.user.email ?? 'admin')
    return NextResponse.json(result)
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : '导入失败' }, { status: 500 })
  }
}
