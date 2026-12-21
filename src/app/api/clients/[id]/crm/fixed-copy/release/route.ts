/**
 * POST /api/clients/[id]/crm/fixed-copy/release — a person releases one imported fixed-copy letter.
 *
 * Body: { contactId, subject, body, requestId, expectedRecipient }
 *
 * This path does not use the AI follow-up list filters (dailyMax / onePerDays). It still runs the existing send
 * (`sendTemplateEmail` → `sendMailNew`) with every send gate: 7-day frequency including Mailchimp, do-not-contact,
 * unsubscribe, booked-elsewhere, and the rolling hour/day quotas. Nothing here sends without a person's click.
 *
 * Not an Inngest workflow: a person releases each letter, one request per letter, and the send path already writes
 * receipts (`crm_email_send_receipts`, `conversation_outbound_log`).
 *
 * 200 { ok, duplicate? } / 400 / 401 / 403 / 409 / 429 / 502 / 503
 */

import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { isUuid, sanitizeBody, sanitizeSubject } from '@/lib/crm/email-compose/validate'
import { sendTemplateEmail } from '@/lib/crm/email-templates/send-template-email'
import { createFixedCopyLookup } from '@/lib/crm/fixed-copy/lookup-prod'
import { resolveFixedCopyRows } from '@/lib/crm/fixed-copy/resolve'
import { supabaseAdmin } from '@/lib/supabase'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const actorEmail = access.user.email?.toLowerCase().trim()
  if (!actorEmail) return NextResponse.json({ error: '无法确认发送者身份' }, { status: 403 })

  const payload = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const contactId = text(payload?.contactId)
  const requestId = text(payload?.requestId)
  const subject = sanitizeSubject(payload?.subject)
  const body = sanitizeBody(payload?.body)
  const expectedRecipient = text(payload?.expectedRecipient)
  if (!contactId || !requestId || !subject || !body || !expectedRecipient || !isUuid(contactId) || !isUuid(requestId)) {
    return NextResponse.json({ error: '请求格式不对。', reason: 'invalid_input' }, { status: 400 })
  }

  try {
    const [row] = await resolveFixedCopyRows(createFixedCopyLookup(supabaseAdmin), params.id, [{
      index: 0, contactId: contactId.toLowerCase(), email: null, subject, body, error: null,
    }])
    if (!row?.ok || row.contactId === null || row.recipient === null || row.requestId === null) {
      return NextResponse.json({ error: row?.error ?? '这位联系人现在发不了。', reason: 'contact_mismatch', final: true }, { status: 409 })
    }
    if (row.recipient !== expectedRecipient.trim().toLowerCase()) {
      return NextResponse.json({ error: '收件地址和页面上看到的不一致，这封没有发。', reason: 'recipient_mismatch' }, { status: 409 })
    }
    if (row.requestId !== requestId) {
      return NextResponse.json({ error: '这封信的内容和放行编号对不上，请重新预览后再发。', reason: 'request_mismatch' }, { status: 409 })
    }
  } catch (err) {
    console.error('[crm/fixed-copy/release] 放行前核对失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '放行前的核对没跑成，这封没有发。稍后再试。', reason: 'recheck_failed' }, { status: 409 })
  }

  const result = await sendTemplateEmail({
    clientId: params.id, contactId, actorEmail, requestId, subject, body,
    expectedRecipient, template: null, aiDrafted: true,
  })
  if ('crashed' in result) return NextResponse.json({ error: result.message, reason: 'internal_error' }, { status: 503 })
  if (!result.ok) return NextResponse.json({ error: result.error, reason: result.reason, ...(result.reason === 'booked_elsewhere' ? { final: true } : {}) }, { status: result.status })
  return NextResponse.json({ ok: true, messageId: result.messageId, conversationId: result.conversationId, duplicate: result.duplicate === true })
}
