// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ find: vi.fn(), send: vi.fn(), record: vi.fn(), prior: vi.fn() }))
vi.mock('../booked-elsewhere', () => ({ findBookedElsewhere: m.find }))
vi.mock('../send-record-prod', () => ({ recordSendAttemptProd: m.record }))
vi.mock('@/lib/microsoft/mail-send-new', () => ({ sendMailNew: m.send, SendStartedError: class extends Error {} }))
vi.mock('@/lib/microsoft/mail-send-new-prod', () => ({ createMailNewDeps: () => ({ store: { findPriorSend: m.prior } }) }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))

import { sendTemplateEmail, type SendTemplateEmailArgs } from '../send-template-email'

const args: SendTemplateEmailArgs = {
  clientId: 'c', contactId: 'g', actorEmail: 'a@x.example', requestId: 'r', subject: 's', body: 'b', expectedRecipient: 'g@x.example',
  template: null, aiDrafted: true,
}

beforeEach(() => {
  vi.clearAllMocks()
  m.find.mockResolvedValue(null)
  m.prior.mockResolvedValue(null)
  m.send.mockResolvedValue({ ok: true, messageId: 'm', conversationId: 'v' })
})

describe('sendTemplateEmail: booked under another record', () => {
  it('refuses an AI letter, names the other record, and writes the receipt', async () => {
    m.find.mockResolvedValue({ contactId: 'b1', name: 'Pete Jordan', reason: 'name' })
    const r = await sendTemplateEmail(args)
    expect(r).toMatchObject({ ok: false, reason: 'booked_elsewhere' })
    expect('error' in r ? r.error : '').toContain('Pete Jordan')
    expect(m.send).not.toHaveBeenCalled()
    expect(m.record).toHaveBeenCalledTimes(1)
  })

  it('a failed read refuses', async () => {
    m.find.mockRejectedValue(new Error('down'))
    expect(await sendTemplateEmail(args)).toMatchObject({ ok: false, reason: 'booked_unverifiable' })
    expect(m.send).not.toHaveBeenCalled()
  })

  it('a retry of a send already on record is left to the send, which replays it', async () => {
    m.find.mockResolvedValue({ contactId: 'b1', name: 'Pete Jordan', reason: 'name' })
    m.prior.mockResolvedValue({ status: 'sent' })
    expect(await sendTemplateEmail(args)).toMatchObject({ ok: true })
    expect(m.send).toHaveBeenCalledTimes(1)
  })

  it('a mail staff wrote themselves is not checked', async () => {
    await sendTemplateEmail({ ...args, aiDrafted: false })
    expect(m.find).not.toHaveBeenCalled()
    expect(m.send).toHaveBeenCalledTimes(1)
  })

  it('nothing found: sends', async () => {
    expect(await sendTemplateEmail(args)).toMatchObject({ ok: true })
  })
})
