/**
 * Reads the account label and budget cap for the paused-draft card.
 * Database only. No Meta calls.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { readClientDailyTotalCap } from '@/lib/approval-source/plan-cap'
import type { AccountCapFacts, LiveSpendByAccount } from '@/lib/marketing-plan/promo/budget-caps'
import { applyOwnWrites, OWN_WRITE_ACTIONS, type OwnWriteRun } from './own-write-overlay'
import type { PausedDraftReview } from './paused-draft-facts'
import {
  spendFromSnapshots,
  spendRowsAreFresh,
  type SnapshotCaptureRow,
  type SnapshotSpendRow,
  type SpendRead,
} from './paused-draft-spend'

export interface PausedDraftContext {
  readonly accountLabel: string
  readonly review: PausedDraftReview
}

export async function loadPausedDraftContext(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
): Promise<PausedDraftContext> {
  const [accounts, config, clientName, spend] = await Promise.all([
    readAccounts(sb, clientId),
    readClientCap(sb, clientId),
    readClientName(sb, clientId),
    readDeliveringSpend(sb, clientId, adAccountId),
  ])
  const budget = await readClientBudget(sb, clientId, adAccountId, accounts.ok, accounts.rows, spend)
  const label = accounts.rows.find((row) => row.ad_account_id === adAccountId)?.label
  return {
    accountLabel: label || clientName || '这位客户的广告账户',
    review: {
      adAccountId,
      accounts: accounts.ok ? accounts.rows.map((row) => toCap(row, budget.currencies)) : null,
      clientCapCents: config,
      liveDeliveringCents: spend.liveDeliveringCents,
      liveByAccount: budget.liveByAccount,
      deliveringAdSetCents: spend.deliveringAdSetCents,
      campaignShapes: spend.campaignShapes,
    },
  }
}

async function readClientBudget(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
  accountsOk: boolean,
  rows: readonly AccountRow[],
  current: SpendRead,
): Promise<{ currencies: ReadonlyMap<string, string | null>; liveByAccount: LiveSpendByAccount }> {
  if (!accountsOk) return { currencies: new Map(), liveByAccount: null }
  const ids = rows.map((row) => row.ad_account_id)
  const [currencies, liveByAccount] = await Promise.all([
    readCurrencyMap(sb, clientId, ids),
    liveAcrossAccounts(sb, clientId, adAccountId, ids, current),
  ])
  return { currencies, liveByAccount }
}

async function readCurrencyMap(
  sb: SupabaseClient,
  clientId: string,
  accountIds: readonly string[],
): Promise<Map<string, string | null>> {
  const pairs = await Promise.all(accountIds.map(async (id) => [id, await readCurrency(sb, clientId, id)] as const))
  return new Map(pairs)
}

async function liveAcrossAccounts(
  sb: SupabaseClient,
  clientId: string,
  currentId: string,
  accountIds: readonly string[],
  current: SpendRead,
): Promise<LiveSpendByAccount> {
  if (current.liveDeliveringCents === null) return null
  const others = accountIds.filter((id) => id !== currentId)
  const reads = await Promise.all(others.map((id) => readDeliveringSpend(sb, clientId, id)))
  const live: Record<string, number> = { [currentId]: current.liveDeliveringCents }
  for (const [index, id] of others.entries()) {
    const cents = reads[index]?.liveDeliveringCents
    if (cents === null || cents === undefined) return null
    live[id] = cents
  }
  return live
}

interface AccountRow {
  ad_account_id: string
  label: string | null
  daily_budget_cap_cents: number | null
}

async function readAccounts(
  sb: SupabaseClient,
  clientId: string,
): Promise<{ ok: boolean; rows: AccountRow[] }> {
  const { data, error } = await sb
    .from('client_meta_ad_accounts')
    .select('ad_account_id, label, daily_budget_cap_cents')
    .eq('client_id', clientId)
  if (error) return { ok: false, rows: [] }
  return { ok: true, rows: (data ?? []) as AccountRow[] }
}

async function readClientCap(sb: SupabaseClient, clientId: string): Promise<number | null> {
  const cap = await readClientDailyTotalCap(sb, clientId)
  return cap.state === 'set' ? cap.cents : null
}

const LOOKBACK_MS = 4 * 86_400_000
const PAGE = 1000
const MAX_PAGES = 20
const SPEND_COLUMNS = 'ad_account_id, level, entity_id, campaign_id, budget_level, daily_budget_minor, effective_status, currency, capture_reason, captured_at, objective'

/** A short last page means the read finished. A full last page, or any failed page, did not. */
export function joinSpendPages<T>(pages: readonly (readonly T[] | null)[], pageSize: number): T[] | null {
  const out: T[] = []
  for (let i = 0; i < pages.length; i += 1) {
    const page = pages[i]
    if (!page || page.length > pageSize) return null
    out.push(...page)
    if (page.length < pageSize) return i === pages.length - 1 ? out : null
  }
  return null
}

export async function readPaged<T>(
  load: (from: number, to: number) => Promise<readonly T[] | null>,
  pageSize: number,
): Promise<T[] | null> {
  const pages: (readonly T[] | null)[] = []
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const from = i * pageSize
    const page = await load(from, from + pageSize - 1)
    pages.push(page)
    if (!page || page.length < pageSize) return joinSpendPages(pages, pageSize)
  }
  return null
}

async function readDeliveringSpend(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
): Promise<SpendRead> {
  const now = Date.now()
  const since = new Date(now - LOOKBACK_MS).toISOString()
  const [rows, captures, foreign, runs] = await Promise.all([
    readSpendRows(sb, clientId, adAccountId, since),
    readCaptureRows(sb, clientId, adAccountId, since),
    otherSpellingHasRows(sb, clientId, adAccountId, since),
    readOwnWrites(sb, clientId, since),
  ])
  if (!rows || !captures || !runs || foreign !== false) return unreadSpend()
  if (rows.length > 0 && !spendRowsAreFresh(rows, now)) return unreadSpend()
  const current = applyOwnWrites(rows, captures, runs, adAccountId)
  return current ? spendFromSnapshots(current, captures, now) : unreadSpend()
}

/**
 * Budget runs that changed Meta, or may have. A rolled-back run ends as dead_letter; there is no
 * `rolled_back` status. The overlay decides what each one may do to the total.
 */
async function readOwnWrites(sb: SupabaseClient, clientId: string, since: string): Promise<OwnWriteRun[] | null> {
  // Running first: a run that finishes between the two reads is then seen twice, never missed.
  const running = await readPaged(async (from, to) => {
    const { data, error } = await sb
      .from('action_runs')
      .select('action_key, status, input, finished_at')
      .eq('client_id', clientId)
      .in('action_key', [...OWN_WRITE_ACTIONS])
      .eq('status', 'running')
      .order('id', { ascending: true })
      .range(from, to)
    if (error) return null
    return (data ?? []) as OwnWriteRun[]
  }, PAGE)
  if (!running) return null
  const settled = await readPaged(async (from, to) => {
    const { data, error } = await sb
      .from('action_runs')
      .select('action_key, status, input, finished_at')
      .eq('client_id', clientId)
      .in('action_key', [...OWN_WRITE_ACTIONS])
      .in('status', ['succeeded', 'failed', 'dead_letter'])
      .gte('finished_at', since)
      .order('finished_at', { ascending: false })
      .order('id', { ascending: true })
      .range(from, to)
    if (error) return null
    return (data ?? []) as OwnWriteRun[]
  }, PAGE)
  return settled ? [...settled, ...running] : null
}

function unreadSpend(): SpendRead {
  return { liveDeliveringCents: null, deliveringAdSetCents: null, campaignShapes: null }
}

function otherAccountIds(adAccountId: string): string[] {
  const bare = adAccountId.startsWith('act_') ? adAccountId.slice(4) : adAccountId
  if (!/^\d+$/.test(bare)) return []
  return [bare, `act_${bare}`].filter((id) => id !== adAccountId)
}

async function otherSpellingHasRows(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
  since: string,
): Promise<boolean | null> {
  for (const other of otherAccountIds(adAccountId)) {
    const { data, error } = await sb
      .from('ad_entity_snapshots')
      .select('entity_id')
      .eq('client_id', clientId)
      .eq('ad_account_id', other)
      .in('level', ['campaign', 'adset'])
      .gte('captured_at', since)
      .limit(1)
    if (error) return null
    if ((data ?? []).length > 0) return true
  }
  return false
}

async function readSpendRows(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
  since: string,
): Promise<SnapshotSpendRow[] | null> {
  return readPaged(async (from, to) => {
    const { data, error } = await sb
      .from('ad_entity_snapshots')
      .select(SPEND_COLUMNS)
      .eq('client_id', clientId)
      .eq('ad_account_id', adAccountId)
      .in('level', ['campaign', 'adset'])
      .gte('captured_at', since)
      .order('captured_at', { ascending: false })
      .order('level', { ascending: true })
      .order('entity_id', { ascending: true })
      .range(from, to)
    if (error) return null
    return (data ?? []) as SnapshotSpendRow[]
  }, PAGE)
}

async function readCaptureRows(
  sb: SupabaseClient,
  clientId: string,
  adAccountId: string,
  since: string,
): Promise<SnapshotCaptureRow[] | null> {
  return readPaged(async (from, to) => {
    const { data, error } = await sb
      .from('ad_snapshot_captures')
      .select('level, complete, skipped_shared, error, captured_at')
      .eq('client_id', clientId)
      .eq('ad_account_id', adAccountId)
      .in('level', ['campaign', 'adset'])
      .gte('captured_at', since)
      .order('captured_at', { ascending: false })
      .order('level', { ascending: true })
      .range(from, to)
    if (error) return null
    return (data ?? []) as SnapshotCaptureRow[]
  }, PAGE)
}

async function readCurrency(sb: SupabaseClient, clientId: string, adAccountId: string): Promise<string | null> {
  const { data, error } = await sb
    .from('ad_entity_snapshots')
    .select('currency')
    .eq('client_id', clientId)
    .eq('ad_account_id', adAccountId)
    .eq('level', 'account')
    .order('captured_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data) return null
  const currency = (data as { currency?: unknown }).currency
  return typeof currency === 'string' && currency.trim() ? currency.trim() : null
}

async function readClientName(sb: SupabaseClient, clientId: string): Promise<string | null> {
  const { data, error } = await sb
    .from('clients')
    .select('name')
    .eq('id', clientId)
    .maybeSingle()
  if (error || !data) return null
  const name = (data as { name?: unknown }).name
  return typeof name === 'string' ? name : null
}

function toCap(row: AccountRow, currencies: ReadonlyMap<string, string | null>): AccountCapFacts {
  return {
    ad_account_id: row.ad_account_id,
    currency: currencies.get(row.ad_account_id) ?? null,
    daily_cap_cents: typeof row.daily_budget_cap_cents === 'number' ? row.daily_budget_cap_cents : null,
    owned_by_client: true,
  }
}
