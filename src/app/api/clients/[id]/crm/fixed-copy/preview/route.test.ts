// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/auth/client-access', () => ({ requirePaidClientAccess: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { marker: 'db' } }))
vi.mock('@/lib/crm/fixed-copy/lookup-prod', () => ({ createFixedCopyLookup: vi.fn(() => ({ marker: 'lookup' })) }))
vi.mock('@/lib/crm/fixed-copy/resolve', () => ({ resolveFixedCopyRows: vi.fn() }))

import { NextRequest } from 'next/server'
import { requirePaidClientAccess } from '@/lib/auth/client-access'
import { resolveFixedCopyRows } from '@/lib/crm/fixed-copy/resolve'
import { POST } from './route'

const access = requirePaidClientAccess as ReturnType<typeof vi.fn>
const resolve = resolveFixedCopyRows as ReturnType<typeof vi.fn>
const CLIENT = 'c0000000-0000-4000-8000-000000000001'

function post(body: unknown) {
  return POST(new NextRequest('https://x.test/api', { method: 'POST', body: JSON.stringify(body) }), { params: { id: CLIENT } })
}

beforeEach(() => {
  vi.clearAllMocks()
  access.mockResolvedValue({ ok: true, user: { email: 'staff@example.com' } })
  resolve.mockResolvedValue([{ index: 0, ok: true, contactId: 'a0000000-0000-4000-8000-000000000002', recipient: 'guest@example.com' }])
})

describe('POST fixed-copy/preview', () => {
  it('parses the paste and returns matched rows without sending', async () => {
    const res = await post({ text: JSON.stringify([{ email: 'guest@example.com', subject: 'Hello', body: 'Kia ora' }]) })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ready: 1, blocked: 0 })
    expect(resolve).toHaveBeenCalled()
  })

  it('refuses a paste that cannot be read', async () => {
    expect((await post({ text: '' })).status).toBe(400)
    expect(resolve).not.toHaveBeenCalled()
  })
})
