/**
 * Which drafts may launch themselves: only those built through the frame agent entry.
 * The paused-draft hold row records origin, producer and the built draft id.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { PAUSED_DRAFT_HOLD } from '../paused-draft-facts'

export const FRAME_AGENT_ORIGIN = 'frame_agent'

export type FrameHold = { ok: true; holdId: string; producer: string } | { ok: false; reason: string }

export async function loadFrameHold(sb: SupabaseClient, clientId: string, draftActionId: string): Promise<FrameHold> {
  const { data, error } = await sb
    .from('flywheel_actions')
    .select('id, payload')
    .eq('client_id', clientId)
    .eq('action_type', PAUSED_DRAFT_HOLD)
    .eq('payload->>draftActionId', draftActionId)
  if (error) return { ok: false, reason: '草稿底稿读不到。' }
  const rows = (data ?? []) as { id: string; payload: Record<string, unknown> | null }[]
  if (rows.length !== 1) return { ok: false, reason: '这条草稿不是从框内起草入口建的（找不到唯一的底稿）。' }
  const p = rows[0].payload ?? {}
  if (p.origin !== FRAME_AGENT_ORIGIN) return { ok: false, reason: '这条草稿不是从框内起草入口建的，要人点开投。' }
  if (p.status !== 'built') return { ok: false, reason: '这条草稿的底稿不是「已建成」。' }
  const producer = typeof p.producer === 'string' ? p.producer : ''
  if (!producer) return { ok: false, reason: '底稿里没记下是谁起草的。' }
  return { ok: true, holdId: rows[0].id, producer }
}
