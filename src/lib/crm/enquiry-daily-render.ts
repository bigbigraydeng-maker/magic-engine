/**
 * 每日咨询早报的主题行、正文和发信。判据与归类在 `enquiry-daily-digest`。
 *
 * 正文用英文：这封信是给客户的销售看的（CTS 是英文团、英文团队）。
 *
 * 发送函数永不抛异常：发信失败不该把上游那趟定时任务一起带崩。
 */

import {
  APP_BASE,
  contactUrl,
  esc,
  sendDigestMail,
  type DigestMailer,
  type DigestSendResult,
} from './digest-shared'
import {
  channelCounts,
  channelLabel,
  topInterests,
  type EnquiryDigest,
  type EnquiryEntry,
} from './enquiry-daily-digest'
import type { CallbackToday } from './enquiry-daily-callbacks'
import { EMAIL_NO_REPLY_EMAIL_DAYS, FIRST_CALL_HOURS, FOLLOWUP_LOOKBACK_DAYS, type FirstCallRow, type FollowupRow, type FollowupsToday } from './enquiry-daily-followups'

/** 「Tue 24 Nov」—— 按客户所在地的日历日显示。 */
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

export function buildEnquirySubject(clientName: string, day: string, digest: EnquiryDigest, callbacks: readonly CallbackToday[] | null = null): string {
  const n = digest.enquiries.length
  const chats = digest.chats.length
  const chatPart = chats > 0 ? ` + ${plural(chats, 'chat', 'chats')}` : ''
  const callPart = callbacks && callbacks.length > 0 ? ` · ${plural(callbacks.length, 'call', 'calls')} booked today` : ''
  return `${clientName} · ${day}: ${plural(n, 'new enquiry', 'new enquiries')}${chatPart}${callPart}`
}

function renderEntry(e: EnquiryEntry, clientId: string, timeZone: string): string {
  const link = e.contactId
    ? ` · <a href="${esc(contactUrl(clientId, e.contactId))}" style="color:#2563eb">open in CRM</a>`
    : ''
  const via = e.channels.map(channelLabel).join(' + ')
  const interest = e.interest ? `<div style="margin-top:2px">Interested in: <b>${esc(e.interest)}</b></div>` : ''
  const message = e.message
    ? `<div style="margin-top:4px;color:#334155;font-style:italic">“${esc(e.message)}”</div>`
    : ''
  return `
    <div style="padding:10px 0;border-bottom:1px solid #e2e8f0;font-size:14px">
      <div><b>${esc(e.name)}</b> <span style="color:#64748b">· ${esc(via)} · ${esc(timeLabel(e.firstAtMs, timeZone))}</span>${link}</div>
      ${interest}${message}
    </div>`
}

/** `null` = they could not be read: say so, never show an empty list that looks like "nothing to do". */
function renderCallbacks(callbacks: readonly CallbackToday[] | null, clientId: string, today: string, timeZone: string): string {
  const calendar = `${APP_BASE}/dashboard/clients/${encodeURIComponent(clientId)}/crm/calendar`
  const title = `<p style="font-size:15px;font-weight:600;margin:0 0 4px">Calls booked for today (${esc(today)})`
  const box = (inner: string) => `<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:12px 14px;margin:0 0 18px">${inner}</div>`
  if (callbacks === null) {
    return box(`${title}</p><p style="font-size:14px;margin:0">These could not be loaded this morning. Please check the <a href="${esc(calendar)}" style="color:#2563eb">CRM calendar</a>.</p>`)
  }
  if (callbacks.length === 0) return box(`${title}</p><p style="font-size:14px;margin:0">No calls are booked for today.</p>`)
  const rows = callbacks.map((c) => {
    const how = c.emailOnly ? ' · <b>do not phone — follow up by email</b>' : ''
    const note = c.note ? `<div style="margin-top:3px;color:#334155;font-style:italic">“${esc(c.note)}”</div>` : ''
    return `
    <div style="padding:8px 0;border-top:1px solid #fed7aa;font-size:14px">
      <div><b>${esc(timeLabel(c.atMs, timeZone))} · ${esc(c.name)}</b>${how} · <a href="${esc(contactUrl(clientId, c.contactId))}" style="color:#2563eb">open in CRM</a></div>
      ${note}
      <div style="margin-top:2px;font-size:12px;color:#64748b">Noted ${esc(dayLabel(c.bookedAtMs, timeZone))}</div>
    </div>`
  }).join('')
  return box(`${title} — ${callbacks.length}</p>${rows}`)
}

/** Longest list shown per group; the rest is counted, never silently dropped. */
const FOLLOWUP_SHOWN = 15
/** The first-call list is the one staff must not lose anybody from, so it shows more before counting the rest. */
const FIRST_CALL_SHOWN = 30

function daysAgo(ms: number, nowMs: number): string {
  const d = Math.max(0, Math.floor((nowMs - ms) / 86_400_000))
  return d === 0 ? 'today' : d === 1 ? '1 day ago' : `${d} days ago`
}

function followupList(rows: readonly FollowupRow[], clientId: string, nowMs: number, what: (r: FollowupRow) => string): string {
  const shown = rows.slice(0, FOLLOWUP_SHOWN).map((r) => `
    <div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:14px"><b>${esc(r.name)}</b> · ${esc(what(r))} ${esc(daysAgo(r.sinceMs, nowMs))} · <a href="${esc(contactUrl(clientId, r.contactId))}" style="color:#2563eb">open in CRM</a></div>`).join('')
  const more = rows.length > FOLLOWUP_SHOWN ? `<p style="font-size:13px;color:#64748b;margin:4px 0 0">…and ${rows.length - FOLLOWUP_SHOWN} more on today's list in the CRM.</p>` : ''
  return shown + more
}

function hoursAgo(ms: number, nowMs: number): string {
  const h = Math.max(0, Math.floor((nowMs - ms) / 3_600_000))
  return h < 1 ? 'in the last hour' : h === 1 ? '1 hour ago' : `${h} hours ago`
}

function firstCallList(rows: readonly FirstCallRow[], clientId: string, nowMs: number): string {
  const shown = rows.slice(0, FIRST_CALL_SHOWN).map((r) => `
    <div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:14px"><b>${esc(r.name)}</b> · came in ${esc(hoursAgo(r.sinceMs, nowMs))}${r.returning ? ' · enquired before, new form' : ''} · <a href="${esc(contactUrl(clientId, r.contactId))}" style="color:#2563eb">open in CRM</a></div>`).join('')
  const more = rows.length > FIRST_CALL_SHOWN ? `<p style="font-size:13px;color:#64748b;margin:4px 0 0">…and ${rows.length - FIRST_CALL_SHOWN} more on today's list in the CRM.</p>` : ''
  return shown + more
}

/** `null` = could not be read: say so, never an empty box that reads as "nothing to do". */
function renderFollowups(f: FollowupsToday | null, clientId: string, nowMs: number): string {
  const box = (inner: string) => `<div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:12px 14px;margin:0 0 18px">${inner}</div>`
  const title = '<p style="font-size:15px;font-weight:600;margin:0 0 4px">Follow up today</p>'
  if (f === null) return box(`${title}<p style="font-size:14px;margin:0">This list could not be loaded this morning. Please check today's list in the CRM.</p>`)
  const older = f.emailNoReplyOlder ?? 0
  if (f.firstCall.length === 0 && f.secondCall.length === 0 && f.emailNoReply.length === 0 && older === 0 && f.aiChanges.length === 0) {
    return box(`${title}<p style="font-size:14px;margin:0">Nobody is waiting for a first call, a second call or a reply to our email.</p>`)
  }
  const parts: string[] = []
  if (f.firstCall.length > 0) {
    parts.push(`<p style="font-size:14px;font-weight:600;margin:10px 0 2px">New Facebook enquiries, first call still to make — ${f.firstCall.length}</p><p style="font-size:12px;color:#64748b;margin:0 0 2px">Came in during the last ${FIRST_CALL_HOURS} hours and nobody has reached out yet. Longest wait first.</p>`
      + firstCallList(f.firstCall, clientId, nowMs))
  }
  if (f.secondCall.length > 0) {
    parts.push(`<p style="font-size:14px;font-weight:600;margin:10px 0 2px">Second call due — ${f.secondCall.length}</p><p style="font-size:12px;color:#64748b;margin:0 0 2px">Rang, no answer. Try again at a different time of day.</p>`
      + followupList(f.secondCall, clientId, nowMs, (r) => `${plural(r.calls, 'unanswered call', 'unanswered calls')}, last tried`))
  }
  if (f.emailNoReply.length > 0) {
    parts.push(`<p style="font-size:14px;font-weight:600;margin:12px 0 2px">Our email, no reply — ${f.emailNoReply.length}</p><p style="font-size:12px;color:#64748b;margin:0 0 2px">A quote or itinerary went out and the guest has not answered. A quick call to ask if they have any questions.</p>`
      + followupList(f.emailNoReply, clientId, nowMs, () => 'we emailed'))
  }
  if (older > 0) {
    parts.push(`<p style="font-size:13px;color:#475569;margin:10px 0 2px">${plural(older, 'more guest was', 'more guests were')} emailed more than ${EMAIL_NO_REPLY_EMAIL_DAYS} days ago and ${older === 1 ? 'has' : 'have'} not answered (guests with some activity in the last ${FOLLOWUP_LOOKBACK_DAYS} days only). They are not listed here by name: find them on today's list in the CRM.</p>`)
  }
  if (f.aiChanges.length > 0) {
    const rows = f.aiChanges.map((a) => `
    <div style="padding:5px 0;border-top:1px solid #e2e8f0;font-size:14px"><b>${esc(a.name)}</b> · ${a.toAi ? 'handed to the automatic follow-up (catalogue sent)' : 'back with you — the guest replied or you spoke with them'} · <a href="${esc(contactUrl(clientId, a.contactId))}" style="color:#2563eb">open in CRM</a></div>`).join('')
    parts.push(`<p style="font-size:14px;font-weight:600;margin:12px 0 2px">Automatic follow-up changes yesterday — ${f.aiChanges.length}</p>${rows}`)
  }
  return box(title + parts.join(''))
}

function renderOverview(digest: EnquiryDigest): string {
  if (digest.enquiries.length === 0) {
    return '<p style="font-size:15px;margin:0 0 12px">No new enquiries came in through Facebook forms or the website yesterday.</p>'
  }
  const byChannel = channelCounts(digest.enquiries)
    .map((c) => `${esc(channelLabel(c.channel))}: ${c.count}`)
    .join(' · ')
  const topics = topInterests(digest.enquiries)
    .map((t) => `<li>${esc(t.interest)} — ${t.count}</li>`)
    .join('')
  return `
    <p style="font-size:15px;margin:0 0 6px"><b>${plural(digest.enquiries.length, 'new enquiry', 'new enquiries')}</b> yesterday (${byChannel}).</p>
    <p style="font-size:14px;margin:0 0 4px">What they asked about:</p>
    <ul style="margin:0 0 14px;padding-left:20px;font-size:14px">${topics}</ul>`
}

function renderChats(digest: EnquiryDigest, clientId: string, timeZone: string): string {
  if (digest.chats.length === 0) return ''
  const rows = digest.chats.map((e) => renderEntry(e, clientId, timeZone)).join('')
  return `
    <p style="font-size:15px;font-weight:600;margin:22px 0 2px">Also active on Messenger / WhatsApp (${digest.chats.length})</p>
    <p style="font-size:12px;color:#64748b;margin:0">Not counted above — these may be existing customers replying in an ongoing chat.</p>
    ${rows}`
}

function testNote(n: number): string {
  return n > 0 ? ` ${n} internal test ${n === 1 ? 'lead was' : 'leads were'} left out.` : ''
}

export function buildEnquiryBody(params: {
  clientId: string
  clientName: string
  day: string
  timeZone: string
  digest: EnquiryDigest
  today: string
  callbacks: readonly CallbackToday[] | null
  /** Omitted = the section is not shown (callers that do not load it). */
  followups?: FollowupsToday | null
  nowMs?: number
}): string {
  const { clientId, clientName, day, timeZone, digest, today, callbacks } = params
  const followups = params.followups === undefined ? '' : renderFollowups(params.followups, clientId, params.nowMs ?? Date.now())
  const rows = [...digest.enquiries]
    .sort((a, b) => a.firstAtMs - b.firstAtMs)
    .map((e) => renderEntry(e, clientId, timeZone))
    .join('')
  return `
    <div style="font-family:sans-serif;max-width:620px;margin:0 auto;padding:24px;color:#0f172a">
      ${renderCallbacks(callbacks, clientId, today, timeZone)}
      ${followups}
      <p style="font-size:17px;font-weight:600;margin:0 0 10px">${esc(clientName)} — enquiries on ${esc(day)}</p>
      ${renderOverview(digest)}
      ${rows}
      ${renderChats(digest, clientId, timeZone)}
      <p style="margin-top:20px;font-size:11px;color:#94a3b8">
        Enquiry numbers count Facebook lead forms and website forms only (not emails or phone calls).${testNote(digest.testExcluded)}
        Contact details are left out on purpose — open the CRM link to see them.
        Sent automatically every morning by Magic Engine.
      </p>
    </div>`
}

/** 发一封早报。永不抛异常。收件人必须由调用方显式给，一个都没有就不发。 */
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
  /** 同一客户同一天只发一封 —— 重试撞上「发信服务已受理但回执没记下」时不重发。 */
  idempotencyKey?: string
}): Promise<DigestSendResult> {
  const { recipients } = params
  if (recipients.length === 0) {
    return { sent: false, reason: '没有收件人（调用方必须显式指定，本函数不猜）', recipients }
  }
  return sendDigestMail({
    fromLabel: 'Magic Engine Daily Enquiries',
    recipients,
    subject: buildEnquirySubject(params.clientName, params.day, params.digest, params.callbacks),
    html: buildEnquiryBody(params),
    apiKey: params.apiKey,
    mailerFactory: params.mailerFactory,
    idempotencyKey: params.idempotencyKey,
  })
}
