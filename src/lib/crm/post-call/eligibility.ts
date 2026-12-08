/**
 * Should the AI draft a letter after this phone call? Pure. Design: docs/specs/2026-12-08-crm-post-call-auto-draft-v1.md.
 *
 * A draft is written only when the call really was a conversation in which a next step was agreed, and the guest may
 * be mailed. Everything that cannot be read, or is unclear, is a "no": a letter that says "thank you for the call"
 * to a voicemail, a booked guest or a supplier is the failure to avoid. Nothing here sends: the draft waits on the
 * release page for a person.
 *
 * The same function judges a stored draft again at the moment a person releases it (`mode: 'release'`): the rules
 * about the call itself are the same, and "a draft already exists" is then not a refusal.
 */

import type { CustomerSpokeVerdict } from '@/lib/telephony/transcribe/customer-spoke'

export type PostCallSkip =
  | 'switch_off'
  | 'call_not_matched'
  | 'customer_did_not_speak'
  | 'analysis_missing'
  | 'analysis_rejected'
  | 'no_next_step'
  | 'asked_no_contact'
  | 'not_interested'
  | 'do_not_contact'
  | 'no_email'
  | 'email_differs_from_call'
  | 'stage_closed'
  | 'snoozed'
  | 'booked'
  | 'same_as_booked'
  | 'newer_call'
  | 'contacted_since_call'
  | 'already_drafted'

export type PostCallVerdict = { draft: true } | { draft: false; reason: PostCallSkip }

export interface PostCallFact {
  key: string
  value: string
}

export interface PostCallInput {
  mode: 'draft' | 'release'
  switchOn: boolean
  /** The call is tied to exactly one guest of this client. */
  matchedToContact: boolean
  /** From the call's touchpoint (`customer_spoke`), verified against the transcript when it was written. */
  customerSpoke: CustomerSpokeVerdict | null
  /** The newest analysis of this call; null when there is none. */
  analysis: { rejected: boolean; facts: readonly PostCallFact[] } | null
  contact: { doNotContact: boolean; email: string | null }
  /** `judgeEligibility` (stage open for marketing, not snoozed) already run by the caller. */
  stage: 'open' | 'closed' | 'snoozed'
  /** The guest's own record is booked (booked stage or an active booking). */
  booked: boolean
  /** Another record with the same email, phone or name is booked. */
  sameAsBooked: boolean
  /** A later call with this guest exists: that call decides, this one is out of date. */
  newerCall: boolean
  /** Since this call started, a person wrote to the guest or the guest wrote to us (mail, message, note, send in flight). */
  contactedSinceCall: boolean
  /** A stored draft for this call exists already. */
  alreadyDrafted: boolean
}

const skip = (reason: PostCallSkip): PostCallVerdict => ({ draft: false, reason })

function has(facts: readonly PostCallFact[], key: string): boolean {
  return facts.some((f) => f.key === key && f.value.trim() !== '')
}

function norm(v: string | null | undefined): string {
  return (v ?? '').trim().toLowerCase()
}

export function judgePostCallDraft(i: PostCallInput): PostCallVerdict {
  if (!i.switchOn) return skip('switch_off')
  if (!i.matchedToContact) return skip('call_not_matched')
  // Only a verified "yes": 'unclear' and a missing verdict lean to "no letter" (a message left on a voicemail has
  // a next step too — the staff member's own).
  if (i.customerSpoke !== 'yes') return skip('customer_did_not_speak')
  if (i.analysis === null) return skip('analysis_missing')
  if (i.analysis.rejected) return skip('analysis_rejected')
  const facts = i.analysis.facts
  if (has(facts, 'do_not_contact')) return skip('asked_no_contact')
  if (has(facts, 'not_interested')) return skip('not_interested')
  if (!has(facts, 'next_step')) return skip('no_next_step')
  if (i.contact.doNotContact) return skip('do_not_contact')
  const email = norm(i.contact.email)
  if (email === '') return skip('no_email')
  // An address given on the call is a candidate until a person checks it: never mail it, and do not mail the old
  // one behind the guest's back either.
  const spoken = facts.filter((f) => f.key === 'contact_email').map((f) => norm(f.value)).filter((v) => v !== '')
  if (spoken.length > 0 && !spoken.includes(email)) return skip('email_differs_from_call')
  if (i.stage === 'closed') return skip('stage_closed')
  if (i.stage === 'snoozed') return skip('snoozed')
  if (i.booked) return skip('booked')
  if (i.sameAsBooked) return skip('same_as_booked')
  if (i.newerCall) return skip('newer_call')
  if (i.contactedSinceCall) return skip('contacted_since_call')
  if (i.mode === 'draft' && i.alreadyDrafted) return skip('already_drafted')
  return { draft: true }
}

export const POST_CALL_SKIP_TEXT: Record<PostCallSkip, string> = {
  switch_off: '这个客户没有打开「电话后自动起草」。',
  call_not_matched: '这通电话没有对上唯一一位客人。',
  customer_did_not_speak: '这通电话没有确认客人开过口（没接通、语音信箱或听不清）。',
  analysis_missing: '这通电话还没有分析要点。',
  analysis_rejected: '这通电话的要点已被员工驳回。',
  no_next_step: '电话里没有约定要发什么。',
  asked_no_contact: '客人在电话里说了别再联系。',
  not_interested: '客人在电话里说了不感兴趣。',
  do_not_contact: '这位客人被标了「别再联系」。',
  no_email: '这位客人没有邮箱。',
  email_differs_from_call: '客人在电话里报的邮箱和系统里的不一样，请先核对邮箱。',
  stage_closed: '这位客人的阶段已经有结论或先放一放，不发跟进信。',
  snoozed: '这位客人被设了「过阵子再提醒」。',
  booked: '这位客人已经订团。',
  same_as_booked: '有一位同名、同邮箱或同电话的客人已经订团，请先核对是不是同一个人。',
  newer_call: '这通电话之后又通过电话，以最新那通为准。',
  contacted_since_call: '这通电话之后已经有人联系过这位客人，或客人已经回复。',
  already_drafted: '这通电话已经起草过。',
}
