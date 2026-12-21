// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { marker: 'db' } }))
vi.mock('@/lib/crm/email-templates/send-template-email', () => ({ sendTemplateEmail: vi.fn() }))
vi.mock('@/lib/crm/fixed-copy/lookup-prod', () => ({ createFixedCopyLookup: vi.fn(() => ({ marker: 'lookup' })) }))
vi.mock('@/lib/crm/fixed-copy/resolve', () => ({ resolveFixedCopyRows: vi.fn() }))

import { NextRequest } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { sendTemplateEmail } from '@/lib/crm/email-templates/send-template-email'
import { resolveFixedCopyRows } from '@/lib/crm/fixed-copy/resolve'
import { POST } from './route'

const access = requirePaidClientAccess as ReturnType<typeof vi.fn>
const send = sendTemplateEmail as ReturnType<typeof vi.fn>
const resolve = resolveFixedCopyRows as ReturnType<typeof vi.fn>

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const GUEST = 'a0000000-0000-4000-8000-000000000002'
const REQ = 'b0000000-0000-5000-8000-000000000003'
const good = { contactId: GUEST, subject: 'Hello', body: 'Kia ora', requestId: REQ, expectedRecipient: 'guest@example.com' }

function post(body: unknown) {
  return POST(new NextRequest('https://x.test/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: { id: CLIENT } })
}

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: ' Staff@Example.com ' } })
  resolve.mockResolvedValue([{
    index: 0, ok: true, error: null, contactId: GUEST, name: 'Guest', recipient: 'guest@example.com',
    subject: 'Hello', body: 'Kia ora', requestId: REQ,
  }])
  send.mockResolvedValue({ ok: true, messageId: 'm1', conversationId: 'v1' })
})

describe('POST fixed-copy/release', () => {
  it('sends through the existing path as the signed-in person, without AI letter checks', async () => {
    const res = await post(good)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, duplicate: false })
    expect(send).toHaveBeenCalledWith({
      clientId: CLIENT, contactId: GUEST, actorEmail: 'staff@example.com', requestId: REQ,
      subject: 'Hello', body: 'Kia ora', expectedRecipient: 'guest@example.com', template: null, aiDrafted: true,
    })
  })

  it('replays a duplicate request as already sent', async () => {
    send.mockResolvedValue({ ok: true, messageId: 'm', conversationId: 'v', duplicate: true })
    expect(await (await post(good)).json()).toMatchObject({ ok: true, duplicate: true })
  })

  it('passes a 429 quota refusal through so the page can continue the batch', async () => {
    send.mockResolvedValue({ ok: false, status: 429, reason: 'quota', error: '你这一小时发的邮件已达上限，请稍后再试。' })
    const res = await post(good)
    expect(res.status).toBe(429)
    expect(await res.json()).toMatchObject({ reason: 'quota' })
  })

  it('passes a frequency or guardrail refusal through and does not send', async () => {
    send.mockResolvedValue({ ok: false, status: 409, reason: 'frequency_cap', error: '他最近收到的邮件已达上限。' })
    const res = await post(good)
    expect(res.status).toBe(409)
    expect((await res.json()).reason).toBe('frequency_cap')
  })

  it('refuses a contact that does not belong to this client', async () => {
    resolve.mockResolvedValue([{ index: 0, ok: false, error: '这位联系人不属于当前客户，或不存在。', contactId: GUEST, name: null, recipient: null, subject: 'Hello', body: 'Kia ora', requestId: null }])
    const res = await post(good)
    expect(res.status).toBe(409)
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a request id that does not match the letter text', async () => {
    resolve.mockResolvedValue([{
      index: 0, ok: true, error: null, contactId: GUEST, name: 'Guest', recipient: 'guest@example.com',
      subject: 'Hello', body: 'Kia ora', requestId: 'c0000000-0000-5000-8000-000000000099',
    }])
    expect((await post(good)).status).toBe(409)
    expect(send).not.toHaveBeenCalled()
  })

  it('no access → nothing sent', async () => {
    access.mockResolvedValue({ ok: false, status: 403, error: 'no' })
    expect((await post(good)).status).toBe(403)
    expect(send).not.toHaveBeenCalled()
  })
})
