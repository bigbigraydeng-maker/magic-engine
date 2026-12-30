/** 设置页的档位 → 内核里这两个动作的放行规则。内核只认规则表，所以存设置时要一起写。 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { getActivePolicy } from '@/lib/kernel/store'
import type { PolicyMode } from '@/lib/kernel/types'
import { REPLY_REVIEW_ACTION_KEY, REPLY_REVIEW_PRAISE_ACTION_KEY } from './keys'
import type { ReviewReplyMode } from './config'

const TTL_SECONDS = 15 * 60

export function policyModesFor(mode: ReviewReplyMode): Readonly<Record<string, PolicyMode>> {
  return {
    [REPLY_REVIEW_ACTION_KEY]: mode === 'off' ? 'deny' : 'require_approval',
    [REPLY_REVIEW_PRAISE_ACTION_KEY]: mode === 'auto' ? 'auto_approve' : 'deny',
  }
}

export async function syncReviewReplyPolicies(
  sb: SupabaseClient,
  clientId: string,
  mode: ReviewReplyMode,
  updatedBy: string,
  now: Date = new Date(),
): Promise<void> {
  for (const [actionKey, target] of Object.entries(policyModesFor(mode))) {
    const current = await getActivePolicy(sb, clientId, actionKey, now)
    if (current?.mode === target) continue
    const { error } = current
      ? await sb.from('client_automation_policies').update({ mode: target, updated_by: updatedBy }).eq('id', current.id)
      : await sb.from('client_automation_policies').insert({
          client_id: clientId,
          action_key: actionKey,
          mode: target,
          policy_version: 1,
          spend_cap_per_run_usd: 0,
          decision_ttl_seconds: TTL_SECONDS,
          effective_from: now.toISOString(),
          effective_to: null,
          updated_by: updatedBy,
        })
    if (error) throw new Error(`放行规则没写上：${error.message}`)
    const after = await getActivePolicy(sb, clientId, actionKey, new Date(Math.max(Date.now(), now.getTime())))
    if (after?.mode !== target) throw new Error('放行规则写了但读回来对不上')
  }
}
