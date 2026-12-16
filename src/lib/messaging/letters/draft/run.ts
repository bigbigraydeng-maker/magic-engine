/**
 * Auto-draft of countdown letters: one client's run. Reads through `deps`, so the tests touch no database or model.
 *
 *   planned letters with no text  →  references (letters a person registered)  →  writer model  →  checks
 *   →  stored as a template version that is SWITCHED OFF (`status: 'disabled'`), with a note saying a machine wrote it.
 *
 * Nothing is sent, nothing is released, no existing version is changed: a draft is only stored for a template key
 * that has no version at all (the store refuses otherwise, so a person's text is never overwritten).
 * mode `dry_run` does everything except store. mode `off` (or no config) does nothing and calls no model.
 */

import { shortTourName } from '@/lib/crm/email-compose/tour-name'
import { tourCodeOf } from '../keys'
import type { MonthsLeft, NzDate, PlannedLetter } from '../types'
import { checkDraft, type DraftFacts, type DraftText } from './checks'
import type { PromptTarget } from './prompt'
import { hasUsableReference, lettersNeedingDraft, referencesFor, type DraftTarget, type Reference, type RegisteredLetter } from './select'

export type AutodraftMode = 'off' | 'dry_run' | 'live'

export interface AutodraftConfig {
  mode: AutodraftMode
  /** Model calls per run at most (each call writes one letter). */
  maxPerRun: number
  /** Only letters sent within this many days are drafted. */
  horizonDays: number
}

export const AUTODRAFT_DEFAULTS = { maxPerRun: 6, horizonDays: 45 } as const
export const AUTODRAFT_LIMITS = { maxPerRun: 12, horizonDays: 90 } as const
/** Stored as the version's author (the store wants an address-shaped value). A letter whose latest version has this author is an unread machine draft. */
export const AUTODRAFT_ACTOR = 'letter-autodraft@system'

function boundedInt(raw: unknown, fallback: number, max: number): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= max ? raw : fallback
}

/** `clients.leads_config.letter_autodraft`. Missing, unreadable or misspelt mode = off. */
export function autodraftConfig(leadsConfig: unknown): AutodraftConfig {
  const node = typeof leadsConfig === 'object' && leadsConfig !== null ? (leadsConfig as Record<string, unknown>).letter_autodraft : null
  const cfg = typeof node === 'object' && node !== null ? (node as Record<string, unknown>) : {}
  const raw = typeof cfg.mode === 'string' ? cfg.mode.trim().toLowerCase() : ''
  const mode: AutodraftMode = raw === 'live' || raw === 'dry_run' ? raw : 'off'
  return {
    mode,
    maxPerRun: boundedInt(cfg.max_per_run, AUTODRAFT_DEFAULTS.maxPerRun, AUTODRAFT_LIMITS.maxPerRun),
    horizonDays: boundedInt(cfg.horizon_days, AUTODRAFT_DEFAULTS.horizonDays, AUTODRAFT_LIMITS.horizonDays),
  }
}

export type LetterOutcome =
  | 'drafted' // stored, switched off
  | 'would_draft' // dry run: written and checked, not stored
  | 'no_reference' // nothing a person wrote to draft from: somebody has to write this one
  | 'check_failed' // the model's text broke a check: not stored
  | 'save_refused' // the template rules or the store refused it
  | 'already_registered' // somebody registered it while this run was going
  | 'model_failed'
  | 'recently_tried' // written within the last days and not stored (failed, or a dry run): not paid for again yet
  | 'not_tried' // over this run's limit

export interface LetterReceipt {
  templateKey: string
  sendDate: NzDate
  departOn: NzDate
  monthsLeft: MonthsLeft
  outcome: LetterOutcome
  /** Template keys (with version) the draft was written from. */
  references: string[]
  /** Problem codes or a fixed phrase. Never a piece of the letter, never a provider's error text. */
  detail: string | null
  /** Characters of the body; never the text itself. */
  bodyLength: number | null
  model: string | null
}

export interface ClientReceipt {
  clientId: string
  mode: AutodraftMode
  today: NzDate
  needing: number
  letters: LetterReceipt[]
  error: string | null
}

export interface WriteResult {
  draft: DraftText
  model: string
}

export interface SaveInput {
  clientId: string
  templateKey: string
  name: string
  subject: string
  body: string
  changeNote: string
}

/** `detail` is a rule id or a fixed phrase, never text of the letter. */
export type SaveResult = { ok: true } | { ok: false; reason: 'exists' | 'refused'; detail: string }

export interface AutodraftDeps {
  loadConfig(clientId: string): Promise<AutodraftConfig>
  /** Planned letters from today on (same plan the list page shows). */
  loadPlanned(clientId: string, today: NzDate): Promise<PlannedLetter[]>
  /** Latest version of every registered countdown letter of this client. */
  loadRegistered(clientId: string): Promise<RegisteredLetter[]>
  /** Template keys this job wrote for in the last days without storing (failed checks, refused, model error, dry run). */
  loadRecentlyTried(clientId: string, mode: AutodraftMode): Promise<ReadonlySet<string>>
  write(target: PromptTarget, references: readonly Reference[]): Promise<WriteResult>
  /** Runs the template save rules, then stores version 1, switched off. Never overwrites. */
  save(input: SaveInput): Promise<SaveResult>
  today(): NzDate
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

/** `2027-03-11` → `11 March 2027`. The dates were validated by the plan. */
export function dateLabel(date: NzDate): string {
  const [y, m, d] = date.split('-').map((p) => Number(p))
  return `${d} ${MONTHS[m - 1] ?? ''} ${y}`
}

function promptTarget(letter: PlannedLetter): PromptTarget {
  return { tourName: shortTourName(letter.tourName), departLabel: dateLabel(letter.departOn), sendLabel: dateLabel(letter.sendDate), monthsLeft: letter.monthsLeft }
}

function draftFacts(letter: PlannedLetter, planned: readonly PlannedLetter[]): DraftFacts {
  return {
    tourName: shortTourName(letter.tourName),
    tourCode: tourCodeOf(letter.tourId),
    otherTourNames: Array.from(new Set(planned.filter((p) => p.tourId !== letter.tourId).map((p) => shortTourName(p.tourName)))),
    departOn: letter.departOn,
    sendDate: letter.sendDate,
    monthsLeft: letter.monthsLeft === 'weekly' ? null : letter.monthsLeft,
  }
}

function stageText(monthsLeft: MonthsLeft): string {
  return monthsLeft === 'weekly' ? '最后一个月每周信' : `离出发 ${monthsLeft} 个月`
}

export function draftName(letter: PlannedLetter): string {
  const [, sm, sd] = letter.sendDate.split('-').map((p) => Number(p))
  const [, dm, dd] = letter.departOn.split('-').map((p) => Number(p))
  return `倒计时信 · ${sm}/${sd} · ${dm} 月 ${dd} 日团 ${shortTourName(letter.tourName)} · ${stageText(letter.monthsLeft)}（AI 起草待审，停用）`.slice(0, 120)
}

export function draftChangeNote(references: readonly Reference[], model: string): string {
  const from = references.map((r) => `${r.letter.templateKey} v${r.letter.version}`).join('、')
  return `AI 自动起草（${model}），没有人看过；停用＝不会发。放行前请通读，核对团名、出发日和每个链接。照这几封改写：${from}`.slice(0, 300)
}

function base(target: DraftTarget, references: readonly Reference[]): LetterReceipt {
  const l = target.planned
  return {
    templateKey: target.templateKey,
    sendDate: l.sendDate,
    departOn: l.departOn,
    monthsLeft: l.monthsLeft,
    outcome: 'not_tried',
    references: references.map((r) => `${r.letter.templateKey}@${r.letter.version}`),
    detail: null,
    bodyLength: null,
    model: null,
  }
}

async function storeDraft(clientId: string, target: DraftTarget, references: readonly Reference[], written: WriteResult, deps: AutodraftDeps): Promise<Pick<LetterReceipt, 'outcome' | 'detail'>> {
  const saved = await deps.save({
    clientId,
    templateKey: target.templateKey,
    name: draftName(target.planned),
    subject: written.draft.subject.trim(),
    body: written.draft.body.trim(),
    changeNote: draftChangeNote(references, written.model),
  })
  if (saved.ok) return { outcome: 'drafted', detail: null }
  return { outcome: saved.reason === 'exists' ? 'already_registered' : 'save_refused', detail: saved.detail.slice(0, 120) }
}

export interface WriteItem {
  target: DraftTarget
  references: Reference[]
  facts: DraftFacts
}

/** One letter: write, check, store (or, in a dry run, stop before storing). Never throws. */
export async function draftOne(clientId: string, mode: AutodraftMode, item: WriteItem, deps: AutodraftDeps): Promise<LetterReceipt> {
  const { target, references } = item
  const receipt = base(target, references)
  let written: WriteResult
  try {
    written = await deps.write(promptTarget(target.planned), references)
  } catch {
    return { ...receipt, outcome: 'model_failed', detail: 'model call failed' }
  }
  const withText = { ...receipt, bodyLength: written.draft.body.trim().length, model: written.model }
  const check = checkDraft(written.draft, item.facts, references)
  if (!check.ok) return { ...withText, outcome: 'check_failed', detail: check.problems.join(', ') }
  if (mode !== 'live') return { ...withText, outcome: 'would_draft' }
  try {
    return { ...withText, ...(await storeDraft(clientId, target, references, written, deps)) }
  } catch {
    return { ...withText, outcome: 'save_refused', detail: 'store call failed' }
  }
}

export interface AutodraftPlan {
  receipt: ClientReceipt
  /** Letters to write this run (at most `maxPerRun`). Carries no recipient: the plan travels through the job runner. */
  toWrite: WriteItem[]
}

function withoutRecipients(target: DraftTarget): DraftTarget {
  return { ...target, planned: { ...target.planned, recipients: [] } }
}

function uniqueByKey(targets: readonly DraftTarget[]): DraftTarget[] {
  const seen = new Set<string>()
  return targets.filter((t) => (seen.has(t.templateKey) ? false : (seen.add(t.templateKey), true)))
}

function sortTargets(cfg: AutodraftConfig, planned: readonly PlannedLetter[], registered: readonly RegisteredLetter[], recent: ReadonlySet<string>, receipt: ClientReceipt): WriteItem[] {
  const today = receipt.today
  const targets = uniqueByKey(lettersNeedingDraft(planned, new Set(registered.map((r) => r.templateKey)), today, cfg.horizonDays))
  receipt.needing = targets.length
  const toWrite: WriteItem[] = []
  for (const full of targets) {
    const target = withoutRecipients(full)
    const references = referencesFor(target, tourCodeOf(target.planned.tourId), registered)
    if (!hasUsableReference(references)) receipt.letters.push({ ...base(target, references), outcome: 'no_reference', detail: 'no registered letter for this send day yet' })
    else if (recent.has(target.templateKey)) receipt.letters.push({ ...base(target, references), outcome: 'recently_tried', detail: null })
    else if (toWrite.length >= cfg.maxPerRun) receipt.letters.push(base(target, references))
    else toWrite.push({ target, references, facts: draftFacts(target.planned, planned) })
  }
  return toWrite
}

/** Decide what this run writes. Off = nothing loaded beyond the config. A read error ends the client, not the run. */
export async function planAutodraft(clientId: string, deps: AutodraftDeps): Promise<AutodraftPlan> {
  const receipt: ClientReceipt = { clientId, mode: 'off', today: deps.today(), needing: 0, letters: [], error: null }
  try {
    const cfg = await deps.loadConfig(clientId)
    receipt.mode = cfg.mode
    if (cfg.mode === 'off') return { receipt, toWrite: [] }
    const [planned, registered, recent] = await Promise.all([deps.loadPlanned(clientId, receipt.today), deps.loadRegistered(clientId), deps.loadRecentlyTried(clientId, cfg.mode)])
    return { receipt, toWrite: sortTargets(cfg, planned, registered, recent, receipt) }
  } catch (err) {
    receipt.error = err instanceof Error ? err.message.slice(0, 300) : 'UNKNOWN_ERROR'
    return { receipt, toWrite: [] }
  }
}

/**
 * Outcomes after which the same letter is left alone for a while (see `loadRecentlyTried`). A dry run's `would_draft`
 * holds back later dry runs only: once the switch is live, a letter that was only rehearsed is drafted at once.
 */
export function retryLaterOutcomes(mode: AutodraftMode): readonly LetterOutcome[] {
  const failed: LetterOutcome[] = ['check_failed', 'save_refused', 'model_failed']
  return mode === 'live' ? failed : [...failed, 'would_draft']
}
export const RETRY_AFTER_DAYS = 7
