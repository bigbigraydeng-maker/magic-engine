/**
 * 电话分析做完 → AI 起草答应客人的那封信，放进「电话后要发的信」页等人放行。
 *
 * 触发：事件 crm.call.analysis_done（通话分析一做完就发，见 announceCallAnalysed；Inngest 函数和 dispatcher 直跑两条路
 *       都发同一个事件，事件 id 按通话去重）。
 * 开关：clients.leads_config.post_call_draft.enabled，默认关。没开的客户除了开关本身什么都不读。
 * 不发信、不改联系人、不改阶段。回执：本函数返回值 + crm_ai_letters 那一行（surface=post_call、source_call_id）。
 * 起草失败（AI 不可用 / 资料读不到）= 不出草稿并抛错让 Inngest 重试；重试用完就没有草稿，员工照常自己写。
 * 设计：docs/specs/2026-12-08-crm-post-call-auto-draft.md
 */

import { inngest, CLOUD_FN_PREFIX } from '../client'
import { supabaseAdmin } from '@/lib/supabase'
import { generateFollowUpDraft } from '@/lib/crm/email-compose/follow-up-draft'
import { loadPostCallFacts } from '@/lib/crm/post-call/facts'
import { createPostCallStore, runPostCallDraft, type PostCallRunResult } from '@/lib/crm/post-call/run'

export const CRM_CALL_ANALYSIS_DONE = 'crm.call.analysis_done' as const

export interface CallRef { client_id: string; provider: string; provider_call_id: string }

/**
 * Tell the CRM that a call's analysis is finished. Called by both analysis paths right after `runCallAnalysis`
 * returns `done`. Never throws: a lost event only means no automatic draft for that call, the analysis itself stands.
 */
export async function announceCallAnalysed(status: string, ref: CallRef, send: (e: { id: string; name: string; data: Record<string, string> }) => Promise<unknown> = (e) => inngest.send(e)): Promise<boolean> {
  if (status !== 'done') return false
  try {
    await send({ id: `post-call:${ref.provider}:${ref.provider_call_id}`, name: CRM_CALL_ANALYSIS_DONE, data: { client_id: ref.client_id, provider: ref.provider, call_id: ref.provider_call_id } })
    return true
  } catch (err) {
    console.error('[crm/post-call] 事件没发出去:', err instanceof Error ? err.message : err)
    return false
  }
}

export const crmPostCallDraft = inngest.createFunction(
  {
    id: `${CLOUD_FN_PREFIX}crm-post-call-draft`,
    name: 'CRM — after a call: draft the promised letter (waits for a person)',
    retries: 2,
    concurrency: { key: 'event.data.call_id', limit: 1 },
  },
  { event: CRM_CALL_ANALYSIS_DONE },
  async ({ event, step }) => {
    const d = event.data as Record<string, unknown>
    const clientId = String(d.client_id ?? '')
    const provider = String(d.provider ?? '')
    const providerCallId = String(d.call_id ?? '')
    if (!clientId || !provider || !providerCallId) return { status: 'invalid_payload' as const }

    const callId = await step.run('find-call', async () => {
      const { data, error } = await supabaseAdmin.from('telephony_calls').select('id')
        .eq('client_id', clientId).eq('provider', provider).eq('provider_call_id', providerCallId).maybeSingle()
      if (error) throw new Error(`读通话失败: ${error.message}`)
      return (data as { id: string } | null)?.id ?? null
    })
    if (callId === null) return { status: 'skipped' as const, clientId, reason: 'call_not_found' as const }

    // The writer or the guest's facts could not be read: throw inside the step so Inngest runs the step again
    // (nothing was stored). A result returned from a step is memoised and would never be retried.
    const result: PostCallRunResult = await step.run('judge-and-draft', async () => {
      const r = await runPostCallDraft(
        { loadFacts: (c, id, now) => loadPostCallFacts(supabaseAdmin, c, id, now), draft: generateFollowUpDraft, store: createPostCallStore(supabaseAdmin) },
        { clientId, callId },
      )
      if (r.status === 'draft_failed' && (r.reason === 'no_ai' || r.reason === 'facts_unreadable')) throw new Error(`post-call draft failed: ${r.reason}`)
      return r
    })
    return result
  },
)
