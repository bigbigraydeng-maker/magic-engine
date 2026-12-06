import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import type { InngestSendResult } from '@/lib/workflows/inngest-event'
import { requestStagingAfterApproval, STAGE_TRIGGER_BUDGET_MS, type StageTriggerDeps } from '../stage-trigger'
import { YOUTUBE_STAGING_REQUESTED_EVENT } from '../workflow'
import type { ReceiptRow } from '../store'

const WO = '11111111-1111-4111-8111-111111111111'
const CLIENT = '00000000-0000-4000-8000-000000000001'

function deps(over: Partial<StageTriggerDeps> = {}) {
  const sent: Array<{ id: string; name: string; data: Record<string, unknown> }> = []
  const receipts: ReceiptRow[] = []
  const logs: string[] = []
  const d: StageTriggerDeps = {
    clientOf: async () => CLIENT,
    outlet: async () => ({ connected: true, channelId: 'UCchannel' }),
    send: async (event) => {
      sent.push(event)
      return { event_ids: ['e1'] }
    },
    saveReceipt: async (row) => {
      receipts.push(row)
    },
    log: (m) => logs.push(m),
    ...over,
  }
  return { d, sent, receipts, logs }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('requestStagingAfterApproval', () => {
  it('a connected client: one private-upload event per approved film, keyed by the film', async () => {
    const { d, sent, receipts } = deps()
    expect(await requestStagingAfterApproval(WO, d)).toBe('queued')
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      id: `youtube-staging-approved:${WO}`,
      name: YOUTUBE_STAGING_REQUESTED_EVENT,
      data: { clientId: CLIENT, workOrderId: WO },
    })
    expect(String(sent[0].data.requestId)).toMatch(/^[0-9a-f-]{36}$/)
    expect(receipts).toHaveLength(0)
  })

  it('no YouTube channel bound: a silent no-op (other clients unchanged)', async () => {
    const { d, sent, receipts } = deps({ outlet: async () => ({ connected: false, channelId: null }) })
    expect(await requestStagingAfterApproval(WO, d)).toBe('no_channel')
    expect(sent).toHaveLength(0)
    expect(receipts).toHaveLength(0)
  })

  it('a channel bound but no live authorization: a "not sent" receipt, nothing queued', async () => {
    const { d, sent, receipts } = deps({ outlet: async () => ({ connected: false, channelId: 'UCchannel' }) })
    expect(await requestStagingAfterApproval(WO, d)).toBe('not_connected')
    expect(sent).toHaveLength(0)
    expect(receipts).toEqual([expect.objectContaining({
      clientId: CLIENT, channelId: 'UCchannel', stage: 'staging', status: 'blocked', reason: 'outlet_not_connected', workOrderId: WO, noPublish: true,
    })])
  })

  it('a malformed work order id: nothing is read', async () => {
    const clientOf = vi.fn(async () => CLIENT)
    const { d } = deps({ clientOf })
    expect(await requestStagingAfterApproval('wo-1', d)).toBe('invalid')
    expect(clientOf).not.toHaveBeenCalled()
  })

  it('a work order with no client: nothing queued', async () => {
    const { d, sent } = deps({ clientOf: async () => null })
    expect(await requestStagingAfterApproval(WO, d)).toBe('no_client')
    expect(sent).toHaveLength(0)
  })

  it('a failure never throws: it is logged and reported as failed', async () => {
    const { d, logs } = deps({ send: async () => { throw new Error('queue down') } })
    expect(await requestStagingAfterApproval(WO, d)).toBe('failed')
    expect(logs.join('\n')).toContain('queue down')
    expect(logs.join('\n')).toContain(CLIENT)
  })

  it('a slow queue does not hold the approval past the budget', async () => {
    vi.useFakeTimers()
    const { d, logs } = deps({ send: () => new Promise<InngestSendResult>(() => undefined) })
    const result = requestStagingAfterApproval(WO, d)
    await vi.advanceTimersByTimeAsync(STAGE_TRIGGER_BUDGET_MS)
    expect(await result).toBe('timeout')
    expect(logs.join('\n')).toContain('without waiting')
  })
})
