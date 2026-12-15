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

const FORWARD_SUBJECT = /^\s*(fw|fwd|转发|轉發|轉寄|转寄)\s*[:：]/i

export function isStaffPersonalMail(r: MailRowLike): boolean {
  if (r.channel !== 'email' || r.direction !== 'outbound') return false
  if (isAutomatedTouch(r.source, r.metadata ?? {}) || typeof r.metadata?.counterparty !== 'string') return false
  return !FORWARD_SUBJECT.test(typeof r.metadata.subject === 'string' ? r.metadata.subject : '')
}
