/**
 * After one phone call is analysed: judge (`eligibility.ts`), draft with the follow-up writer in its after-call mode,
 * and store the draft for the release page. Nothing here sends anything to anyone.
 *
 * The receipt of each run is the return value (the Inngest function returns it) and, for a draft, the row in
 * `crm_ai_letters` (`surface = 'post_call'`, `source_call_id`, `drafted_by = system:post-call`). One draft per call:
 * the unique index on (client_id, source_call_id) is the last word when two runs race.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import type { FollowUpDeps, FollowUpResult } from '@/lib/crm/email-compose/follow-up-draft'
import { judgePostCallDraft, type PostCallSkip } from './eligibility'
import type { PostCallFacts } from './facts'

export const POST_CALL_ACTOR = 'system:post-call'
export const POST_CALL_SURFACE = 'post_call'

export type PostCallRunResult =
  | { status: 'drafted'; clientId: string; callId: string; contactId: string; letterId: string; failedChecks: number }
  | { status: 'skipped'; clientId: string; callId: string; reason: PostCallSkip | 'call_not_found' }
  | { status: 'draft_failed'; clientId: string; callId: string; reason: string }

export interface PostCallRunDeps {
  loadFacts(clientId: string, callId: string, now: Date): Promise<PostCallFacts | null>
  draft(clientId: string, contactId: string, deps: FollowUpDeps): Promise<FollowUpResult>
  /** Returns the new row id, or 'exists' when this call already has a draft. Throws on any other error. */
  store(row: { clientId: string; contactId: string; callId: string; subject: string; body: string; checks: ReadonlyArray<{ id: string; status: string; label: string; detail: string }> }): Promise<string | 'exists'>
  now?: () => Date
}

export async function runPostCallDraft(deps: PostCallRunDeps, ref: { clientId: string; callId: string }): Promise<PostCallRunResult> {
  const now = deps.now ? deps.now() : new Date()
  const facts = await deps.loadFacts(ref.clientId, ref.callId, now)
  if (facts === null) return { status: 'skipped', ...ref, reason: 'call_not_found' }
  const verdict = judgePostCallDraft({ ...facts.input, mode: 'draft' })
  if (!verdict.draft) return { status: 'skipped', ...ref, reason: verdict.reason }
  const contactId = facts.call.contactId as string

  const result = await deps.draft(ref.clientId, contactId, { postCall: true, now: () => now })
  if (!result.ok) return { status: 'draft_failed', ...ref, reason: result.reason }
  const id = await deps.store({ clientId: ref.clientId, contactId, callId: ref.callId, subject: result.draft.subject, body: result.draft.body, checks: result.draft.checks })
  if (id === 'exists') return { status: 'skipped', ...ref, reason: 'already_drafted' }
  return { status: 'drafted', ...ref, contactId, letterId: id, failedChecks: result.draft.checks.filter((c) => c.status === 'fail').length }
}

/** Postgres unique violation. */
const UNIQUE_VIOLATION = '23505'

export function createPostCallStore(db: SupabaseClient): PostCallRunDeps['store'] {
  return async (row) => {
    const { data, error } = await db
      .from('crm_ai_letters')
      .insert({
        client_id: row.clientId, contact_id: row.contactId, surface: POST_CALL_SURFACE, draft_kind: 'follow_up',
        ai_subject: row.subject, ai_body: row.body, ai_checks: row.checks, drafted_by: POST_CALL_ACTOR, source_call_id: row.callId,
      })
      .select('id')
      .single()
    if (error) {
      if (error.code === UNIQUE_VIOLATION) return 'exists'
      throw new Error(`crm_ai_letters post-call insert: ${error.message}`)
    }
    return (data as { id: string }).id
  }
}
