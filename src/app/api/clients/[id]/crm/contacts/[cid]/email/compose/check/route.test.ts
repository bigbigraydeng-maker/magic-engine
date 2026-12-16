// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: vi.fn() }))
vi.mock('@/lib/crm/email-compose/follow-up-draft', () => ({ checkFollowUpLetter: vi.fn() }))

import { NextRequest } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { checkFollowUpLetter } from '@/lib/crm/email-compose/follow-up-draft'
import { POST } from './route'

const access = requirePaidClientAccess as ReturnType<typeof vi.fn>
const checks = checkFollowUpLetter as ReturnType<typeof vi.fn>

const CLIENT = 'c0000000-0000-4000-8000-000000000001'
const GUEST = 'a0000000-0000-4000-8000-000000000002'
const AI = 'b0000000-0000-4000-8000-000000000003'
const text = { subject: 'Hello', body: 'Kia ora' }

const post = (body: unknown) => POST(new NextRequest('https://x.test/api', { method: 'POST', body: JSON.stringify(body) }), { params: { id: CLIENT, cid: GUEST } })

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: 'staff@example.com' } })
  checks.mockResolvedValue({ ok: true, checks: [{ id: 'prices', status: 'pass', label: 'x', detail: 'y' }] })
})

describe('POST email/compose/check', () => {
  it('no access → refused before anything is read', async () => {
    access.mockResolvedValue({ ok: false, status: 403, error: 'no' })
    expect((await post(text)).status).toBe(403)
    expect(checks).not.toHaveBeenCalled()
  })

  it('a plain text is checked as a person\'s own letter', async () => {
    const res = await post(text)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ checks: [{ id: 'prices', status: 'pass', label: 'x', detail: 'y' }] })
    expect(checks).toHaveBeenCalledWith(CLIENT, GUEST, text, { postCall: false, aiLetterId: null })
  })

  it('🔴 the letter after a call says so, and an AI letter names its draft: both reach the check', async () => {
    await post({ ...text, postCall: true })
    expect(checks).toHaveBeenLastCalledWith(CLIENT, GUEST, text, { postCall: true, aiLetterId: null })
    await post({ ...text, aiLetterId: AI })
    expect(checks).toHaveBeenLastCalledWith(CLIENT, GUEST, text, { postCall: false, aiLetterId: AI })
    // Only a real true switches the staff-mail checks off.
    await post({ ...text, postCall: 'true' })
    expect(checks).toHaveBeenLastCalledWith(CLIENT, GUEST, text, { postCall: false, aiLetterId: null })
  })

  it('🔴 an AI draft id that is not an id → 400, never silently "not an AI letter"', async () => {
    expect((await post({ ...text, aiLetterId: 'nope' })).status).toBe(400)
    expect(checks).not.toHaveBeenCalled()
  })

  it('an empty text → 400; a refused check → 409 with its reason', async () => {
    expect((await post({ subject: '', body: 'x' })).status).toBe(400)
    checks.mockResolvedValue({ ok: false, reason: 'facts_unreadable', message: 'later' })
    const res = await post(text)
    expect(res.status).toBe(409)
    expect(await res.json()).toMatchObject({ reason: 'facts_unreadable' })
  })
})
