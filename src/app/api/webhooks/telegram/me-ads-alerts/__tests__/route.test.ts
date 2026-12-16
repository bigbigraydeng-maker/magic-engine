import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ begin: vi.fn(), confirm: vi.fn(), send: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: {} }))
vi.mock('@/lib/ads-strategy/monitoring/predictive-early-warning/fde-telegram-bind', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  beginEmailTelegramBind: m.begin,
  confirmTelegramBind: m.confirm,
}))
vi.mock('@/lib/ads-strategy/monitoring/predictive-early-warning/notify-telegram', () => ({
  defaultTelegramSender: () => ({ sendMessage: m.send }),
}))

import { POST } from '../route'

const call = (text: string, secret?: string) => POST(new NextRequest('http://localhost/x', {
  method: 'POST',
  headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {},
  body: JSON.stringify({ message: { chat: { id: 7 }, text } }),
}))

beforeEach(() => {
  vi.clearAllMocks()
  m.send.mockResolvedValue({ ok: true })
  m.confirm.mockResolvedValue({ kind: 'wrong_code' })
})
afterEach(() => vi.unstubAllEnvs())

describe('me-ads-alerts webhook', () => {
  it.each([['not configured', ''], ['blank', '   ']])('secret %s: refuses everything and touches nothing', async (_, value) => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET_ME', value)
    for (const text of ['123456', '/start a@b.co', '/start']) {
      expect((await call(text)).status).toBe(401)
      expect((await call(text, 'undefined')).status).toBe(401)
    }
    expect([m.begin, m.confirm, m.send].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it('wrong or missing header is refused; the right one gets through', async () => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET_ME', 'test-secret')
    expect((await call('123456')).status).toBe(401)
    expect((await call('123456', 'nope')).status).toBe(401)
    expect(m.confirm).not.toHaveBeenCalled()
    expect((await call('123456', 'test-secret')).status).toBe(200)
    expect(m.confirm).toHaveBeenCalledTimes(1)
  })
})
