/**
 * DB access for monthly_deck_drafts (service role). Every mutation is a conditional
 * update so two FDEs / a retried request can never publish or edit the same draft twice.
 */
import { supabaseAdmin } from '@/lib/supabase'
import type { MonthlyReportData } from '@/lib/reports/monthly-aggregator'

export type DeckDraftStatus = 'draft' | 'published' | 'revoked'

export interface DeckDraftRow {
  id: string
  client_id: string
  period_key: string
  status: DeckDraftStatus
  report_snapshot: MonthlyReportData
  overrides: Record<string, unknown>
  share_expires_at: string | null
  reviewed_by_email: string | null
  published_at: string | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

/** Columns safe to send to the FDE UI (never the token hash). */
const LIST_COLUMNS =
  'id, client_id, period_key, status, overrides, share_expires_at, reviewed_by_email, published_at, revoked_at, created_at, updated_at'
const DETAIL_COLUMNS = `${LIST_COLUMNS}, report_snapshot`

export type DeckDraftSummary = Omit<DeckDraftRow, 'report_snapshot'>

export async function hasDraft(clientId: string, periodKey: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .select('id')
    .eq('client_id', clientId)
    .eq('period_key', periodKey)
    .maybeSingle()
  if (error) throw new Error(`monthly_deck_drafts lookup failed: ${error.message}`)
  return data != null
}

/** Returns true when a new row was inserted, false when one already existed. */
export async function insertDraftIfMissing(input: {
  clientId: string
  periodKey: string
  snapshot: MonthlyReportData
}): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .upsert(
      {
        client_id: input.clientId,
        period_key: input.periodKey,
        report_snapshot: input.snapshot,
        status: 'draft',
        generated_by: 'cron',
      },
      { onConflict: 'client_id,period_key', ignoreDuplicates: true },
    )
    .select('id')
  if (error) throw new Error(`monthly_deck_drafts insert failed: ${error.message}`)
  return (data ?? []).length > 0
}

export async function listDraftsForClient(clientId: string): Promise<DeckDraftSummary[]> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .select(LIST_COLUMNS)
    .eq('client_id', clientId)
    .order('period_key', { ascending: false })
    .limit(24)
  if (error) throw new Error(`monthly_deck_drafts list failed: ${error.message}`)
  return (data ?? []) as DeckDraftSummary[]
}

export interface PendingDeckRow extends DeckDraftSummary {
  client_name: string | null
}

export async function listPendingDrafts(): Promise<PendingDeckRow[]> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .select(`${LIST_COLUMNS}, clients(name)`)
    .eq('status', 'draft')
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) throw new Error(`monthly_deck_drafts pending failed: ${error.message}`)
  return ((data ?? []) as Array<DeckDraftSummary & { clients: { name: string } | { name: string }[] | null }>).map(
    ({ clients, ...row }) => ({
      ...row,
      client_name: Array.isArray(clients) ? (clients[0]?.name ?? null) : (clients?.name ?? null),
    }),
  )
}

/** Always scoped by client id so a draft id from another client is a miss. */
export async function getDraft(clientId: string, draftId: string): Promise<DeckDraftRow | null> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .select(DETAIL_COLUMNS)
    .eq('id', draftId)
    .eq('client_id', clientId)
    .maybeSingle()
  if (error) throw new Error(`monthly_deck_drafts get failed: ${error.message}`)
  return (data as DeckDraftRow | null) ?? null
}

/** Only a draft or a revoked row can be edited (a published link is frozen). Returns false when nothing matched. */
export async function saveOverrides(input: {
  clientId: string
  draftId: string
  overrides: Record<string, unknown>
  email: string | null
}): Promise<boolean> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .update({
      overrides: input.overrides,
      reviewed_by_email: input.email,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.draftId)
    .eq('client_id', input.clientId)
    .in('status', ['draft', 'revoked'])
    .select('id')
  if (error) throw new Error(`monthly_deck_drafts save failed: ${error.message}`)
  return (data ?? []).length > 0
}

/** draft|revoked -> published with a brand-new token (old link stays dead). False if it was already published. */
export async function publishDraft(input: {
  clientId: string
  draftId: string
  tokenHash: string
  expiresAt: Date
  email: string | null
}): Promise<boolean> {
  const nowIso = new Date().toISOString()
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .update({
      status: 'published',
      share_token_hash: input.tokenHash,
      share_expires_at: input.expiresAt.toISOString(),
      reviewed_by_email: input.email,
      published_at: nowIso,
      revoked_at: null,
      updated_at: nowIso,
    })
    .eq('id', input.draftId)
    .eq('client_id', input.clientId)
    .in('status', ['draft', 'revoked'])
    .select('id')
  if (error) throw new Error(`monthly_deck_drafts publish failed: ${error.message}`)
  return (data ?? []).length > 0
}

/** published -> revoked. The hash stays so the dead link keeps answering "unavailable". */
export async function revokeDraft(input: {
  clientId: string
  draftId: string
  email: string | null
}): Promise<boolean> {
  const nowIso = new Date().toISOString()
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .update({ status: 'revoked', revoked_at: nowIso, reviewed_by_email: input.email, updated_at: nowIso })
    .eq('id', input.draftId)
    .eq('client_id', input.clientId)
    .eq('status', 'published')
    .select('id')
  if (error) throw new Error(`monthly_deck_drafts revoke failed: ${error.message}`)
  return (data ?? []).length > 0
}

export interface SharedDeckRow {
  status: DeckDraftStatus
  share_expires_at: string | null
  report_snapshot: MonthlyReportData
  overrides: Record<string, unknown>
}

export async function findByTokenHash(tokenHash: string): Promise<SharedDeckRow | null> {
  const { data, error } = await supabaseAdmin
    .from('monthly_deck_drafts')
    .select('status, share_expires_at, report_snapshot, overrides')
    .eq('share_token_hash', tokenHash)
    .maybeSingle()
  if (error) throw new Error(`monthly_deck_drafts token lookup failed: ${error.message}`)
  return (data as SharedDeckRow | null) ?? null
}
