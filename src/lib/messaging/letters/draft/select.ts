/**
 * Auto-draft of countdown letters: which planned letters still have no text, and which already-registered letters
 * the draft may be written from. Pure: no I/O, no model.
 *
 * A draft is only ever written FROM letters a person already registered (the references; a machine draft nobody has
 * saved over is never one). A planned letter with no
 * usable reference is not drafted: it is reported as `no_reference`, so somebody writes it (nothing is invented).
 *
 * Layer: the travel version (letters counted down to a departure date), same as the cadence it reads. Nothing here
 * knows a client, a named tour or a month's topic.
 */

import { daysBetween } from '../dates'
import { buildTemplateKey } from '../keys'
import type { MonthsLeft, NzDate, PlannedLetter } from '../types'

/** One registered countdown letter (latest version of its template key). */
export interface RegisteredLetter {
  templateKey: string
  version: number
  subject: string
  body: string
  /** Parsed from the template key. */
  sendDate: NzDate
  tourCode: string
  departOn: NzDate
  monthsLeft: MonthsLeft
  /** The latest version was stored by the auto-draft and nobody has saved over it: never used as a reference. */
  machineDraft: boolean
}

export type ReferenceRole = 'same_batch_same_months' | 'same_batch' | 'same_tour_earlier' | 'same_months_earlier'

export interface Reference {
  role: ReferenceRole
  letter: RegisteredLetter
}

export interface DraftTarget {
  planned: PlannedLetter
  templateKey: string
}

const KEY_RE = /^auto-countdown-(\d{4})(\d{2})(\d{2})-([a-z0-9]{7})-(\d{4})(\d{2})(\d{2})-(w|m[1-6])$/

/** `auto-countdown-<send>-<tour code>-<depart>-<m N | w>` → its parts; anything else → null. */
export type CountdownKeyParts = Pick<RegisteredLetter, 'sendDate' | 'tourCode' | 'departOn' | 'monthsLeft'>

export function parseCountdownTemplateKey(key: string): CountdownKeyParts | null {
  const m = KEY_RE.exec(key)
  if (!m) return null
  const monthsLeft: MonthsLeft = m[8] === 'w' ? 'weekly' : Number(m[8].slice(1))
  return { sendDate: `${m[1]}-${m[2]}-${m[3]}`, tourCode: m[4], departOn: `${m[5]}-${m[6]}-${m[7]}`, monthsLeft }
}

/**
 * Planned letters from `today` up to `horizonDays` ahead whose template key is not registered yet, soonest first.
 * A letter whose key cannot be built is skipped (the list page skips it too).
 */
export function lettersNeedingDraft(
  planned: readonly PlannedLetter[],
  registeredKeys: ReadonlySet<string>,
  today: NzDate,
  horizonDays: number,
): DraftTarget[] {
  const out: DraftTarget[] = []
  for (const letter of planned) {
    const ahead = daysBetween(today, letter.sendDate)
    if (ahead === null || ahead < 0 || ahead > horizonDays) continue
    const templateKey = buildTemplateKey({ sendDate: letter.sendDate, tourId: letter.tourId, departOn: letter.departOn, monthsLeft: letter.monthsLeft })
    if (templateKey === null || registeredKeys.has(templateKey)) continue
    out.push({ planned: letter, templateKey })
  }
  return out.sort((a, b) => (a.planned.sendDate === b.planned.sendDate ? a.planned.departOn.localeCompare(b.planned.departOn) : a.planned.sendDate.localeCompare(b.planned.sendDate)))
}

const ROLE_ORDER: readonly ReferenceRole[] = ['same_batch_same_months', 'same_batch', 'same_tour_earlier', 'same_months_earlier']
/** How many references of each role go to the writer at most. */
const PER_ROLE = 2
export const MAX_REFERENCES = 5

function roleOf(target: DraftTarget, tourCode: string, letter: RegisteredLetter): ReferenceRole | null {
  const t = target.planned
  if (letter.templateKey === target.templateKey || letter.machineDraft) return null
  if (letter.sendDate === t.sendDate) return letter.monthsLeft === t.monthsLeft ? 'same_batch_same_months' : 'same_batch'
  if (letter.sendDate > t.sendDate) return null
  if (letter.tourCode === tourCode && letter.departOn === t.departOn) return 'same_tour_earlier'
  return letter.monthsLeft === t.monthsLeft ? 'same_months_earlier' : null
}

/**
 * The registered letters a draft for `target` may be written from, best first:
 *  1. same batch day and same months-left (another tour's version of this very letter);
 *  2. same batch day (carries this month's shared section);
 *  3. this tour's own earlier letters (so the new one continues them and does not repeat them);
 *  4. earlier letters at the same months-left (the practical tips for this stage).
 * Within a role, newest batch first. `tourCode` is the target tour's code (keys.tourCodeOf).
 */
export function referencesFor(target: DraftTarget, tourCode: string, registered: readonly RegisteredLetter[]): Reference[] {
  const byRole = new Map<ReferenceRole, RegisteredLetter[]>()
  for (const letter of registered) {
    const role = roleOf(target, tourCode, letter)
    if (role === null) continue
    byRole.set(role, [...(byRole.get(role) ?? []), letter])
  }
  const out: Reference[] = []
  for (const role of ROLE_ORDER) {
    const letters = (byRole.get(role) ?? []).sort((a, b) => b.sendDate.localeCompare(a.sendDate) || a.templateKey.localeCompare(b.templateKey))
    for (const letter of letters.slice(0, PER_ROLE)) out.push({ role, letter })
  }
  return out.slice(0, MAX_REFERENCES)
}

/**
 * Enough to write from? The shared section of the month only exists in a letter of the same batch day, so without one
 * the draft would have to invent it: not drafted. (A same-batch letter at another months-left is enough: the stage
 * tips then come from roles 3 and 4, or the writer keeps to what the references say.)
 */
export function hasUsableReference(references: readonly Reference[]): boolean {
  return references.some((r) => r.role === 'same_batch_same_months' || r.role === 'same_batch')
}
