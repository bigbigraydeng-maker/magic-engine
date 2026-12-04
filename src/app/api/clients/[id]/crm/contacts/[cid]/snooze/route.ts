import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { parseSnoozeDays } from '@/lib/crm/snooze'
import { applySnooze } from '@/lib/crm/apply-snooze'

/**
 * PATCH /api/clients/[id]/crm/contacts/[cid]/snooze
 *
 * 「这人先放一放」。到期自动回名单 —— 没有任何人需要记得去解除。
 *
 * 为什么是这个而不是「手动改分组」（PM 2026-08-03 问的就是后者）：
 * 手动维护的状态列必烂。推迟改变的是**系统看到的事实**（这人现在不该联系），
 * 分批照旧自己算；到期那条判断不成立了，他自然回来。
 *
 * **同时记一条触点**：三个月后有人翻这个人的记录，要看得见「7 月 3 日 Amy
 * 把他推迟到 10 月」。只改一个列不留痕，等于把一次真实的销售判断丢掉了。
 *
 * IDOR：contact 必须属于 path 上的 client，否则 404。
 * 幂等：重复推迟只是把时间改成新的；取消推迟对没推迟的人也返回 200。
 *
 * Body: { days: number | null }   —— null / 0 = 取消推迟。时间由服务端算，
 *        前端不传时间点（这一页同时给 NZ 和 AU 用，时区算错就是差一天）。
 * Responses: 200 { snoozeUntil } / 400 / 401 / 403 / 404 / 500
 */

export const dynamic = 'force-dynamic'

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string; cid: string } },
): Promise<NextResponse> {
  const { id: clientId, cid } = params

  const access = await requirePaidClientAccess(clientId)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })

  let body: { days?: unknown; clientRef?: unknown }
  try {
    body = (await req.json()) as { days?: unknown; clientRef?: unknown }
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }

  const parsed = parseSnoozeDays(body.days, new Date())
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  // Write path (read contact -> touchpoint FIRST -> snooze_until) lives in lib/crm/apply-snooze,
  // shared with the automated reply-recontact flow; the ordering rationale is documented there.
  const result = await applySnooze({
    clientId,
    contactId: cid,
    until: parsed.until,
    clientRef: typeof body.clientRef === 'string' && body.clientRef ? body.clientRef : crypto.randomUUID(),
    loggedByEmail: access.user?.email ?? null,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

  return NextResponse.json({ snoozeUntil: parsed.until })
}
