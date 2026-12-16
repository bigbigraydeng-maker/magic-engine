/**
 * A film's own YouTube title (PM 2026-12-08 「做」): the YouTube Short may carry a title of its own while the Facebook
 * caption stays exactly as reviewed. Without one, the title is built as before (shorts-copy.ts).
 *
 * It is stored in the work order's existing brief JSON (`brief.youtube_title`) together with the record of who set
 * it, when, why, and which title it replaced. Writes go through ME's admin endpoint only
 * (api/clients/[id]/youtube/title), never straight into the database.
 *
 * Nothing is relaxed: the new title must itself pass the same pre-upload checks the staging job runs (title words
 * seen or heard in the footage, no price, best frame, website evidence) and match a documentary episode, carry no
 * price or link, and hit none of the client's red-line phrases (the same scan the Facebook caption gets), or it is
 * not saved. It is refused once the staging job would refuse another upload (a copy exists, one is uploading, or an
 * attempt is unresolved) or the film is already public: from then on the title YouTube holds is the one the public
 * step checks. Touches nothing on YouTube; nothing client-specific lives here.
 */

import { supabaseAdmin } from '@/lib/supabase'
import { isAssetOnly } from '@/lib/factory/deliverable'
import { scanPublishCaption } from '@/lib/factory/publish/publish-worker'
import type { ReceiptFact } from './auto-stage'
import { loadStagingChecks, type StagingChecks } from './gates-loader'
import { cleanYouTubeTitle, shortsTitle, titleHasLinkOrPrice, YOUTUBE_TITLE_KEY } from './shorts-copy'
import { hasStagingAttempt, receiptFactsFor, REVIEWED_ORDER_STATUSES } from './store'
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
  if (titleHasLinkOrPrice(title)) return { ok: false, error: 'the title must not contain a price or a link' }
  return { ok: true, input: { workOrderId, title, note, dryRun: b['dryRun'] === true } }
}

export interface TitleOrderRow {
  id: string
  status: string
  brief: unknown
  updated_at: string
  master_brief_id: string | null
}

export interface TitleDeps {
  readOrder: (clientId: string, workOrderId: string) => Promise<TitleOrderRow | null>
  receiptFacts: (clientId: string, workOrderIds: string[]) => Promise<ReceiptFact[]>
  /** The staging job's own "no second upload" rule (store.ts hasStagingAttempt). */
  stagingBlocked: (clientId: string, workOrderId: string) => Promise<boolean>
  /** The client's red-line scan the Facebook caption gets; a reason string = blocked (lookup errors block too). */
  redlineHit: (clientId: string, masterBriefId: string | null, text: string) => Promise<string | null>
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
  if (cleanYouTubeTitle(input.title) !== input.title || titleHasLinkOrPrice(input.title)) {
    return { ok: false, status: 422, error: 'the title must be one clean line of at most 100 characters, with no price or link' }
  }
  const row = await deps.readOrder(clientId, input.workOrderId)
  if (!row) return { ok: false, status: 404, error: 'no such work order for this client' }
  if (!REVIEWED_ORDER_STATUSES.has(row.status) || isAssetOnly(row.brief)) {
    return { ok: false, status: 409, error: 'only a reviewed film that may leave the factory can get a YouTube title' }
  }
  const copyBlocked = await youtubeCopyBlocks(clientId, row.id, deps)
  if (copyBlocked) return { ok: false, status: 409, error: copyBlocked }
  const redline = await deps.redlineHit(clientId, row.master_brief_id, input.title)
  if (redline) return { ok: false, status: 422, error: `the title hits the client's red line (${redline}); nothing saved` }
  const checks = await deps.stagingChecks(clientId, row.id, input.title)
  const failing = notPassing(checks.gates)
  if (failing.length > 0 || checks.documentary.kind !== 'match') {
    const why = failing.length > 0 ? `checks not passed: ${failing.map((g) => g.id).join(', ')}` : 'no documentary episode matches the title'
    return { ok: false, status: 422, error: `the new title does not pass the pre-upload checks (${why}); nothing saved`, checks }
  }
  const replaced = shortsTitle(row.brief)
  if (input.dryRun) return { ok: true, saved: false, title: input.title, replaced, checks }
  // Checked again right before writing: an upload may have started meanwhile.
  const lateBlock = await youtubeCopyBlocks(clientId, row.id, deps)
  if (lateBlock) return { ok: false, status: 409, error: lateBlock }
  const nowIso = laterThan(deps.now(), row.updated_at)
  const record: TitleRecord = {
    text: input.title, set_by: recordedBy, set_at: nowIso, note: input.note, replaced, history: previousRecords(row.brief),
  }
  const saved = await deps.writeBrief(clientId, row.id, { ...rec(row.brief), [YOUTUBE_TITLE_KEY]: record }, row.updated_at, nowIso)
  if (!saved) return { ok: false, status: 409, error: 'the work order changed while saving; nothing saved, try again' }
  return { ok: true, saved: true, title: input.title, replaced, checks, record }
}

/** Why a title may no longer be set, or null: YouTube already holds (or may hold) this film's title. */
async function youtubeCopyBlocks(clientId: string, workOrderId: string, deps: TitleDeps): Promise<string | null> {
  const facts = await deps.receiptFacts(clientId, [workOrderId])
  if (facts.some((r) => r.status === 'published')) return 'this film is already public on YouTube; its title is not changed here'
  if (await deps.stagingBlocked(clientId, workOrderId)) {
    return 'this film already has a copy on YouTube, one is uploading, or an attempt is unresolved; its title is not changed here'
  }
  return null
}

/** `now`, but never at or before the row's previous `updated_at` (other writers compare on it). */
function laterThan(now: Date, previous: string): string {
  const prev = Date.parse(previous)
  return new Date(Number.isFinite(prev) ? Math.max(now.getTime(), prev + 1) : now.getTime()).toISOString()
}

async function readOrder(clientId: string, workOrderId: string): Promise<TitleOrderRow | null> {
  const { data, error } = await supabaseAdmin
    .from('content_work_orders')
    .select('id, status, brief, updated_at, master_brief_id')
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
  stagingBlocked: (clientId, workOrderId) => hasStagingAttempt(clientId, { workOrderId }),
  redlineHit: (clientId, masterBriefId, text) => scanPublishCaption(clientId, masterBriefId, text),
  stagingChecks: (clientId, workOrderId, title) => loadStagingChecks(clientId, workOrderId, title),
  writeBrief,
  now: () => new Date(),
}
