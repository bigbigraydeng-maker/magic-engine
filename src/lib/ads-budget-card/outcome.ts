/**
 * Read-only outcome for the ad set daily budget card.
 *
 * Reads existing flywheel_actions rows and turns them into a short display
 * line. Never writes. No `any`.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { CardStatus } from '@/lib/confirmation-card/view'
import { BUDGET_CARD_WHAT_PREFIX, money } from '@/lib/ads-budget-card/copy'
import { ADS_ACTION_TYPE } from '@/lib/flywheel/vocabulary'

export type BudgetOutcomeState = 'done' | 'failed' | 'working' | 'unknown'

export interface BudgetCardOutcome {
  readonly state: BudgetOutcomeState
  readonly line: string
}

export interface BudgetOutcomeCard {
  readonly runId: string
  readonly what: string
  readonly status: CardStatus
}

const WORKING_LINE =
  '正在改，还没拿到 Meta 的结果。超过 2 分钟还是这样，请到 Meta 后台看实际数字。'

const HOLDING_LINE =
  '点过确认了，还没看到改动。超过 2 分钟还是这样，请到 Meta 后台看实际数字。'

const UNREADABLE_LINE = '点过确认了，改没改成暂时读不到。请刷新再看，别重复操作。'

const MONEY_ACTION = 'ads.money_card'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function trimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function isBudgetPayload(payload: Record<string, unknown>): boolean {
  if (payload.kind === 'adset_daily_budget') return true
  return payload.kind === 'money_card' && payload.lane === 'budget'
}

export function outcomeFromPayload(payload: unknown): BudgetCardOutcome | 'holding' | null {
  if (!isRecord(payload)) return null
  if (!isBudgetPayload(payload)) return null

  const text = trimmedString(payload.resultLine)
  const status = payload.status

  if (status === 'holding') return 'holding'

  if (status === 'writing') {
    return { state: 'working', line: WORKING_LINE }
  }

  if (status === 'executed') {
    const beforeCents = payload.beforeCents
    const afterCents = payload.afterCents
    const readbackCents = payload.readbackCents
    if (
      // A replayed write (same key, already done) reports no new write but a matched read-back.
      (payload.wroteMeta === true || payload.readbackMatched === true) &&
      isSafeInt(beforeCents) &&
      isSafeInt(afterCents) &&
      isSafeInt(readbackCents) &&
      readbackCents === afterCents
    ) {
      return {
        state: 'done',
        line: `每天从 ${money(beforeCents)} 改到 ${money(afterCents)}，Meta 读回 ${money(readbackCents)}。`,
      }
    }
    return { state: 'unknown', line: text || UNREADABLE_LINE }
  }

  if (status === 'awaiting') {
    return { state: 'unknown', line: text || '还没改，在等下一步。' }
  }

  if (status === 'failed') {
    return { state: 'failed', line: `原因：${text || '没有拿到原因。'}` }
  }

  return null
}

export async function budgetOutcomes(
  sb: SupabaseClient,
  clientId: string,
  cards: readonly BudgetOutcomeCard[],
): Promise<Map<string, BudgetCardOutcome>> {
  const out = new Map<string, BudgetCardOutcome>()

  const considered = cards.filter(
    (card) => card.status === 'confirmed' && card.what.startsWith(BUDGET_CARD_WHAT_PREFIX),
  )
  if (considered.length === 0) return out

  const runIds = considered.map((card) => card.runId)

  const markAllUnreadable = (): void => {
    for (const card of considered) {
      out.set(card.runId, { state: 'unknown', line: UNREADABLE_LINE })
    }
  }

  let rows: readonly { payload?: unknown }[]
  try {
    const { data, error } = await sb
      .from('flywheel_actions')
      .select('payload')
      .eq('client_id', clientId)
      .in('action_type', [MONEY_ACTION, ADS_ACTION_TYPE.ADJUST_ADSET_DAILY_BUDGET])
      .in('payload->>cardRunId', runIds)
    if (error) {
      markAllUnreadable()
      return out
    }
    rows = (data ?? []) as readonly { payload?: unknown }[]
  } catch {
    markAllUnreadable()
    return out
  }

  const seen = new Set<string>()
  const duplicated = new Set<string>()

  for (const row of rows) {
    const payload = row.payload
    if (!isRecord(payload)) continue
    const cardRunId = payload.cardRunId
    if (typeof cardRunId !== 'string') continue

    if (seen.has(cardRunId)) {
      duplicated.add(cardRunId)
      continue
    }
    seen.add(cardRunId)

    const outcome = outcomeFromPayload(payload)
    if (outcome === null) continue
    if (outcome === 'holding') {
      out.set(cardRunId, { state: 'working', line: HOLDING_LINE })
      continue
    }
    out.set(cardRunId, outcome)
  }

  for (const cardRunId of duplicated) {
    out.set(cardRunId, { state: 'unknown', line: UNREADABLE_LINE })
  }

  return out
}
