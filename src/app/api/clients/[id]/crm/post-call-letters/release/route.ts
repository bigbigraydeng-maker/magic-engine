/**
 * POST /api/clients/[id]/crm/post-call-letters/release — a person releases one after-call letter.
 *
 * Body: { letterId, subject, body, expectedRecipient } (the text as the person leaves it, and the address the page
 * showed them; the AI's own text stays on record).
 *
 * Before anything is sent, now and in this order:
 *   1. the stored draft and its call are judged again (`judgePostCallRelease`): not discarded, not too old, the guest
 *      may still be mailed, not booked, and nothing has happened since the call (another call, a message, a send);
 *   2. the text as it will go is checked again (`checkFollowUpLetter`), the person's edits included;
 *   3. the letter is tied to this send (`linkAiLetterForSend`; the request id is the letter's own id, so a retry is
 *      the same send), and "不发了" pressed in between stops it;
 *   4. the existing send (`sendTemplateEmail` → `sendMailNew`) runs with all its gates and writes the receipts.
 * The signed-in person is the sender on record. Nothing here sends without a person's click, so this route is not an
 * Inngest workflow (same reasoning as followup-letters/release); the drafting that feeds it is.
 *
 * 200 { ok, duplicate? } / 400 / 401 / 403 / 409 { error, reason, final?, checks? } / 502 / 503
 */

import { NextRequest, NextResponse } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { supabaseAdmin } from '@/lib/supabase'
import { LINK_REFUSAL, linkAiLetterForSend } from '@/lib/crm/email-compose/ai-letter-record'
import { checkFollowUpLetter } from '@/lib/crm/email-compose/follow-up-draft'
import { sendTemplateEmail } from '@/lib/crm/email-templates/send-template-email'
import { judgePostCallRelease, wasDiscarded } from '@/lib/crm/post-call/board'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function text(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }): Promise<NextResponse> {
  const access = await requirePaidClientAccess(params.id)
  if (!access.ok) return NextResponse.json({ error: access.error }, { status: access.status })
  const actorEmail = access.user.email?.toLowerCase().trim()
  if (!actorEmail) return NextResponse.json({ error: '无法确认发送者身份' }, { status: 403 })

  const payload = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const letterId = text(payload?.letterId)
  const subject = text(payload?.subject)
  const body = text(payload?.body)
  const shown = text(payload?.expectedRecipient)
  if (!letterId || !subject || !body || !shown || !UUID_RE.test(letterId)) {
    return NextResponse.json({ error: '请求格式不对。', reason: 'invalid_input' }, { status: 400 })
  }

  let contactId: string
  let recipient: string
  try {
    const now = new Date()
    const still = await judgePostCallRelease(supabaseAdmin, params.id, letterId, now, shown)
    // `final`: the problem is the guest or the letter's state, not the text.
    if (!still.ok) return NextResponse.json({ error: still.message, reason: still.reason, final: true }, { status: 409 })
    contactId = still.contactId
    recipient = still.recipient
    const checked = await checkFollowUpLetter(params.id, contactId, { subject, body }, { postCall: true })
    if (!checked.ok) return NextResponse.json({ error: `这封信现在没法检查，没有发：${checked.message}`, reason: checked.reason }, { status: 409 })
    const failed = checked.checks.filter((c) => c.status === 'fail')
    if (failed.length > 0) {
      return NextResponse.json({ error: `检查没过，这封没有发：${failed.map((c) => `${c.label}（${c.detail}）`).join('；')}`, reason: 'check_failed', checks: checked.checks }, { status: 409 })
    }
  } catch (err) {
    console.error('[crm/post-call-letters/release] 放行前复核失败:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: '放行前的复核没跑成，这封没有发。稍后再试。', reason: 'recheck_failed' }, { status: 409 })
  }

  const linked = await linkAiLetterForSend(supabaseAdmin, { clientId: params.id, contactId, aiLetterId: letterId, requestId: letterId, actorEmail, subject, body, now: new Date(), postCall: true })
  if (!linked.ok) {
    const refusal = LINK_REFUSAL[linked.reason]
    return NextResponse.json({ error: refusal.message, reason: `ai_letter_${linked.reason}`, final: linked.reason !== 'write_failed' }, { status: refusal.status })
  }
  if (await wasDiscarded(supabaseAdmin, params.id, letterId)) {
    return NextResponse.json({ error: '这封信刚被点了「不发了」，没有发。', reason: 'discarded', final: true }, { status: 409 })
  }

  const result = await sendTemplateEmail({
    clientId: params.id, contactId, actorEmail, requestId: letterId, subject, body,
    expectedRecipient: recipient, template: null, aiDrafted: true,
  })
  if ('crashed' in result) return NextResponse.json({ error: result.message, reason: 'internal_error' }, { status: 503 })
  if (!result.ok) return NextResponse.json({ error: result.error, reason: result.reason, ...(result.reason === 'booked_elsewhere' ? { final: true } : {}) }, { status: result.status })
  return NextResponse.json({ ok: true, messageId: result.messageId, conversationId: result.conversationId, duplicate: result.duplicate === true })
}
