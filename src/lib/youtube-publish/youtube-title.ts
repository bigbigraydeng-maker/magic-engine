/**
 * A film's own YouTube title (PM 2026-12-08 「做」): the YouTube Short may carry a title of its own while the Facebook
 * caption stays exactly as reviewed. Without one, the title is built as before (shorts-copy.ts).
 *
 * It is stored in the work order's existing brief JSON (`brief.youtube_title`) together with the record of who set
 * it, when, why, and which title it replaced. Writes go through ME's admin endpoint only
 * (api/clients/[id]/youtube/title), never straight into the database.
 *
 * Nothing is relaxed: the new title must itself pass the same pre-upload checks the staging job runs (title words
 * seen or heard in the footage, no price, best frame, website evidence) and match a documentary episode, or it is
 * not saved. It is refused once the film has a copy on YouTube (or one is uploading): from then on the title
 * YouTube holds is the one the public step checks. Touches nothing on YouTube; nothing client-specific lives here.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { isAssetOnly } from '@/lib/factory/deliverable'
import { copyStateOf, type ReceiptFact } from './auto-stage'
import { hasPriceText } from './gate-evidence'
import { loadStagingChecks, type StagingChecks } from './gates-loader'
import { cleanYouTubeTitle, shortsTitle, YOUTUBE_TITLE_KEY } from './shorts-copy'
import { receiptFactsFor, REVIEWED_ORDER_STATUSES } from './store'
import { notPassing } from './workflow'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const NOTE_MAX = 500
const HISTORY_MAX = 5

function rec(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

export interface TitleInput {
  workOrderId: string
  title: string
  /** Why the title is set and on whose authority, in plain words. Required. */
  note: string
  /** Run the checks and report, save nothing. */
  dryRun: boolean
}

export function parseTitleInput(body: unknown): { ok: true; input: TitleInput } | { ok: false; error: string } {
  const b = rec(body)
  const workOrderId = typeof b['workOrderId'] === 'string' && UUID.test(b['workOrderId']) ? b['workOrderId'] : null
  const title = cleanYouTubeTitle(b['title'])
  const note = typeof b['note'] === 'string' && b['note'].trim() && b['note'].trim().length <= NOTE_MAX ? b['note'].trim() : null
  if (!workOrderId || !title || !note) {
    return { ok: false, error: `Provide workOrderId (uuid), title (one line, 1-100 characters) and note (why, 1-${NOTE_MAX} characters)` }
  }
  if (b['dryRun'] !== undefined && typeof b['dryRun'] !== 'boolean') return { ok: false, error: 'dryRun must be true or false' }
  if (/:\/\/|\bwww\./i.test(title)) return { ok: false, error: 'the title must not contain a link' }
  if (hasPriceText(title)) return { ok: false, error: 'the title must not contain a price' }
  return { ok: true, input: { workOrderId, title, note, dryRun: b['dryRun'] === true } }
}

export interface TitleOrderRow {
  id: string
  status: string
  brief: unknown
  updated_at: string
}

export interface TitleDeps {
  readOrder: (clientId: string, workOrderId: string) => Promise<TitleOrderRow | null>
  receiptFacts: (clientId: string, workOrderIds: string[]) => Promise<ReceiptFact[]>
  stagingChecks: (clientId: string, workOrderId: string, title: string) => Promise<StagingChecks>
  /** Saves the brief only if the row is unchanged since it was read; false if it changed. */
  writeBrief: (clientId: string, workOrderId: string, brief: Record<string, unknown>, expectedUpdatedAt: string, nowIso: string) => Promise<boolean>
  now: () => Date
}

export interface TitleRecord {
  text: string
  set_by: string
  set_at: string
  note: string
  /** The title YouTube would have used before this one. */
  replaced: string | null
  /** Earlier records of this film, newest first (without their own history). */
  history: Array<Omit<TitleRecord, 'history'>>
}

export type TitleResult =
  | { ok: true; saved: boolean; title: string; replaced: string | null; checks: StagingChecks; record?: TitleRecord }
  | { ok: false; status: 404 | 409 | 422; error: string; checks?: StagingChecks }

function previousRecords(brief: unknown): Array<Omit<TitleRecord, 'history'>> {
  const prev = rec(rec(brief)[YOUTUBE_TITLE_KEY])
  if (typeof prev['text'] !== 'string') return []
  const { history, ...own } = prev
  const older = Array.isArray(history) ? (history as Array<Omit<TitleRecord, 'history'>>) : []
  return [own as Omit<TitleRecord, 'history'>, ...older].slice(0, HISTORY_MAX)
}

/** Checks the new title like the staging job would, then (unless a dry run) stores it with its record. */
export async function recordYouTubeTitle(
  clientId: string,
  input: TitleInput,
  recordedBy: string,
  deps: TitleDeps = productionTitleDeps,
): Promise<TitleResult> {
  const row = await deps.readOrder(clientId, input.workOrderId)
  if (!row) return { ok: false, status: 404, error: 'no such work order for this client' }
  if (!REVIEWED_ORDER_STATUSES.has(row.status) || isAssetOnly(row.brief)) {
    return { ok: false, status: 409, error: 'only a reviewed film that may leave the factory can get a YouTube title' }
  }
  const state = copyStateOf(await deps.receiptFacts(clientId, [row.id]))
  if (state === 'has_copy' || state === 'in_progress') {
    return { ok: false, status: 409, error: 'this film already has a copy on YouTube (or one is uploading); its title is not changed here' }
  }
  const checks = await deps.stagingChecks(clientId, row.id, input.title)
  const failing = notPassing(checks.gates)
  if (failing.length > 0 || checks.documentary.kind !== 'match') {
    const why = failing.length > 0 ? `checks not passed: ${failing.map((g) => g.id).join(', ')}` : 'no documentary episode matches the title'
    return { ok: false, status: 422, error: `the new title does not pass the pre-upload checks (${why}); nothing saved`, checks }
  }
  const replaced = shortsTitle(row.brief)
  if (input.dryRun) return { ok: true, saved: false, title: input.title, replaced, checks }
  const nowIso = deps.now().toISOString()
  const record: TitleRecord = {
    text: input.title, set_by: recordedBy, set_at: nowIso, note: input.note, replaced, history: previousRecords(row.brief),
  }
  const saved = await deps.writeBrief(clientId, row.id, { ...rec(row.brief), [YOUTUBE_TITLE_KEY]: record }, row.updated_at, nowIso)
  if (!saved) return { ok: false, status: 409, error: 'the work order changed while saving; nothing saved, try again' }
  return { ok: true, saved: true, title: input.title, replaced, checks, record }
}

async function readOrder(clientId: string, workOrderId: string): Promise<TitleOrderRow | null> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, status, brief, updated_at')
    .eq('id', workOrderId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw error
  return data ? (data as TitleOrderRow) : null
}

async function writeBrief(
  clientId: string, workOrderId: string, brief: Record<string, unknown>, expectedUpdatedAt: string, nowIso: string,
): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .update({ brief, updated_at: nowIso })
    .eq('id', workOrderId)
    .eq('client_id', clientId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id')
  if (error) throw error
  return Array.isArray(data) && data.length === 1
}

export const productionTitleDeps: TitleDeps = {
  readOrder,
  receiptFacts: receiptFactsFor,
  stagingChecks: (clientId, workOrderId, title) => loadStagingChecks(clientId, workOrderId, title),
  writeBrief,
  now: () => new Date(),
}
