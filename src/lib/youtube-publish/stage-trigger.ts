/**
 * A reviewer approved a factory film -> queue its private YouTube upload, so the documentary can be linked in
 * Studio before anyone clicks go-public (a click never uploads).
 *
 * Only clients whose YouTube outlet is truly connected (outlet.ts) are touched; a client with no channel bound is a
 * silent no-op, one with a channel bound but no live authorization gets a "not sent" receipt. The staging job
 * itself checks the film's fixed gates and documentary match before uploading anything.
 *
 * Never throws and never takes longer than STAGE_TRIGGER_BUDGET_MS: the approval it follows has already been saved
 * and must answer the reviewer the same way with or without YouTube. Nothing client-specific lives here.
 */

import { randomUUID } from 'node:crypto'
import { supabaseAdmin } from '@/lib/supabase'
import { sendInngestEvent } from '@/lib/workflows/inngest-event'
import { readYouTubeOutlet, type YouTubeOutlet } from './outlet'
import { insertReceipt, type ReceiptRow } from './store'
import { YOUTUBE_STAGING_REQUESTED_EVENT } from './workflow'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const STAGE_TRIGGER_BUDGET_MS = 3_000
const QUEUE_SEND_TIMEOUT_MS = 2_500

export type StageTriggerResult = 'queued' | 'no_client' | 'no_channel' | 'not_connected' | 'invalid' | 'failed' | 'timeout'

export interface StageTriggerDeps {
  clientOf: (workOrderId: string) => Promise<string | null>
  outlet: (clientId: string) => Promise<YouTubeOutlet>
  send: typeof sendInngestEvent
  saveReceipt: (row: ReceiptRow) => Promise<void>
  log: (message: string) => void
}

async function workOrderClient(workOrderId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.from('content_work_orders').select('client_id').eq('id', workOrderId).maybeSingle()
  if (error) throw error
  const clientId = (data as { client_id?: unknown } | null)?.client_id
  return typeof clientId === 'string' ? clientId : null
}

const boundedFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(QUEUE_SEND_TIMEOUT_MS) })

const productionDeps: StageTriggerDeps = {
  clientOf: workOrderClient,
  outlet: (clientId) => readYouTubeOutlet(clientId),
  send: (event, options) => sendInngestEvent(event, { ...options, fetcher: options?.fetcher ?? boundedFetch }),
  saveReceipt: insertReceipt,
  log: (message) => console.error(`[youtube-stage-on-approval] ${message}`),
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 200)

async function run(workOrderId: string, deps: StageTriggerDeps): Promise<StageTriggerResult> {
  if (!UUID.test(workOrderId)) return 'invalid'
  let clientId: string | null = null
  try {
    clientId = await deps.clientOf(workOrderId)
    if (!clientId) return 'no_client'
    const outlet = await deps.outlet(clientId)
    if (!outlet.channelId) return 'no_channel'
    const requestId = randomUUID()
    if (!outlet.connected) {
      await deps.saveReceipt({ requestId, clientId, channelId: outlet.channelId, stage: 'staging', status: 'blocked', reason: 'outlet_not_connected', workOrderId, noPublish: true })
      return 'not_connected'
    }
    // One queued upload per approved film; staging itself also refuses a second upload of the same film.
    await deps.send({ id: `youtube-staging-approved:${workOrderId}`, name: YOUTUBE_STAGING_REQUESTED_EVENT, data: { requestId, clientId, workOrderId } })
    return 'queued'
  } catch (err) {
    deps.log(`work order ${workOrderId}${clientId ? ` (client ${clientId})` : ''}: not queued: ${errText(err)}`)
    return 'failed'
  }
}

export async function requestStagingAfterApproval(workOrderId: string, deps: StageTriggerDeps = productionDeps): Promise<StageTriggerResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<StageTriggerResult>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), STAGE_TRIGGER_BUDGET_MS)
  })
  try {
    const result = await Promise.race([run(workOrderId, deps), timeout])
    if (result === 'timeout') deps.log(`work order ${workOrderId}: still queueing after ${STAGE_TRIGGER_BUDGET_MS} ms; the approval answered without waiting`)
    return result
  } finally {
    clearTimeout(timer)
  }
}
