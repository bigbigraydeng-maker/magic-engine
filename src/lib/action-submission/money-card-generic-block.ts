/**
 * The shared confirmation route must not decide a money card.
 * Deciding it there marks the card confirmed but never writes Meta, and the
 * money route then refuses the same card as already decided. Budget and
 * pause-ad-set cards stay on their own routes, which decide and write together.
 */

import type { KernelDeps } from '@/lib/kernel/deps'
import { readStoredCard } from '@/lib/confirmation-card/view'
import { BUDGET_CARD_WHAT_PREFIX } from '@/lib/ads-budget-card/copy'
import { PAUSE_AD_SET_WHAT } from '@/lib/ads-strategy/paused-draft-copy'
import { MONEY_ACTION } from './money-card'

export const MONEY_GENERIC_REFUSAL_BUDGET =
  '这张调预算卡不能在这里点。请在调预算卡自己的按钮上确认，那边点了才会真的改。这次没有改。'
export const MONEY_GENERIC_REFUSAL_PAUSE =
  '这张暂停广告组卡不能在这里点。请在暂停广告组卡自己的按钮上确认，那边点了才会真的暂停。这次没有改。'
export const MONEY_GENERIC_UNREAD = '读不出这张卡是不是改钱的卡，这次没有改。请稍后再点。'

type Lane = 'budget' | 'pause_adset'

export async function blockMoneyOnGenericDecision(
  kernel: Pick<KernelDeps, 'supabase' | 'requireRun'>,
  clientId: string,
  runId: string,
): Promise<string | null> {
  const held = await heldLane(kernel.supabase, clientId, runId)
  if (held === 'unread') return MONEY_GENERIC_UNREAD
  const lane = held ?? await laneFromCard(kernel, clientId, runId)
  if (lane === 'budget') return MONEY_GENERIC_REFUSAL_BUDGET
  if (lane === 'pause_adset') return MONEY_GENERIC_REFUSAL_PAUSE
  return null
}

async function heldLane(
  sb: KernelDeps['supabase'],
  clientId: string,
  runId: string,
): Promise<Lane | null | 'unread'> {
  const { data, error } = await sb.from('flywheel_actions').select('payload')
    .eq('client_id', clientId).eq('action_type', MONEY_ACTION).eq('payload->>cardRunId', runId)
  if (error) return 'unread'
  const rows = (data ?? []) as Array<{ payload?: { lane?: unknown } | null }>
  if (rows.length === 0) return null
  return rows.some((row) => row.payload?.lane === 'pause_adset') ? 'pause_adset' : 'budget'
}

async function laneFromCard(
  kernel: Pick<KernelDeps, 'requireRun'>,
  clientId: string,
  runId: string,
): Promise<Lane | null> {
  const run = await kernel.requireRun(runId)
  if (run.client_id !== clientId) return null
  const stored = readStoredCard(run.input)
  if (!stored) return null
  if (stored.what.startsWith(BUDGET_CARD_WHAT_PREFIX)) return 'budget'
  if (stored.what === PAUSE_AD_SET_WHAT) return 'pause_adset'
  return null
}
