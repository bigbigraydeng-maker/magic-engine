/**
 * "A personal mail staff wrote the guest from the mailbox" — one reading, shared by the follow-up letters list (who is
 * waiting on our mail) and the follow-up writer (what that mail said). Pure.
 *
 * It is an outbound e-mail that is not machine-sent and that the mailbox sync stored with the other party
 * (`metadata.counterparty`): written in the mailbox itself. Letters the CRM sent from a template or an AI draft carry
 * no other party. A forward in the guest's thread (to a hotel, an airline) is filed under the guest by the sync: a
 * subject that starts with FW / Fwd is never a mail to the guest.
 */

import { isAutomatedTouch } from './automated-touch'

export interface MailRowLike {
  channel: string
  direction: string
  source: string | null
  metadata: Record<string, unknown> | null
}

const FORWARD_SUBJECT = /^\s*(?:re\s*[:：]\s*)*(?:fw|fwd|转发|轉發|轉寄|转寄)\s*[:：]/i

export function isStaffPersonalMail(r: MailRowLike): boolean {
  if (r.channel !== 'email' || r.direction !== 'outbound') return false
  if (isAutomatedTouch(r.source, r.metadata ?? {}) || typeof r.metadata?.counterparty !== 'string') return false
  return !FORWARD_SUBJECT.test(typeof r.metadata.subject === 'string' ? r.metadata.subject : '')
}

/** A send-log row this close AFTER a "staff mail" means that mail is the CRM's own letter, synced back from the mailbox. */
export const SAME_MAIL_SLACK_MS = 30 * 60 * 1000
/** …and a row up to this long BEFORE it too: a send that timed out can leave the outbox late. */
export const SAME_MAIL_BEFORE_MS = 6 * 60 * 60 * 1000

/**
 * Is the mailbox mail at `mailMs` one the CRM itself sent (a template or an AI letter a person released)? The send
 * log (`conversation_outbound_log`) knows those. A send time that cannot be read counts as "this one".
 */
export function sentByCrm(mailMs: number, sendTimes: readonly string[]): boolean {
  return sendTimes.some((s) => {
    const at = Date.parse(s)
    const d = (Number.isFinite(at) ? at : mailMs) - mailMs
    return d <= SAME_MAIL_SLACK_MS && d >= -SAME_MAIL_BEFORE_MS
  })
}

/**
 * The same question for a whole mailbox at once: each logged send claims at most ONE mail, the nearest in the window.
 * `sentByCrm` alone also swallows a mail staff really wrote a few hours after a CRM letter; this does not.
 * `mails` = outbound mails (id + time); returns the ids that are the CRM's own letters.
 */
export function crmLetterIds(mails: ReadonlyArray<{ id: string; at: number }>, sendTimes: readonly string[]): Set<string> {
  const claimed = new Set<string>()
  for (const s of [...sendTimes].sort((a, b) => Date.parse(a) - Date.parse(b))) {
    const at = Date.parse(s)
    const near = mails.filter((m) => !claimed.has(m.id) && sentByCrm(m.at, [s]))
    if (!Number.isFinite(at)) { near.forEach((m) => claimed.add(m.id)); continue }
    const best = near.sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0]
    if (best) claimed.add(best.id)
  }
  return claimed
}
