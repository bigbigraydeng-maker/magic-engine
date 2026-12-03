/**
 * "Is this guest the same person as someone who already booked?" Pure.
 *
 * A guest often has two records: the enquiry form made one, the booking was entered on another (a new email, a
 * spouse's phone, a name typed differently). The record that booked is out of the follow-up work; the duplicate
 * still looks like a quiet lead, and an AI letter to it reads as "we forgot you booked" (one such letter went to a
 * guest who had paid a deposit). So the AI letter list leaves out any guest whose email, phone or name matches a
 * booked person of the same client.
 *
 * It errs towards leaving a guest out: a loose name match ("Joh… Smith") is enough. One letter not written costs
 * little; a letter to someone who already paid costs trust. Nothing here names a client, a stage or an industry:
 * who counts as "booked" is decided by the loader (an active booking, or a stage the client marked won / after-sale).
 */

export interface PersonRow {
  id: string
  display_name: string | null
  primary_email: string | null
  primary_phone: string | null
}

export interface BookedIdentity {
  ids: ReadonlySet<string>
  names: ReadonlySet<string>
  looseNames: ReadonlySet<string>
  phones: ReadonlySet<string>
  emails: ReadonlySet<string>
}

/** A full name of at least this many letters is distinctive enough to match on its own. */
const MIN_NAME_LETTERS = 6
/** Phones match on their last digits, so "+64 21 …" and "021 …" are the same number. */
const PHONE_DIGITS = 8

export interface StageRowLike {
  stage_key: string
  sort_order: number | null
  marketing_action: string | null
  is_terminal: boolean | null
}

/**
 * The client's stages that mean "this person already booked", read from the client's own stage list:
 *  - every stage the client marked won or after-sale;
 *  - the commitment step right before a won stage: the stage directly before it in the client's order, when that
 *    stage stops marketing but is not an end state. A deposit paid, a contract signed, an offer accepted all sit
 *    there — the guest is no longer a lead but has not finished paying. A stop that is an end state ("not
 *    interested") is never read as booked.
 * Stages without an order are left out of the second rule (no guessing where they sit).
 */
export function bookedStageKeys(stages: readonly StageRowLike[]): Set<string> {
  const out = new Set<string>()
  for (const s of stages) if (s.marketing_action === 'won' || s.marketing_action === 'postsale') out.add(s.stage_key)
  const ordered = stages.filter((s) => s.sort_order !== null).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  for (let i = 1; i < ordered.length; i++) {
    const prev = ordered[i - 1]
    if (ordered[i].marketing_action === 'won' && prev.marketing_action === 'suppress' && prev.is_terminal !== true) out.add(prev.stage_key)
  }
  return out
}

export function normName(v: string | null): string {
  return (v ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}]/gu, '')
}

/** First three letters of the first word + the whole last word: "Jon Smith" and "Jonathan Smith" meet here. */
export function looseName(v: string | null): string {
  const words = (v ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).filter((w) => w !== '')
  if (words.length < 2) return ''
  const last = words[words.length - 1]
  return last.length >= 3 ? `${words[0].slice(0, 3)}|${last}` : ''
}

export function normPhone(v: string | null): string {
  const d = (v ?? '').replace(/\D/g, '')
  return d.length >= PHONE_DIGITS ? d.slice(-PHONE_DIGITS) : ''
}

export function normEmail(v: string | null): string {
  return (v ?? '').trim().toLowerCase()
}

export function bookedIdentity(rows: readonly PersonRow[]): BookedIdentity {
  const ids = new Set<string>(); const names = new Set<string>(); const looseNames = new Set<string>()
  const phones = new Set<string>(); const emails = new Set<string>()
  for (const r of rows) {
    ids.add(r.id)
    const n = normName(r.display_name); if (n.length >= MIN_NAME_LETTERS) names.add(n)
    const l = looseName(r.display_name); if (l !== '') looseNames.add(l)
    const p = normPhone(r.primary_phone); if (p !== '') phones.add(p)
    const e = normEmail(r.primary_email); if (e !== '') emails.add(e)
  }
  return { ids, names, looseNames, phones, emails }
}

/** True when this guest is not a booked record but matches one by email, phone, full name or loose name. */
export function sameAsBookedGuest(row: PersonRow, booked: BookedIdentity): boolean {
  if (booked.ids.has(row.id)) return false
  const e = normEmail(row.primary_email); if (e !== '' && booked.emails.has(e)) return true
  const p = normPhone(row.primary_phone); if (p !== '' && booked.phones.has(p)) return true
  const n = normName(row.display_name); if (n.length >= MIN_NAME_LETTERS && booked.names.has(n)) return true
  const l = looseName(row.display_name)
  return l !== '' && booked.looseNames.has(l)
}
