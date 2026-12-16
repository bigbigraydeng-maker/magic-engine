import type { SupabaseClient } from '@supabase/supabase-js'
import type { AgentConfirmationLine, ShadowLineCounts, ShadowMatchRates } from './types'

function rate(matched: number, decided: number): number | null {
  if (decided <= 0) return null
  return matched / decided
}

function emptyLine(): ShadowLineCounts {
  return { decided: 0, matched: 0, rate: null }
}

export function aggregateShadowRows(rows: ReadonlyArray<{ agent_line: string; matched: boolean }>): ShadowMatchRates {
  const counts: Record<AgentConfirmationLine, { decided: number; matched: number }> = {
    ads: { decided: 0, matched: 0 },
    social: { decided: 0, matched: 0 },
  }
  for (const row of rows) {
    if (row.agent_line !== 'ads' && row.agent_line !== 'social') continue
    counts[row.agent_line].decided += 1
    if (row.matched) counts[row.agent_line].matched += 1
  }
  const ads = counts.ads
  const social = counts.social
  const totalDecided = ads.decided + social.decided
  const totalMatched = ads.matched + social.matched
  return {
    ads: { decided: ads.decided, matched: ads.matched, rate: rate(ads.matched, ads.decided) },
    social: { decided: social.decided, matched: social.matched, rate: rate(social.matched, social.decided) },
    total: { decided: totalDecided, matched: totalMatched, rate: rate(totalMatched, totalDecided) },
  }
}

export async function loadShadowMatchRates(sb: SupabaseClient, clientId: string): Promise<ShadowMatchRates> {
  const { data, error } = await sb
    .from('confirmation_card_agent_shadow')
    .select('agent_line, matched')
    .eq('client_id', clientId)
  if (error) {
    console.warn('[confirmation-card/agent-shadow] stats read failed', error.message)
    return { ads: emptyLine(), social: emptyLine(), total: emptyLine() }
  }
  return aggregateShadowRows((data ?? []) as Array<{ agent_line: string; matched: boolean }>)
}