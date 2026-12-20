// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import { announceCallAnalysed, CRM_CALL_ANALYSIS_DONE } from '../crm-post-call-draft'

const ref = { client_id: 'c1', provider: 'twilio', provider_call_id: 'CA123' }

describe('announceCallAnalysed', () => {
  it('sends one event per call (the id dedupes the two analysis paths) only when the analysis finished', async () => {
    const send = vi.fn(async () => undefined)
    expect(await announceCallAnalysed('done', ref, send)).toBe(true)
    expect(send).toHaveBeenCalledWith({ id: 'post-call:twilio:CA123', name: CRM_CALL_ANALYSIS_DONE, data: { client_id: 'c1', provider: 'twilio', call_id: 'CA123' } })
    send.mockClear()
    for (const status of ['skipped', 'failed', 'no_transcript', 'recording_saved']) expect(await announceCallAnalysed(status, ref, send)).toBe(false)
    expect(send).not.toHaveBeenCalled()
  })
  it('never throws when the event cannot be sent', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(await announceCallAnalysed('done', ref, async () => { throw new Error('inngest down') })).toBe(false)
    err.mockRestore()
  })
})
