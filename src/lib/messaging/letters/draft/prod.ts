/**
 * Auto-draft of countdown letters: the production wiring of run.ts (database reads, the writer model, the store).
 * The model client is created inside the call (askJson builds its providers per call), never at module load.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { askJson, buildProviders, type AskJsonArgs, type AskJsonDeps } from '@/lib/ai/failover'
import { nzTodayIso } from '@/lib/crm/booking-view'
import { loadEmailSettings } from '@/lib/crm/email-templates/settings-store'
import { checkTemplateForSave } from '@/lib/crm/email-templates/template-input'
import { appendTemplateVersion } from '@/lib/crm/email-templates/template-store'
import { supabaseAdmin } from '@/lib/supabase'
import { cadenceFor } from '../load'
import { loadBookingFacts } from '../load-bookings'
import { planCountdownCalendar } from '../plan'
import { LETTER_DRAFT_JSON_SCHEMA, LetterDraftSchema, buildLetterSystemPrompt, buildLetterUserPrompt, type LetterDraft } from './prompt'
import { AUTODRAFT_ACTOR, RETRY_AFTER_DAYS, autodraftConfig, retryLaterOutcomes, type AutodraftDeps, type AutodraftMode, type SaveInput, type SaveResult } from './run'
import { parseCountdownTemplateKey, type RegisteredLetter } from './select'

const TEMPLATE_TABLE = 'crm_email_templates'
const RUN_LOG_TABLE = 'cron_run_logs'
/** The job name of the scheduled function, whose receipts `loadRecentlyTried` reads (kept equal by a test). */
export const LETTER_AUTODRAFT_JOB = 'crm-letter-autodraft'
const PAGE = 500
/** One letter is a few hundred words; the whole call, all providers together. */
const WRITE_BUDGET_MS = 60_000

function rowsOf(data: unknown): Record<string, unknown>[] {
  if (!Array.isArray(data)) return []
  return data.filter((row): row is Record<string, unknown> => typeof row === 'object' && row !== null)
}

function toRegistered(row: Record<string, unknown>): RegisteredLetter | null {
  if (typeof row.template_key !== 'string' || typeof row.version !== 'number') return null
  if (typeof row.subject !== 'string' || typeof row.body !== 'string') return null
  const parts = parseCountdownTemplateKey(row.template_key)
  if (parts === null) return null
  return { templateKey: row.template_key, version: row.version, subject: row.subject, body: row.body, ...parts, machineDraft: row.created_by === AUTODRAFT_ACTOR }
}

/** Latest version of every `auto-countdown-…` letter of the client. Reads every page; a read error throws. */
export async function loadRegisteredLetters(db: SupabaseClient, clientId: string): Promise<RegisteredLetter[]> {
  const latest = new Map<string, RegisteredLetter>()
  let from = 0
  for (;;) {
    const { data, error } = await db
      .from(TEMPLATE_TABLE)
      .select('template_key, version, subject, body, created_by')
      .eq('client_id', clientId)
      .like('template_key', 'auto-countdown-%')
      .order('template_key', { ascending: true })
      .order('version', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`${TEMPLATE_TABLE}: ${error.message}`)
    const rows = rowsOf(data)
    for (const row of rows) {
      const letter = toRegistered(row)
      if (letter === null) continue
      const known = latest.get(letter.templateKey)
      if (known === undefined || known.version < letter.version) latest.set(letter.templateKey, letter)
    }
    // Stop only on an empty page: a server that caps a page below PAGE must not look like the end of the list.
    if (rows.length === 0) break
    from += rows.length
  }
  return Array.from(latest.values())
}

/** Template save rules (placeholders, links, banned wording), then version 1, switched off. Never overwrites. */
export async function saveDraft(db: SupabaseClient, input: SaveInput): Promise<SaveResult> {
  const settings = await loadEmailSettings(db, input.clientId)
  // No readable send settings = the wording rules cannot be checked: a machine draft is not stored unchecked.
  if (settings.kind !== 'ok') return { ok: false, reason: 'refused', detail: 'email settings unreadable: wording rules not checked' }
  const fields = { subject: input.subject, body: input.body, factSource: 'none', pickMode: 'none' } as const
  const check = checkTemplateForSave(fields, settings.settings)
  // Only the rule named before the bracket: the bracket holds the matched wording of the letter.
  if (check.errors.length > 0) return { ok: false, reason: 'refused', detail: `template rule: ${check.errors[0].split('（')[0]}` }
  const result = await appendTemplateVersion(db, {
    clientId: input.clientId,
    templateKey: input.templateKey,
    baseVersion: null,
    name: input.name,
    ...fields,
    pickFilter: {},
    status: 'disabled',
    changeNote: input.changeNote,
    createdBy: AUTODRAFT_ACTOR,
  })
  if (result.ok) return { ok: true }
  return { ok: false, reason: result.reason === 'conflict' ? 'exists' : 'refused', detail: `store: ${result.reason}` }
}

function lettersOfClient(summary: unknown, clientId: string): Record<string, unknown>[] {
  const perClient = typeof summary === 'object' && summary !== null && 'per_client' in summary ? summary.per_client : null
  return rowsOf(perClient).filter((c) => c.clientId === clientId).flatMap((c) => rowsOf(c.letters))
}

/**
 * Template keys this job wrote for in the last RETRY_AFTER_DAYS days without storing a draft. Read from the job's own
 * run receipts; a read error throws (the client's run ends: better no draft than paying for the same failure daily).
 */
export async function loadRecentlyTried(db: SupabaseClient, clientId: string, mode: AutodraftMode, now: Date = new Date()): Promise<Set<string>> {
  const since = new Date(now.getTime() - RETRY_AFTER_DAYS * 86_400_000).toISOString()
  const { data, error } = await db.from(RUN_LOG_TABLE).select('summary').eq('job_name', LETTER_AUTODRAFT_JOB).gte('started_at', since).order('started_at', { ascending: false }).limit(100)
  if (error) throw new Error(`${RUN_LOG_TABLE}: ${error.message}`)
  const outcomes: readonly string[] = retryLaterOutcomes(mode)
  const keys = new Set<string>()
  for (const run of rowsOf(data)) {
    for (const letter of lettersOfClient(run.summary, clientId)) {
      if (typeof letter.templateKey === 'string' && typeof letter.outcome === 'string' && outcomes.includes(letter.outcome)) keys.add(letter.templateKey)
    }
  }
  return keys
}

/** The writer's provider list: the first configured one only. A letter is one call, or two when its first answer is malformed. */
export type BuildProviders = (args: AskJsonArgs<LetterDraft>) => NonNullable<AskJsonDeps['providers']>

export function createAutodraftDeps(db: SupabaseClient = supabaseAdmin, ask: AskJsonDeps = {}, build: BuildProviders = (args) => buildProviders(args)): AutodraftDeps {
  return {
    async loadConfig(clientId) {
      const { data, error } = await db.from('clients').select('leads_config').eq('id', clientId).maybeSingle()
      if (error) throw new Error(`clients: ${error.message}`)
      const row: unknown = data
      const leadsConfig = typeof row === 'object' && row !== null && 'leads_config' in row ? row.leads_config : null
      return autodraftConfig(leadsConfig)
    },
    async loadPlanned(clientId, today) {
      const cadence = cadenceFor(clientId)
      if (cadence === null) return []
      const { facts } = await loadBookingFacts(db, clientId)
      return planCountdownCalendar(facts, today, cadence)
    },
    loadRegistered: (clientId) => loadRegisteredLetters(db, clientId),
    loadRecentlyTried: (clientId, mode) => loadRecentlyTried(db, clientId, mode),
    async write(target, references) {
      const args: AskJsonArgs<LetterDraft> = {
        system: buildLetterSystemPrompt(),
        user: buildLetterUserPrompt(target, references),
        schema: LetterDraftSchema,
        jsonSchema: { name: 'countdown_letter_draft', schema: LETTER_DRAFT_JSON_SCHEMA },
        totalBudgetMs: WRITE_BUDGET_MS,
        bypassGateway: true,
        maxOutputTokens: 2000,
      }
      // One provider only, no fail-over to a second bill.
      const answer = await askJson(args, { ...ask, providers: build(args).slice(0, 1) })
      return { draft: { subject: answer.data.subject, body: answer.data.body }, model: `${answer.provider}:${answer.model}` }
    },
    save: (input) => saveDraft(db, input),
    today: () => nzTodayIso(),
  }
}
