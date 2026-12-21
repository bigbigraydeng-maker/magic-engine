/**
 * One durable row for a publish rehearsal, a refused registration, or a real registration.
 * Stored on cron_run_logs. Does not call a platform write API.
 *
 * A dry run uses a deterministic primary key. cron_run_logs has no other unique
 * key, so a replay of the same Story hits that id and does not insert again.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { startCronRunId } from '@/lib/cron/run-logger'
import type { PublishLiveKind } from './switches'

export const SOCIAL_PUBLISH_DISPATCH_JOB = 'social-publish-dispatch'
const UNIQUE_VIOLATION = '23505'

export interface PublishDispatchReceipt {
  clientId: string
  kind: PublishLiveKind
  subjectRef: string
  mode: 'dry_run' | 'failed' | 'registered'
  postId: string | null
  publishedAt: string | null
  /** A rehearsal must pass false. A registered row must pass true. */
  calledPublishApi: boolean
  reason: string
}

/**
 * Claims this job name for cron-registry reconciliation.
 * The write path must not call it: that would open a second running row.
 */
export function claimSocialPublishDispatchJobForRegistry(): Promise<string> {
  return startCronRunId(SOCIAL_PUBLISH_DISPATCH_JOB)
}

/** Stable cron_run_logs id for one Story dry run. Same inputs always return the same id. */
export function publishDispatchDryRunId(clientId: string, kind: PublishLiveKind, subjectRef: string): string {
  const hash = createHash('sha256')
    .update(`social-publish-dispatch\0dry_run\0${kind}\0${clientId}\0${subjectRef}`)
    .digest()
  const bytes = Buffer.from(hash.subarray(0, 16))
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Insert one receipt. A repeated dry run for the same subject is a no-op. Throws on a bad shape or a write error. */
export async function writePublishDispatchReceipt(
  supabase: SupabaseClient,
  input: PublishDispatchReceipt,
): Promise<void> {
  assertReceipt(input)
  if (input.mode === 'dry_run' && await dryRunAlreadyRecorded(supabase, input)) return
  const { error } = await supabase.from('cron_run_logs').insert(receiptRow(input))
  if (error && input.mode === 'dry_run' && isUniqueViolation(error)) return
  if (error) throw new Error(`writePublishDispatchReceipt: ${error.message}`)
}

async function dryRunAlreadyRecorded(supabase: SupabaseClient, input: PublishDispatchReceipt): Promise<boolean> {
  const id = publishDispatchDryRunId(input.clientId, input.kind, input.subjectRef)
  const { data, error } = await supabase.from('cron_run_logs').select('id').eq('id', id).maybeSingle()
  if (error) throw new Error(`writePublishDispatchReceipt: ${error.message}`)
  return data != null
}

function receiptRow(input: PublishDispatchReceipt): Record<string, unknown> {
  const now = new Date().toISOString()
  const failed = input.mode === 'failed'
  const row: Record<string, unknown> = {
    job_name: SOCIAL_PUBLISH_DISPATCH_JOB,
    status: failed ? 'failed' : 'completed',
    started_at: now,
    finished_at: now,
    processed: 1,
    completed_count: failed ? 0 : 1,
    failed_count: failed ? 1 : 0,
    summary: {
      client_id: input.clientId,
      kind: input.kind,
      subject_ref: input.subjectRef,
      mode: input.mode,
      post_id: input.postId,
      published_at: input.publishedAt,
      called_publish_api: input.calledPublishApi,
      reason: input.reason,
    },
    error_message: failed ? input.reason : null,
  }
  if (input.mode === 'dry_run') {
    row.id = publishDispatchDryRunId(input.clientId, input.kind, input.subjectRef)
  }
  return row
}

function assertReceipt(input: PublishDispatchReceipt): void {
  if (!input.clientId || !input.subjectRef) {
    throw new Error('writePublishDispatchReceipt: clientId and subjectRef are required')
  }
  if (input.mode === 'dry_run' && input.calledPublishApi) {
    throw new Error('writePublishDispatchReceipt: a dry run must not call the publish api')
  }
  if (input.mode === 'registered' && (!input.postId || !input.publishedAt || !input.calledPublishApi)) {
    throw new Error('writePublishDispatchReceipt: a registration needs post id, time, and a real publish')
  }
}

function isUniqueViolation(error: { code?: string; message?: string }): boolean {
  return error.code === UNIQUE_VIOLATION || (error.message ?? '').includes('duplicate key')
}
