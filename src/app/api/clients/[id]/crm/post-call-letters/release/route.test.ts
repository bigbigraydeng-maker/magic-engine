// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { marker: 'db' } }))
vi.mock('@/lib/crm/post-call/board', () => ({ judgePostCallRelease: vi.fn(), wasDiscarded: vi.fn() }))
vi.mock('@/lib/crm/email-compose/follow-up-draft', () => ({ checkFollowUpLetter: vi.fn() }))
vi.mock('@/lib/crm/email-templates/send-template-email', () => ({ sendTemplateEmail: vi.fn() }))
vi.mock('@/lib/crm/email-compose/ai-letter-record', async () => {
  const actual = await vi.importActual<typeof import('@/lib/crm/email-compose/ai-letter-record')>('@/lib/crm/email-compose/ai-letter-record')
  return { ...actual, linkAiLetterForSend: vi.fn() }
})

import { NextRequest } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { judgePostCallRelease, wasDiscarded } from '@/lib/crm/post-call/board'
import { checkFollowUpLetter } from '@/lib/crm/email-compose/follow-up-draft'
import { sendTemplateEmail } from '@/lib/crm/email-templates/send-template-email'
import { linkAiLetterForSend } from '@/lib/crm/email-compose/ai-letter-record'
import { POST } from './route'

const access = requirePaidClientAccess as ReturnType<typeof vi.fn>
const still = judgePostCallRelease as ReturnType<typeof vi.fn>
const discarded = wasDiscarded as ReturnType<typeof vi.fn>
const checks = checkFollowUpLetter as ReturnType<typeof vi.fn>
const send = sendTemplateEmail as ReturnType<typeof vi.fn>
const link = linkAiLetterForSend as ReturnType<typeof vi.fn>

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const GUEST = 'a0000000-0000-4000-8000-000000000002'
const LETTER = 'b0000000-0000-4000-8000-000000000003'
const good = { letterId: LETTER, subject: 'Hello', body: 'Kia ora', expectedRecipient: 'g@example.com' }

function post(body: unknown) {
  return POST(new NextRequest('https://x.test/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }), { params: { id: CLIENT } })
}

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: ' Staff@Example.com ' } })
  still.mockResolvedValue({ ok: true, contactId: GUEST, recipient: 'g@example.com' })
  checks.mockResolvedValue({ ok: true, checks: [{ id: 'length', status: 'warn', label: '长度', detail: '160 词' }] })
  link.mockResolvedValue({ ok: true, edited: false })
  discarded.mockResolvedValue(false)
  send.mockResolvedValue({ ok: true, messageId: 'm1', conversationId: 'v1' })
})

describe('POST post-call-letters/release', () => {
  it('judges again, checks the text, ties the letter, then sends as the signed-in person with the letter id as request id', async () => {
    const res = await post(good)
    expect(res.status).toBe(200)
    expect(still.mock.calls[0].slice(1, 3)).toEqual([CLIENT, LETTER])
    expect(still.mock.calls[0][4]).toBe('g@example.com')
    // A letter after a call is never judged as the follow-up to a staff mail.
    expect(checks).toHaveBeenCalledWith(CLIENT, GUEST, { subject: 'Hello', body: 'Kia ora' }, { postCall: true })
    expect(link.mock.calls[0][1]).toMatchObject({ clientId: CLIENT, contactId: GUEST, aiLetterId: LETTER, requestId: LETTER, actorEmail: 'staff@example.com', postCall: true })
    expect(send).toHaveBeenCalledWith({ clientId: CLIENT, contactId: GUEST, actorEmail: 'staff@example.com', requestId: LETTER, subject: 'Hello', body: 'Kia ora', expectedRecipient: 'g@example.com', template: null, aiDrafted: true })
    const order = [still, checks, link, discarded, send].map((f) => f.mock.invocationCallOrder[0])
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  it('sends nothing when the guest or the letter no longer qualifies, and says it is final', async () => {
    still.mockResolvedValueOnce({ ok: false, reason: 'booked', message: '这封没有发：客人已经订团。' })
    const res = await post(good)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ reason: 'booked', final: true })
    expect(link).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when a check fails on the text as edited, and returns the checks', async () => {
    checks.mockResolvedValueOnce({ ok: true, checks: [{ id: 'prices', status: 'fail', label: '价格', detail: '对不上' }] })
    const res = await post(good)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ reason: 'check_failed', checks: [{ id: 'prices' }] })
    expect(link).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when the re-check itself breaks', async () => {
    still.mockRejectedValueOnce(new Error('db down'))
    const res = await post(good)
    expect(res.status).toBe(409)
    expect((await res.json()).reason).toBe('recheck_failed')
    expect(send).not.toHaveBeenCalled()
  })

  it('sends nothing when the letter cannot be tied to this send', async () => {
    link.mockResolvedValueOnce({ ok: false, reason: 'other_send' })
    expect((await post(good)).status).toBe(409)
    expect(send).not.toHaveBeenCalled()
  })

  it('"不发了" pressed between the checks and the send wins: nothing is sent', async () => {
    discarded.mockResolvedValueOnce(true)
    const res = await post(good)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ reason: 'discarded', final: true })
    expect(send).not.toHaveBeenCalled()
  })

  it('refuses a bad body, a signed-out caller and a caller without an email before touching anything', async () => {
    expect((await post('not json')).status).toBe(400)
    expect((await post({ ...good, letterId: 'nope' })).status).toBe(400)
    expect((await post({ ...good, body: '  ' })).status).toBe(400)
    expect((await post({ ...good, expectedRecipient: undefined })).status).toBe(400)
    access.mockResolvedValueOnce({ ok: false, status: 401, error: 'no' })
    expect((await post(good)).status).toBe(401)
    access.mockResolvedValueOnce({ ok: true, user: { email: null } })
    expect((await post(good)).status).toBe(403)
    expect(still).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })

  it('passes the send path\'s own refusal and crash through', async () => {
    send.mockResolvedValueOnce({ ok: false, status: 409, reason: 'weekly_cap', error: '本周已满' })
    const refused = await post(good)
    expect(refused.status).toBe(409)
    expect((await refused.json()).reason).toBe('weekly_cap')
    send.mockResolvedValueOnce({ crashed: true, message: '不确定' })
    expect((await post(good)).status).toBe(503)
  })
})
