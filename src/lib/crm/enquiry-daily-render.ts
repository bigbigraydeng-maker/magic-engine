/**
 * Daily enquiry digest — subject, body, send. English copy for sales staff.
 *
 * Send never throws: a mail failure must not crash the upstream cron step.
 */

import {
  APP_BASE,
  contactUrl,
  esc,
  sendDigestMail,
  type DigestMailer,
  type DigestSendResult,
} from './digest-shared'
import type { EnquiryDigest } from './enquiry-daily-digest'
import type { CallbackToday } from './enquiry-daily-callbacks'
import {
  digestTodoCounts,
  FIRST_CALL_SHOWN,
  FIRST_CALL_HOURS,
  LINK_CLICK_SHOWN,
  REPLY_FIRST_SHOWN,
  SECOND_CALL_SHOWN,
  type FirstCallRow,
  type FollowupsToday,
  type LinkClickRow,
  type ReplyFirstRow,
  type FollowupRow,
} from './enquiry-daily-followups'

/** e.g. `Tue 24 Nov` in the client's timezone. */
export function dayLabel(dayStartMs: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-NZ', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(dayStartMs))
}

function timeLabel(ms: number, timeZone: string): string {
  if (!Number.isFinite(ms)) return 'time unknown'
  return new Intl.DateTimeFormat('en-NZ', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms))
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function shortClientName(clientName: string): string {
  const w = clientName.trim().split(/\s+/)[0]
  return w.length > 0 ? w : clientName
}

function waitLabel(ms: number, nowMs: number): string {
  const h = Math.max(0, Math.floor((nowMs - ms) / 3_600_000))
  if (h < 24) return h < 1 ? 'just now' : h === 1 ? '1 hour' : `${h} hours`
  const d = Math.floor(h / 24)
  return d === 1 ? '1 day' : `${d} days`
}

function channelLabel(ch: string): string {
  if (ch === 'whatsapp') return 'WhatsApp'
  if (ch === 'sms') return 'SMS'
  if (ch === 'email') return 'Email'
  return ch
}

export function buildEnquirySubject(
  clientName: string,
  day: string,
  _digest: EnquiryDigest,
  followups: FollowupsToday | null,
  callbacks: readonly CallbackToday[] | null = null,
): string {
  const { replies, calls } = digestTodoCounts(followups, callbacks)
  return `${shortClientName(clientName)} today · ${day} · ${plural(replies, 'reply', 'replies')} + ${plural(calls, 'call', 'calls')}`
}

function foldMore(total: number, shown: number, html: string): string {
  const more = total - shown
  return more > 0 ? `${html}<p style="font-size:13px;color:#64748b;margin:4px 0 0">+ ${more} more: see CRM</p>` : html
}

function renderReplyFirst(rows: readonly ReplyFirstRow[], clientId: string, nowMs: number): string {
  const title = '<p style="font-size:15px;font-weight:600;margin:18px 0 6px">1) REPLY FIRST: guests waiting for us</p>'
  if (rows.length === 0) {
    return `${title}<p style="font-size:14px;margin:0 0 12px">Nobody is waiting on email, WhatsApp or SMS.</p>`
  }
  const shown = rows.slice(0, REPLY_FIRST_SHOWN).map((r) => `
    <div style="padding:6px 0;border-top:1px solid #e2e8f0;font-size:14px">
      <div><b>${esc(r.name)}</b> · ${esc(channelLabel(r.channel))} · waiting ${esc(waitLabel(r.sinceMs, nowMs))} · <a href="${esc(contactUrl(clientId, r.contactId))}" style="color:#2563eb">open in CRM</a></div>
      ${r.summary ? `<div style="margin-top:2px;color:#475569">“${esc(r.summary)}”</div>` : ''}
    </div>`).join('')
  return foldMore(rows.length, REPLY_FIRST_SHOWN, title + shown)
}

function firstCallList(rows: readonly FirstCallRow[], clientId: string, nowMs: number, total: number): string {
  const shown = rows.slice(0, FIRST_CALL_SHOWN).map((r) => `
    <div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:14px"><b>${esc(r.name)}</b>${r.returning ? ' · returning guest' : ''} · came in ${esc(waitLabel(r.sinceMs, nowMs))} ago · <a href="${esc(contactUrl(clientId, r.contactId))}" style="color:#2563eb">open in CRM</a></div>`).join('')
  const more = total > FIRST_CALL_SHOWN ? `<p style="font-size:13px;color:#64748b;margin:4px 0 0">${total - FIRST_CALL_SHOWN} more not listed — see CRM.</p>` : ''
  return shown + more
}

function callRow(r: FollowupRow, clientId: string, nowMs: number, tail: string): string {
  return `<div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:14px"><b>${esc(r.name)}</b> · ${esc(tail)} ${esc(waitLabel(r.sinceMs, nowMs))} ago · <a href="${esc(contactUrl(clientId, r.contactId))}" style="color:#2563eb">open in CRM</a></div>`
}

function linkClickList(rows: readonly LinkClickRow[], clientId: string, nowMs: number, total: number): string {
  const shown = rows.slice(0, LINK_CLICK_SHOWN).map((r) => callRow({ ...r, calls: 0 }, clientId, nowMs, 'clicked our link')).join('')
  return foldMore(total, Math.min(total, LINK_CLICK_SHOWN), shown)
}

function renderCallsToday(f: FollowupsToday, clientId: string, nowMs: number): string {
  const title = '<p style="font-size:15px;font-weight:600;margin:18px 0 6px">2) CALLS TODAY</p>'
  const parts: string[] = []
  parts.push(`<p style="font-size:14px;font-weight:600;margin:8px 0 2px">New Facebook leads, first call (${f.firstCall.length})</p>
    <p style="font-size:12px;color:#64748b;margin:0 0 4px">Form in the last ${FIRST_CALL_HOURS} hours and nobody has reached out.</p>`)
  if (f.firstCall.length === 0) parts.push('<p style="font-size:14px;margin:0 0 8px">None right now.</p>')
  else parts.push(firstCallList(f.firstCall.slice(0, FIRST_CALL_SHOWN), clientId, nowMs, f.firstCall.length))

  parts.push(`<p style="font-size:14px;font-weight:600;margin:12px 0 2px">Second call due (${f.secondCall.length})</p>`)
  if (f.secondCall.length === 0) parts.push('<p style="font-size:14px;margin:0 0 8px">None.</p>')
  else {
    const shown = f.secondCall.slice(0, SECOND_CALL_SHOWN).map((r) => callRow(r, clientId, nowMs, `${plural(r.calls, 'unanswered try', 'unanswered tries')}, last`)).join('')
    parts.push(foldMore(f.secondCall.length, SECOND_CALL_SHOWN, shown))
  }

  parts.push(`<p style="font-size:14px;font-weight:600;margin:12px 0 2px">Clicked a link in our email recently (${f.linkClickers.length})</p>`)
  if (f.linkClickers.length === 0) parts.push('<p style="font-size:14px;margin:0">None.</p>')
  else parts.push(linkClickList(f.linkClickers.slice(0, LINK_CLICK_SHOWN), clientId, nowMs, f.linkClickers.length))

  return title + parts.join('')
}

function renderCallbacks(callbacks: readonly CallbackToday[] | null, clientId: string, today: string, timeZone: string): string {
  if (callbacks === null) {
    const calendar = `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/crm/calendar`
    return `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px 14px;margin:12px 0">
      <p style="font-size:14px;font-weight:600;margin:0 0 4px">Calls booked for today (${esc(today)})</p>
      <p style="font-size:14px;margin:0">Could not be loaded — check the <a href="${esc(calendar)}" style="color:#2563eb">CRM calendar</a>.</p>
    </div>`
  }
  if (callbacks.length === 0) return ''
  const rows = callbacks.map((c) => {
    const how = c.emailOnly ? ' · <b>email only — do not phone</b>' : ''
    const note = c.note ? `<div style="margin-top:3px;color:#334155;font-style:italic">“${esc(c.note)}”</div>` : ''
    return `
    <div style="padding:8px 0;border-top:1px solid #fed7aa;font-size:14px">
      <div><b>${esc(timeLabel(c.atMs, timeZone))} · ${esc(c.name)}</b>${how} · <a href="${esc(contactUrl(clientId, c.contactId))}" style="color:#2563eb">open in CRM</a></div>
      ${note}
    </div>`
  }).join('')
  return `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px 14px;margin:12px 0">
    <p style="font-size:14px;font-weight:600;margin:0 0 4px">Calls booked for today (${esc(today)}) — ${callbacks.length}</p>${rows}</div>`
}

function renderAiFooter(n: number): string {
  return `<p style="font-size:14px;margin:18px 0 0;color:#334155">AI handled yesterday: ${plural(n, 'guest', 'guests')} on automatic follow-up. Nothing for you to do unless they reply.</p>`
}

export function buildEnquiryBody(params: {
  clientId: string
  clientName: string
  day: string
  timeZone: string
  digest: EnquiryDigest
  today: string
  callbacks: readonly CallbackToday[] | null
  followups?: FollowupsToday | null
  nowMs?: number
}): string {
  const { clientId, clientName, day, timeZone, digest, today, callbacks } = params
  const nowMs = params.nowMs ?? Date.now()
  const followups = params.followups ?? null
  const { replies, calls } = digestTodoCounts(followups, callbacks)
  const action = followups === null
    ? '<p style="font-size:14px;margin:0 0 14px">Follow-up lists could not be loaded this morning — check the CRM.</p>'
    : ''
  return `
    <div style="font-family:sans-serif;max-width:620px;margin:0 auto;padding:24px;color:#0f172a">
      <p style="font-size:17px;font-weight:600;margin:0 0 6px">${esc(shortClientName(clientName))} — ${esc(day)}</p>
      <p style="font-size:15px;margin:0 0 14px">Today: <b>${plural(replies, 'reply', 'replies')}</b> · <b>${plural(calls, 'call', 'calls')}</b> to make.</p>
      ${action}
      ${followups === null ? '' : renderReplyFirst(followups.replyFirst, clientId, nowMs)}
      ${followups === null ? '' : renderCallsToday(followups, clientId, nowMs)}
      ${renderCallbacks(callbacks, clientId, today, timeZone)}
      ${followups === null ? '' : renderAiFooter(followups.aiHandledYesterday)}
      <p style="margin-top:20px;font-size:11px;color:#94a3b8">
        Names and CRM links only — open a guest for contact details.${digest.testExcluded > 0 ? ` ${digest.testExcluded} internal test ${digest.testExcluded === 1 ? 'lead was' : 'leads were'} left out.` : ''}
        Sent automatically every morning by Magic Engine.
      </p>
    </div>`
}

export async function sendEnquiryDailyDigest(params: {
  clientId: string
  clientName: string
  day: string
  timeZone: string
  digest: EnquiryDigest
  today: string
  callbacks: readonly CallbackToday[] | null
  followups?: FollowupsToday | null
  nowMs?: number
  recipients: string[]
  apiKey?: string
  mailerFactory?: (apiKey: string) => DigestMailer
  idempotencyKey?: string
}): Promise<DigestSendResult> {
  const { recipients } = params
  if (recipients.length === 0) {
    return { sent: false, reason: '没有收件人（调用方必须显式指定，本函数不猜）', recipients }
  }
  return sendDigestMail({
    fromLabel: 'Magic Engine Daily Enquiries',
    recipients,
    subject: buildEnquirySubject(params.clientName, params.day, params.digest, params.followups ?? null, params.callbacks),
    html: buildEnquiryBody(params),
    apiKey: params.apiKey,
    mailerFactory: params.mailerFactory,
    idempotencyKey: params.idempotencyKey,
  })
}