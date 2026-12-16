import type { SupabaseClient } from '@supabase/supabase-js'
import type { ActionRun } from '@/lib/kernel/types'
import type { ClickGrant } from '../actor'
import type { CardResolution } from '../decide'
import type { StoredCard } from '../view'
import {
  agentLineForCard,
  AI_SUGGESTED_VERDICT,
  humanVerdictFromResolution,
  shadowMatched,
} from './classify'
import type { HumanVerdict } from './types'

export interface ShadowRecordInput {
  readonly run: ActionRun
  readonly stored: StoredCard
  readonly grant: ClickGrant
  readonly resolution: CardResolution
  readonly humanVerdictOverride?: HumanVerdict
  readonly decidedAt: Date
}

export async function recordAgentShadowComparison(sb: SupabaseClient, input: ShadowRecordInput): Promise<'saved' | 'skipped'> {
  const line = agentLineForCard(input.run, input.stored)
  if (!line) return 'skipped'
  const human = humanVerdictFromResolution(input.resolution, input.humanVerdictOverride)
  const matched = shadowMatched(AI_SUGGESTED_VERDICT, human)
  const { error } = await sb.from('confirmation_card_agent_shadow').upsert(
    {
      client_id: input.run.client_id,
      confirmation_run_id: input.run.id,
      agent_line: line,
      subject_key: input.stored.subjectKey,
      ai_suggestion: input.stored.what,
      ai_suggested_verdict: AI_SUGGESTED_VERDICT,
      human_verdict: human,
      matched,
      decided_at: input.decidedAt.toISOString(),
      decided_by_email: input.grant.email,
    },
    { onConflict: 'confirmation_run_id', ignoreDuplicates: true },
  )
  if (error) throw new Error(`[confirmation-card/agent-shadow] insert failed: ${error.message}`)
  return 'saved'
}